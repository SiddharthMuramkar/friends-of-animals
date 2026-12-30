// Transactional mutations of FOA Sessions. All callers pass their own
// transaction so session changes commit with their associated domain change.
// Loads under plain Node.
import { and, eq, inArray, ne } from "drizzle-orm";

import type { AppDb } from "../db/app-db";
import { session } from "../db/schema";
import { emitBatch } from "../outbox/emit";
import { forgetChatsWithin } from "../modules/assistant/chat";
import type { Clock } from "../ports/clock";

type SessionSelection = {
  userIds: readonly string[];
  sessionId?: string;
  exceptSessionId?: string;
};

/** End local sessions and schedule provider revocation in the same transaction. */
export async function endSessions(
  tx: AppDb,
  clock: Clock,
  selection: SessionSelection
) {
  if (selection.userIds.length === 0) return [];
  const ended = await tx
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
    .returning({ id: session.id, providerSessionId: session.workosSessionId });
  const revocations = ended.flatMap(({ id, providerSessionId }) =>
    providerSessionId === null
      ? []
      : [
          {
            type: "identity.session_ended",
            aggregate: { type: "session", id },
            payload: { providerSessionId },
          } as const,
        ]
  );
  if (revocations.length) await emitBatch(tx, clock, revocations);
  // On a shared computer the next person must not find the last one's words.
  if (ended.length) await forgetChatsWithin(tx, selection.userIds);
  return ended.map(({ id }) => ({ id }));
}
