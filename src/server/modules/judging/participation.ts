import { and, eq, notExists, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { AppDb } from "../../db/app-db";
import { entry, registration } from "../../db/schema";
import { participationWithdrawn } from "../consent/participation-withdrawal";

/** Project only eligibility into blind queries, without any entrant details. */
export function entryParticipationActive(db: AppDb, entryId: SQLWrapper) {
  const candidate = alias(entry, "participation_entry");
  const entrant = alias(registration, "participation_registration");
  return notExists(
    db
      .select({ id: candidate.id })
      .from(candidate)
      .innerJoin(entrant, eq(entrant.id, candidate.registrationId))
      .where(
        and(
          eq(candidate.id, entryId),
          participationWithdrawn(
            entrant.participantProfileId,
            entrant.competitionId
          )
        )
      )
  );
}
