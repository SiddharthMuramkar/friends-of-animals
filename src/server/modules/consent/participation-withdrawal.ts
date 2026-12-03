import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import { consentEvent, entry, registration } from "../../db/schema";

/** The most recent participation choice for this entry, across all methods. */
export function participationWithdrawn(
  profileId: SQLWrapper,
  competitionId: SQLWrapper
) {
  return sql<boolean>`coalesce((
    select ${consentEvent.action} = 'withdrawn'
    from ${consentEvent}
    where ${consentEvent.subjectType} = 'participant_profile'
      and ${consentEvent.subjectId} = ${profileId}
      and ${consentEvent.competitionId} = ${competitionId}
      and ${consentEvent.purpose} = 'participation'
    order by ${consentEvent.id} desc
    limit 1
  ), false)`;
}

/** A withdrawal takes an exclusive lock on the same registration. */
export async function lockParticipationWithdrawal(
  tx: AppDb,
  profileId: string,
  competitionId: string
): Promise<void> {
  await tx
    .select({ id: registration.id })
    .from(registration)
    .where(
      and(
        eq(registration.participantProfileId, profileId),
        eq(registration.competitionId, competitionId)
      )
    )
    .orderBy(registration.id)
    .for("update");
}

/** Call in a mutation transaction before applying changes to the entries. */
export async function withdrawnEntryIds(
  tx: AppDb,
  entryIds: readonly string[]
): Promise<Set<string>> {
  if (entryIds.length === 0) return new Set();
  await tx
    .select({ id: registration.id })
    .from(registration)
    .innerJoin(entry, eq(entry.registrationId, registration.id))
    .where(inArray(entry.id, [...entryIds]))
    .orderBy(registration.id)
    .for("share", { of: registration });
  const rows = await tx
    .select({ id: entry.id })
    .from(entry)
    .innerJoin(registration, eq(registration.id, entry.registrationId))
    .where(
      and(
        inArray(entry.id, [...entryIds]),
        participationWithdrawn(
          registration.participantProfileId,
          registration.competitionId
        )
      )
    );
  return new Set(rows.map(({ id }) => id));
}
