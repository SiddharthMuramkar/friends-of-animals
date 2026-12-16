// listDuplicateRegistrations({ competitionId }): a staff-only report of
// active registrations in one competition that share a participant's
// identity blind index (`participant_profile.identity_hash`, the keyed
// hash of normalised name + DOB). Report only — never blocks any
// registration, and never exposes DOB, contact details or identityHash.

import { and, asc, eq, ne, notInArray, notLike } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../access/can";
import {
  competition,
  competitionAgeGroup,
  institution,
  institutionRegistration,
  participantProfile,
  registration,
} from "../../db/schema";
import { invalidInput, type InvalidInput } from "../../input";
import type { UseCaseContext } from "../../use-cases";
import { competitionResource } from "../competitions/manage";
import type {
  ParticipantOwnerKind,
  RegistrationRoute,
} from "./domain/participant";
import type { RegistrationStatus } from "./domain/registration-status";

export type DuplicateRegistrationEntry = {
  registrationId: string;
  /** Given once the registration is confirmed; null until then. */
  registrationNumber: string | null;
  status: RegistrationStatus;
  route: RegistrationRoute;
  ownerKind: ParticipantOwnerKind;
  fullName: string;
  ageGroupLabel: string;
  institutionName: string | null;
  institutionReference: string | null;
  createdAt: Date;
};

export type DuplicateRegistrationGroup = {
  /** 1-based opaque index within this report; never exposes identityHash. */
  groupIndex: number;
  entries: DuplicateRegistrationEntry[];
};

export type ListDuplicateRegistrationsResult =
  | {
      ok: true;
      competition: { id: string; code: string; name: string };
      groups: DuplicateRegistrationGroup[];
    }
  | InvalidInput
  | { ok: false; error: "not_found" };

const listInput = z.object({
  competitionId: z.uuid(),
});

/** Terminal statuses where a participant is no longer actively registered. */
const ENDED_REGISTRATIONS: readonly RegistrationStatus[] = [
  "withdrawn",
  "refunded",
  "cancelled",
];

const ERASED_PREFIX = "erased:";

const byName = new Intl.Collator("en-IN", { sensitivity: "base" });

export async function listDuplicateRegistrations(
  ctx: UseCaseContext,
  input: { competitionId: string }
): Promise<ListDuplicateRegistrationsResult> {
  await authorize(
    ctx,
    "competition.edit",
    competitionResource(input?.competitionId)
  );
  const parsed = listInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { competitionId } = parsed.data;

  const [comp] = await ctx.db
    .select({
      id: competition.id,
      code: competition.code,
      name: competition.name,
    })
    .from(competition)
    .where(eq(competition.id, competitionId));
  if (!comp) return { ok: false, error: "not_found" };

  const rows = await ctx.db
    .select({
      identityHash: participantProfile.identityHash,
      registrationId: registration.id,
      registrationNumber: registration.registrationNumber,
      status: registration.status,
      route: registration.route,
      ownerKind: participantProfile.ownerKind,
      fullName: participantProfile.fullName,
      ageGroupLabel: competitionAgeGroup.label,
      institutionName: institution.name,
      institutionReference: institutionRegistration.reference,
      createdAt: registration.createdAt,
    })
    .from(registration)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .innerJoin(
      competitionAgeGroup,
      eq(competitionAgeGroup.id, registration.ageGroupId)
    )
    .leftJoin(
      institutionRegistration,
      eq(institutionRegistration.id, registration.institutionRegistrationId)
    )
    .leftJoin(
      institution,
      eq(institution.id, institutionRegistration.institutionId)
    )
    .where(
      and(
        eq(registration.competitionId, competitionId),
        notInArray(registration.status, [...ENDED_REGISTRATIONS]),
        ne(participantProfile.identityHash, ""),
        notLike(participantProfile.identityHash, `${ERASED_PREFIX}%`)
      )
    )
    .orderBy(asc(registration.createdAt), asc(registration.id));

  const grouped = new Map<string, DuplicateRegistrationEntry[]>();
  for (const row of rows) {
    const hash = row.identityHash.trim();
    if (hash === "" || hash.startsWith(ERASED_PREFIX)) continue;
    const entry: DuplicateRegistrationEntry = {
      registrationId: row.registrationId,
      registrationNumber: row.registrationNumber,
      status: row.status,
      route: row.route,
      ownerKind: row.ownerKind,
      fullName: row.fullName,
      ageGroupLabel: row.ageGroupLabel,
      institutionName: row.institutionName,
      institutionReference: row.institutionReference,
      createdAt: row.createdAt,
    };
    const bucket = grouped.get(hash);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(hash, [entry]);
    }
  }

  const duplicateBuckets = [...grouped.values()]
    .filter((entries) => entries.length > 1)
    .toSorted((a, b) => {
      const firstA = a[0]!;
      const firstB = b[0]!;
      return (
        firstA.createdAt.getTime() - firstB.createdAt.getTime() ||
        byName.compare(firstA.fullName, firstB.fullName) ||
        firstA.registrationId.localeCompare(firstB.registrationId)
      );
    });

  return {
    ok: true,
    competition: comp,
    groups: duplicateBuckets.map((entries, index) => ({
      groupIndex: index + 1,
      entries,
    })),
  };
}
