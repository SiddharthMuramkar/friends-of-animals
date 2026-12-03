import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";

import { auditLog, workosRetentionGuard } from "@/server/db/schema";
import {
  reserveWorkOSAuthentication,
  workOSRetentionEmailHash,
} from "@/server/identity/workos-retention-guard";
import { createPgWorld } from "@/test/pg";
import { runWorkOSIdentityRetention } from "./workos-identity-retention";

const web = createPgWorld();
const worker = createPgWorld();
const secondWorker = createPgWorld();
afterAll(() =>
  Promise.all([web.close(), worker.close(), secondWorker.close()])
);

it("serializes two workers and an authentication across separate PostgreSQL pools", async () => {
  const email = web.uniqueEmail();
  const emailHash = workOSRetentionEmailHash(web.deps.blindIndex, email);
  const providerUserId = `user_${randomUUID()}`;
  const now = web.clock.now();
  // Seed the common key proof, then let that completed authentication expire.
  await reserveWorkOSAuthentication(
    web.db,
    web.deps.blindIndex,
    email,
    new Date(now.getTime() - 60 * 60_000)
  );
  const candidate = {
    providerUserId,
    email,
    createdAt: new Date(now.getTime() - 72 * 60 * 60_000),
    lastSignInAt: null,
    hasExternalId: false,
  };
  const inspecting = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const inspect = vi.fn(async () => {
    inspecting.resolve();
    await proceed.promise;
    return candidate;
  });
  const removeUnused = vi.fn(async () => {});
  const directory = {
    list: async () => ({ identities: [candidate], nextCursor: null }),
    inspect,
    removeUnused,
  };
  const steps = [0, 1].map(() => ({
    eventId: randomUUID(),
    phase: 0,
    occurrence: now.toISOString(),
  }));
  const first = runWorkOSIdentityRetention(
    { ...worker.deps, workosIdentityDirectory: directory },
    steps[0]!,
    vi.fn()
  );
  void first.catch(() => {});
  try {
    await Promise.race([
      inspecting.promise,
      first.then(() => {
        throw new Error("The first claim never reached inspection");
      }),
    ]);
    await expect(
      reserveWorkOSAuthentication(web.db, web.deps.blindIndex, email, now)
    ).resolves.toBe("cleanup_pending");
    await runWorkOSIdentityRetention(
      { ...secondWorker.deps, workosIdentityDirectory: directory },
      steps[1]!,
      vi.fn()
    );
    expect(inspect).toHaveBeenCalledTimes(1);
    proceed.resolve();
    await first;
    expect(removeUnused.mock.calls).toHaveLength(1);
    await expect(
      reserveWorkOSAuthentication(web.db, web.deps.blindIndex, email, now)
    ).resolves.toBe("reserved");
  } finally {
    proceed.resolve();
    await Promise.allSettled([first]);
    await web.db
      .delete(workosRetentionGuard)
      .where(eq(workosRetentionGuard.emailHash, emailHash));
    // The audit table is append-only. Synthetic count-only rows have unique step IDs.
    for (const { eventId } of steps) {
      expect(
        await web.db
          .select({ id: auditLog.id })
          .from(auditLog)
          .where(eq(auditLog.entityId, eventId))
      ).toHaveLength(1);
    }
  }
});
