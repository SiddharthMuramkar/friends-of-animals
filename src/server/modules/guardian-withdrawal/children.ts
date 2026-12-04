// The children a verified guardian email may withdraw for (#408), and
// nothing else: school-route enrolments whose guardian email is that
// address, and public display consent given through a code link sent to
// it. Shared by the page view and the withdrawal, so both see one list.

import { and, desc, eq, inArray } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import {
  consentDocument,
  consentEvent,
  institution,
  participantProfile,
  registration,
} from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import { eligibleSchoolRegistrations } from "../consent-forms/staff-guardian-withdrawal";
import { isEnrolledMinor } from "../consent-forms/scope";
import { currentConsent } from "../consent/domain/consent-state";
import { nameParts } from "../consent/domain/public-credit";
import { subjectEvents } from "../consent/repository";

/** Whose withdrawal a session may record: its two keyed hashes. */
export type VerifiedEmail = { emailHash: string; contactHash: string };

/** One child, with what is still open to withdraw in each competition. */
export type GuardianChild = {
  childId: string;
  firstName: string;
  schoolName: string;
  /** Enrolments not yet withdrawn, with the declaration each was made under. */
  participation: { competitionId: string; declarationId: string | null }[];
  /** Link-given display consent still in force, with the version given. */
  publicDisplay: {
    competitionId: string;
    documentId: string;
    documentVersion: number;
  }[];
};

const subjectOf = (id: string) =>
  ({ type: "participant_profile", id }) as const;

async function enrolments(
  ctx: Pick<UseCaseContext, "cipher">,
  db: AppDb,
  emailHash: string,
  childId?: string
) {
  const rows = await eligibleSchoolRegistrations(db)
    .where(
      and(
        eq(participantProfile.guardianEmailHash, emailHash),
        eq(registration.route, "institution"),
        inArray(registration.status, ["enrolled", "confirmed"]),
        childId ? eq(participantProfile.id, childId) : undefined
      )
    )
    .orderBy(registration.id);
  return rows.filter((row) => isEnrolledMinor(ctx, row));
}

async function linkGrants(db: AppDb, contactHash: string, childId?: string) {
  return db
    .selectDistinct({
      childId: consentEvent.subjectId,
      competitionId: consentEvent.competitionId,
    })
    .from(consentEvent)
    .where(
      and(
        eq(consentEvent.giverContactHash, contactHash),
        eq(consentEvent.subjectType, "participant_profile"),
        eq(consentEvent.purpose, "public_display"),
        eq(consentEvent.method, "otp_link"),
        eq(consentEvent.action, "given"),
        childId ? eq(consentEvent.subjectId, childId) : undefined
      )
    )
    .orderBy(consentEvent.subjectId, consentEvent.competitionId);
}

/** The child's latest display event in a competition, with its giver. */
function latestDisplayEvent(db: AppDb, childId: string, competitionId: string) {
  return db
    .select({
      action: consentEvent.action,
      method: consentEvent.method,
      giverContactHash: consentEvent.giverContactHash,
      documentId: consentEvent.documentId,
      documentVersion: consentDocument.version,
    })
    .from(consentEvent)
    .innerJoin(consentDocument, eq(consentDocument.id, consentEvent.documentId))
    .where(
      and(
        eq(consentEvent.subjectType, "participant_profile"),
        eq(consentEvent.subjectId, childId),
        eq(consentEvent.purpose, "public_display"),
        eq(consentEvent.competitionId, competitionId)
      )
    )
    .orderBy(desc(consentEvent.id))
    .limit(1);
}

async function childDetails(db: AppDb, childIds: string[]) {
  if (childIds.length === 0) return [];
  return db
    .select({
      childId: participantProfile.id,
      fullName: participantProfile.fullName,
      schoolName: institution.name,
    })
    .from(participantProfile)
    .innerJoin(
      institution,
      eq(institution.id, participantProfile.managingInstitutionId)
    )
    .where(
      and(
        inArray(participantProfile.id, childIds),
        eq(participantProfile.ownerKind, "institution")
      )
    );
}

/**
 * The children recorded under the verified email, by first name and
 * school only, or the one child `childId` if it is one of them.
 */
export async function guardianChildren(
  ctx: Pick<UseCaseContext, "cipher">,
  db: AppDb,
  verified: VerifiedEmail,
  childId?: string
): Promise<GuardianChild[]> {
  const found = new Map<string, GuardianChild>();
  const childFor = (id: string) => {
    let child = found.get(id);
    if (!child) {
      child = {
        childId: id,
        firstName: "",
        schoolName: "",
        participation: [],
        publicDisplay: [],
      };
      found.set(id, child);
    }
    return child;
  };

  for (const row of await enrolments(ctx, db, verified.emailHash, childId)) {
    const child = childFor(row.profileId);
    const state = currentConsent(
      await subjectEvents(
        db,
        subjectOf(row.profileId),
        "participation",
        row.competitionId
      ),
      "id"
    );
    if (state.status !== "withdrawn") {
      child.participation.push({
        competitionId: row.competitionId,
        declarationId: row.declarationId,
      });
    }
  }

  for (const grant of await linkGrants(db, verified.contactHash, childId)) {
    if (!grant.competitionId) continue;
    const [latest] = await latestDisplayEvent(
      db,
      grant.childId,
      grant.competitionId
    );
    const child = childFor(grant.childId);
    // Only display consent this address gave, and that is still in force.
    if (
      latest?.action === "given" &&
      latest.method === "otp_link" &&
      latest.giverContactHash === verified.contactHash
    ) {
      child.publicDisplay.push({
        competitionId: grant.competitionId,
        documentId: latest.documentId,
        documentVersion: latest.documentVersion,
      });
    }
  }

  const details = await childDetails(db, [...found.keys()]);
  return details
    .map(({ childId: id, fullName, schoolName }) => ({
      ...found.get(id)!,
      firstName: nameParts(fullName).firstName,
      schoolName,
    }))
    .sort(
      (a, b) =>
        a.firstName.localeCompare(b.firstName) ||
        a.schoolName.localeCompare(b.schoolName) ||
        a.childId.localeCompare(b.childId)
    );
}
