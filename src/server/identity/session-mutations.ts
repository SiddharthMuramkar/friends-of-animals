// Transactional mutations of FOA Sessions. All callers pass their own
// transaction so session changes commit with their associated domain change.
// Loads under plain Node.
import { and, eq, inArray, ne } from "drizzle-orm";

import type { AppDb } from "../db/app-db";
import { session } from "../db/schema";

type SessionSelection = {
  userIds: readonly string[];
  sessionId?: string;
  exceptSessionId?: string;
};

/** Ends the selected sessions immediately, returning their ids to the caller. */
export async function endSessions(tx: AppDb, selection: SessionSelection) {
  if (selection.userIds.length === 0) return [];
  return tx
    .delete(session)
    .where(
      and(
        inArray(session.userId, [...selection.userIds]),
        selection.sessionId ? eq(session.id, selection.sessionId) : undefined,
        selection.exceptSessionId
          ? ne(session.id, selection.exceptSessionId)
          : undefined
      )
    )
    .returning({ id: session.id });
}
