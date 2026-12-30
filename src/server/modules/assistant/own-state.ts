// What the helper may know about the person who asks: their schools' and
// their own progress, as counts, dates and states. Names of children, codes,
// titles and contacts are dropped here, before anything else sees them.

import { desc, eq, inArray, or } from "drizzle-orm";

import { grantsOf } from "../../access/grants";
import { authorize } from "../../access/can";
import { institution } from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import type { InstitutionStatus } from "../institutions/domain/status";
import { getFeesToPay } from "../payments/get-fees-to-pay";
import type { EnrolmentState } from "../registration/domain/enrolment-state";
import {
  listCompetitionsForInstitution,
  type CompetitionForInstitution,
} from "../registration/list-competitions-for-institution";
import { listEnrolledStudents } from "../registration/list-enrolled-students";
import type { FinaliseBlocker } from "../school-round/domain/finalise";
import type { SchoolRoundStatus } from "../school-round/domain/status";
import { getSchoolRound } from "../school-round/use-cases/get-school-round";

export type OwnSchool = {
  id: string;
  name: string;
  status: InstitutionStatus;
  /** Whether they may act for it: enter it, add students, pay. */
  acts: boolean;
  /** Empty until it is verified. */
  competitions: CompetitionForInstitution[];
};

/** More than anyone runs, and little enough to read each time. */
const MAX_SCHOOLS = 3;

export const signedInUserId = (ctx: UseCaseContext): string => {
  if (ctx.actor.kind !== "user") throw new Error("Needs a signed-in user");
  return ctx.actor.userId;
};

/**
 * The schools this person registered or acts for, and no others: the ids
 * come from their own grants, never from what they or the model wrote.
 */
export async function ownSchools(ctx: UseCaseContext): Promise<OwnSchool[]> {
  await authorize(ctx, "institution.view-own");
  const userId = signedInUserId(ctx);
  const acting = new Set(
    (await grantsOf(ctx.db, userId)).flatMap(({ role, scope }) =>
      (role === "institution_admin" || role === "institution_coordinator") &&
      scope.type === "institution"
        ? [scope.id]
        : []
    )
  );
  const rows = await ctx.db
    .select({
      id: institution.id,
      name: institution.name,
      status: institution.status,
    })
    .from(institution)
    .where(
      or(
        eq(institution.createdBy, userId),
        acting.size > 0 ? inArray(institution.id, [...acting]) : undefined
      )
    )
    .orderBy(desc(institution.createdAt), desc(institution.id));
  // A refused form stops mattering once the school was sent again.
  const live = rows.filter(({ status }) => status !== "rejected");
  return Promise.all(
    (live.length > 0 ? live : rows.slice(0, 1))
      .slice(0, MAX_SCHOOLS)
      .map(async (school) => {
        const acts = acting.has(school.id);
        const listed =
          acts && school.status === "verified"
            ? await listCompetitionsForInstitution(ctx, {
                institutionId: school.id,
              })
            : null;
        return {
          ...school,
          acts,
          competitions: listed?.ok ? listed.competitions : [],
        };
      })
  );
}

export type SchoolEntry = {
  /** Whether students can be added now, or why not. */
  enrolment: EnrolmentState;
  /** Added and not withdrawn. */
  students: number;
  confirmed: number;
  /**
   * For the students still to be confirmed: ₹0 in a free competition, where
   * they are confirmed on the same page. Null when none wait, or the fee
   * isn't set.
   */
  fees: { students: number; totalPaise: bigint } | null;
  round: {
    status: SchoolRoundStatus;
    entries: number;
    missing: string[];
  } | null;
};

const MISSING: Record<FinaliseBlocker["code"], string> = {
  panel_missing: "nobody is named on the judging panel yet",
  conduct_not_certified: "the conduct declaration isn't signed yet",
  judging_not_attested: "the judging isn't declared yet",
  pick_not_in_round: "a chosen entry is no longer in the round",
  pick_not_submitted: "a chosen entry was never fully sent",
};

/** How far one of their schools is with one competition. */
export async function schoolEntry(
  ctx: UseCaseContext,
  institutionId: string,
  reference: string
): Promise<SchoolEntry | null> {
  const input = { institutionId, reference };
  const [enrolled, owed, judged] = await Promise.all([
    listEnrolledStudents(ctx, input),
    getFeesToPay(ctx, input),
    getSchoolRound(ctx, input),
  ]);
  if (!enrolled.ok) return null;
  const { counts, enrolment } = enrolled;
  const total = owed.ok ? owed.fees.total : null;
  return {
    enrolment,
    students: counts.enrolled + counts.confirmed + counts.pending_payment,
    confirmed: counts.confirmed,
    fees:
      owed.ok && total && owed.fees.students > 0
        ? { students: owed.fees.students, totalPaise: total.amountMinor }
        : null,
    round: judged.ok
      ? {
          status: judged.round.status,
          entries: judged.round.entryCount,
          missing: [
            ...new Set(judged.round.blockers.map(({ code }) => MISSING[code])),
          ],
        }
      : null,
  };
}
