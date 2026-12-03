import { and, eq } from "drizzle-orm";

import type { Role } from "../../access/domain/roles";
import type { AppDb } from "../../db/app-db";
import { registration } from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import {
  lockRegistrationsForPayment,
  participationRefusals,
  type SchoolParticipationRefusal,
} from "../consent/participation-gate";
import { applySchoolRoundOutcome } from "../entries/school-round-outcome";
import {
  planFinalisation,
  type FinaliseBlocker,
  type FinaliseFacts,
} from "./domain/finalise";
import { planShortlistOnlyRound } from "./shortlist-only-outcomes";
import { loadPicks, loadRoundEntries } from "./store";

/** Both authorised decisions (coordinator finalise and manager close on
 * behalf) call this under the same competition/round locks. Their distinct
 * eligibility, attestation, transition, audit and event remain with them. */
export async function applyFinalOutcomes(
  tx: AppDb,
  ctx: UseCaseContext,
  input: {
    roundId: string;
    institutionRegistrationId: string;
    shortlistOnly: boolean;
    role: Role | null;
    prerequisites: Pick<
      FinaliseFacts,
      "by" | "panelSize" | "conductCertified" | "judgingAttested"
    >;
  }
): Promise<
  | { ok: true; shortlisted: number; notShortlisted: number }
  | { ok: false; error: "finalise_blocked"; blockers: FinaliseBlocker[] }
  | { ok: false; error: SchoolParticipationRefusal }
> {
  const {
    roundId,
    institutionRegistrationId,
    shortlistOnly,
    role,
    prerequisites,
  } = input;
  const roster = await loadRoundEntries(tx, institutionRegistrationId);
  const registrations = shortlistOnly
    ? (
        await tx
          .select({ id: registration.id })
          .from(registration)
          .where(
            and(
              eq(
                registration.institutionRegistrationId,
                institutionRegistrationId
              ),
              eq(registration.status, "confirmed")
            )
          )
      ).map(({ id }) => id)
    : roster.map(({ registrationId }) => registrationId);
  await lockRegistrationsForPayment(tx, registrations);
  const refusals = await participationRefusals(tx, ctx, registrations);
  for (const error of refusals.values()) {
    if (
      error === "school_consent_paused" ||
      error === "school_declaration_required"
    )
      return { ok: false, error };
  }
  const picks = await loadPicks(tx, roundId);
  const entries = (
    await loadRoundEntries(tx, institutionRegistrationId, {
      lock: true,
    })
  ).filter(
    ({ registrationId }) =>
      refusals.get(registrationId) !== "participation_withdrawn"
  );
  const withdrawn = new Set(
    roster
      .filter(
        ({ registrationId }) =>
          refusals.get(registrationId) === "participation_withdrawn"
      )
      .map(({ entryId }) => entryId)
  );
  if (picks.some(({ entryId }) => withdrawn.has(entryId)))
    return { ok: false, error: "participation_withdrawn" };
  const plan = planFinalisation({
    ...prerequisites,
    entries: entries.map((each) => ({
      entryId: each.entryId,
      submitted:
        each.status === (shortlistOnly ? "school_shortlisted" : "submitted"),
    })),
    picks,
  });
  if (!plan.ok)
    return { ok: false, error: "finalise_blocked", blockers: plan.blockers };
  const shortlistPlan = shortlistOnly
    ? await planShortlistOnlyRound(
        tx,
        institutionRegistrationId,
        entries,
        new Set(
          registrations.filter(
            (id) => refusals.get(id) === "participation_withdrawn"
          )
        )
      )
    : null;
  if (shortlistPlan && !shortlistPlan.ok)
    return {
      ok: false,
      error: "finalise_blocked",
      blockers: shortlistPlan.blockers.map(({ entryId }) => ({
        code: "pick_not_in_round",
        entryId,
      })),
    };
  const outcomes = shortlistPlan?.outcomes ?? plan.outcomes;
  const statusOf = new Map(entries.map((each) => [each.entryId, each.status]));
  for (const outcome of outcomes) {
    if (!outcome.statuses.length) continue;
    await applySchoolRoundOutcome(tx, ctx, {
      entryId: outcome.entryId,
      from: statusOf.get(outcome.entryId)!,
      statuses: outcome.statuses,
      actorRole: role,
    });
  }
  const shortlisted = outcomes.filter(
    (e) => e.outcome === "shortlisted"
  ).length;
  return {
    ok: true,
    shortlisted,
    notShortlisted:
      shortlistPlan?.notShortlisted.length ?? outcomes.length - shortlisted,
  };
}
