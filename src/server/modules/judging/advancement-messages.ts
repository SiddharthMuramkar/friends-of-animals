// Telling families and schools when an entry advances to a later FOA
// judging round (entry_source = 'round_finalists').
//
// Individual adults and minor guardians hear via notifications.dispatch
// (registration_owner / guardian_of_participant). School coordinators and
// admins hear via notifications.dispatch (institution_coordinators) once per
// school per admission batch. A school student's family contact is encrypted
// on the participant profile, not a user account, so judging.send_family_advancement
// emails them via the enabled family_contact route, enforcing the minor guard
// so a minor's own address is never used as a fallback.
//
// Loads under plain Node (the worker): relative imports only.

import { and, asc, eq } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import {
  competition,
  entry,
  institution,
  institutionRegistration,
  judgingRound,
  messageRoute,
  participantProfile,
  registration,
  roundEntry,
} from "../../db/schema";
import type { Delivery, OutboxDeps } from "../../outbox/handlers";
import { EmailTemplateNotAllowedError } from "../../ports/email";
import { withdrawnEntryIds } from "../consent/participation-withdrawal";
import { isAdultAt } from "../participants/domain/age";
import {
  FAMILY_AUDIENCE,
  familyContactEmail,
} from "../registration/confirmation-message";
import { parseIsoDate } from "../registration/domain/calendar-date";
import { PROFILE_PURPOSE } from "../registration/student-profile";

/** Variables available to per-entry advancement templates, beyond recipient.name. */
export const ENTRY_ADVANCEMENT_VARIABLES = [
  "participant.name",
  "competition.name",
  "round.name",
  "entry.code",
] as const;

/** Variables available to the school-level advancement template, beyond recipient.name. */
export const SCHOOL_ADVANCEMENT_VARIABLES = [
  "institution.name",
  "competition.name",
  "round.name",
  "entries.count",
] as const;

type EntryAdvancementPayload = Delivery<"judging.entry_advanced">["payload"];
type SchoolAdvancementPayload =
  Delivery<"judging.school_entries_advanced">["payload"];

async function entryAdvancementFacts(db: AppDb, p: EntryAdvancementPayload) {
  const [row] = await db
    .select({
      entryId: entry.id,
      entryCode: entry.code,
      competitionName: competition.name,
      roundName: judgingRound.name,
      participantName: participantProfile.fullName,
      route: registration.route,
      status: registration.status,
      registeredAt: registration.createdAt,
      dob: participantProfile.dobCiphertext,
      guardianName: participantProfile.guardianNameCiphertext,
      guardianEmail: participantProfile.guardianEmailCiphertext,
    })
    .from(roundEntry)
    .innerJoin(judgingRound, eq(judgingRound.id, roundEntry.roundId))
    .innerJoin(competition, eq(competition.id, judgingRound.competitionId))
    .innerJoin(entry, eq(entry.id, roundEntry.entryId))
    .innerJoin(registration, eq(registration.id, entry.registrationId))
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .where(
      and(
        eq(roundEntry.roundId, p.roundId),
        eq(roundEntry.entryId, p.entryId),
        eq(judgingRound.competitionId, p.competitionId),
        eq(registration.id, p.registrationId),
        eq(registration.status, "confirmed")
      )
    );
  if (!row) return null;
  const withdrawn = await withdrawnEntryIds(db, [row.entryId]);
  if (withdrawn.has(row.entryId)) return null;
  return row;
}

export async function entryAdvancementValues(
  db: AppDb,
  p: EntryAdvancementPayload
): Promise<Record<string, string>> {
  const row = await entryAdvancementFacts(db, p);
  if (!row) return {};
  return {
    "participant.name": row.participantName,
    "competition.name": row.competitionName,
    "round.name": row.roundName,
    "entry.code": row.entryCode,
  };
}

export async function schoolAdvancementValues(
  db: AppDb,
  p: SchoolAdvancementPayload
): Promise<Record<string, string>> {
  const [meta] = await db
    .select({
      institutionName: institution.name,
      competitionName: competition.name,
      roundName: judgingRound.name,
    })
    .from(judgingRound)
    .innerJoin(competition, eq(competition.id, judgingRound.competitionId))
    .innerJoin(
      institutionRegistration,
      and(
        eq(institutionRegistration.id, p.institutionRegistrationId),
        eq(institutionRegistration.competitionId, p.competitionId)
      )
    )
    .innerJoin(
      institution,
      eq(institution.id, institutionRegistration.institutionId)
    )
    .where(
      and(
        eq(judgingRound.id, p.roundId),
        eq(judgingRound.competitionId, p.competitionId)
      )
    );
  if (!meta) return {};
  const admitted = await db
    .select({ entryId: roundEntry.entryId })
    .from(roundEntry)
    .innerJoin(entry, eq(entry.id, roundEntry.entryId))
    .innerJoin(registration, eq(registration.id, entry.registrationId))
    .where(
      and(
        eq(roundEntry.roundId, p.roundId),
        eq(registration.institutionRegistrationId, p.institutionRegistrationId),
        eq(registration.status, "confirmed")
      )
    );
  const withdrawn = await withdrawnEntryIds(
    db,
    admitted.map((r) => r.entryId)
  );
  const count = admitted.filter((r) => !withdrawn.has(r.entryId)).length;
  return {
    "institution.name": meta.institutionName,
    "competition.name": meta.competitionName,
    "round.name": meta.roundName,
    "entries.count": String(count),
  };
}

/** Emails a school student's family contact when their entry advances to a later FOA round. */
export async function sendFamilyAdvancement(
  deps: OutboxDeps,
  delivery: Delivery<"judging.entry_advanced">
): Promise<void> {
  const row = await entryAdvancementFacts(deps.db, delivery.payload);
  if (!row || row.route !== "institution" || !row.dob) return;
  const dob = parseIsoDate(deps.cipher.decrypt(PROFILE_PURPOSE.dob, row.dob));
  if (!dob) return;
  // Never let the family helper fall back to a minor's own address.
  if (
    !isAdultAt(dob, row.registeredAt) &&
    (!row.guardianName || !row.guardianEmail)
  ) {
    return;
  }
  const [route] = await deps.db
    .select({ templateKey: messageRoute.templateKey })
    .from(messageRoute)
    .where(
      and(
        eq(messageRoute.eventType, delivery.eventType),
        eq(messageRoute.audience, FAMILY_AUDIENCE),
        eq(messageRoute.enabled, true)
      )
    )
    .orderBy(asc(messageRoute.createdAt))
    .limit(1);
  if (!route) return;
  const message = await familyContactEmail(deps, {
    eventType: delivery.eventType,
    registrationId: delivery.payload.registrationId,
    sendWhile: (s) => s === "confirmed",
    values: () => entryAdvancementValues(deps.db, delivery.payload),
  });
  if (!message) return;
  try {
    await deps.email.send(message, {
      deliveryId: delivery.id,
      templateKey: route.templateKey,
    });
  } catch (error) {
    if (error instanceof EmailTemplateNotAllowedError) return;
    throw error;
  }
}
