import { eq } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";

import { createApp } from "@/server/app";
import { auditLog, workosRetentionGuard } from "@/server/db/schema";
import {
  lockWorkOSRetentionEmail,
  reserveWorkOSAuthentication,
  workOSRetentionEmailHash,
} from "@/server/identity/workos-retention-guard";
import { fakeIdentityProvider } from "@/server/ports/identity-provider-fake";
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

it("waits for a concurrent cleanup claim before linking a Google session", async () => {
  const email = web.uniqueEmail();
  const emailHash = workOSRetentionEmailHash(web.deps.blindIndex, email);
  const now = web.clock.now();
  const auth = { ...web.deps.auth, secret: randomUUID() };
  const identityProvider = fakeIdentityProvider({
    googleEmail: email,
    now: () => web.clock.now(),
    captureCode: async () => {},
  });
  const visitor = createApp({ ...web.deps, auth, identityProvider }).as({
    kind: "visitor",
    meta: { ip: "203.0.113.20", userAgent: "pg concurrency test" },
  });
  const oldSetting = await web.deps.settings.get("auth.googleSignIn");
  let completing: ReturnType<typeof visitor.completeGoogleSignIn> | undefined;
  try {
    await web.deps.settings.set("auth.googleSignIn", true);
    const started = await visitor.startGoogleSignIn({
      state: randomBytes(32).toString("base64url"),
      redirectUri: new URL("/sign-in/google/callback", auth.baseUrl).href,
    });
    if (!started.ok) throw new Error("Could not start fake Google sign-in");
    const code = new URL(started.url).searchParams.get("code");
    if (!code) throw new Error("Fake Google callback has no code");

    await worker.db.transaction(async (tx) => {
      await lockWorkOSRetentionEmail(tx, emailHash);
      await tx.insert(workosRetentionGuard).values({
        emailHash,
        authUntil: now,
        providerUserId: `user_${randomUUID()}`,
        claimToken: randomUUID(),
        claimUntil: new Date(now.getTime() + 5 * 60_000),
      });
      // An account can appear after cleanup finds a candidate. The web
      // pool must wait for the worker's uncommitted claim before linking.
      await web.seed.member({ email });
      completing = visitor.completeGoogleSignIn({ code });
      void completing.catch(() => {});
      await web.waitForLockWaiters(1);
    });

    expect(await completing).toEqual({ ok: false, error: "no_account" });
    expect(web.deps.cookies.header()).toBe("");
  } finally {
    await Promise.allSettled([completing]);
    await web.db
      .delete(workosRetentionGuard)
      .where(eq(workosRetentionGuard.emailHash, emailHash));
    await web.deps.settings.set("auth.googleSignIn", oldSetting);
    web.deps.cookies.clear();
  }
});
