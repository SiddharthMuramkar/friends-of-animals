import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { createHarness, type Harness } from "@/test/harness";
import {
  auditLog,
  user,
  workosRetentionControl,
  workosRetentionGuard,
} from "../../db/schema";
import { reserveWorkOSAuthentication } from "../../identity/workos-retention-guard";
import { runNightly } from "../../outbox/nightly";
import { drainUntilIdle } from "../../outbox/relay";
import type {
  WorkOSIdentityDirectory,
  WorkOSIdentityPresence,
} from "../../ports/identity-provider";
import { runWorkOSIdentityRetention } from "./workos-identity-retention";

const ids = [1, 2, 3, 4, 5, 6].map((n) => `user_synthetic0000000000000${n}`);
const action = "identity.workos_unused_retention";
const idFor = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function record(
  h: Harness,
  index: number,
  patch: Partial<WorkOSIdentityPresence> = {}
): WorkOSIdentityPresence {
  return {
    providerUserId: ids[index]!,
    email: `unused-${index}@example.test`,
    createdAt: new Date(h.clock.now().getTime() - 72 * 60 * 60_000),
    lastSignInAt: null,
    hasExternalId: false,
    ...patch,
  };
}

function directory(records: WorkOSIdentityPresence[], exclusive = true) {
  const entries = new Map(
    records.map((record) => [record.providerUserId, record])
  );
  const list = vi.fn<WorkOSIdentityDirectory["list"]>(async () => ({
    identities: [...entries.values()],
    nextCursor: null,
  }));
  const inspect = vi.fn<WorkOSIdentityDirectory["inspect"]>(
    async (id) => entries.get(id) ?? null
  );
  const remove = vi.fn(async (id: string) => {
    entries.delete(id);
  });
  return {
    list,
    inspect,
    remove,
    entries,
    port: {
      list,
      inspect,
      ...(exclusive ? { removeUnused: remove } : {}),
    } satisfies WorkOSIdentityDirectory,
  };
}

async function initialise(h: Harness) {
  await reserveWorkOSAuthentication(
    h.db,
    h.deps.blindIndex,
    "in-use@example.test",
    h.clock.now()
  );
}

function run(h: Harness, port: WorkOSIdentityDirectory, n = 1) {
  return runWorkOSIdentityRetention(
    { ...h.deps, workosIdentityDirectory: port },
    { eventId: idFor(n), phase: 0, occurrence: h.clock.now().toISOString() },
    vi.fn()
  );
}

async function audited(h: Harness) {
  return await h.db
    .select({ values: auditLog.after })
    .from(auditLog)
    .where(eq(auditLog.action, action))
    .orderBy(auditLog.entityId);
}

describe("nightly WorkOS retention", () => {
  it("uses the audited cutoff and protects linked, matching, external and newly used identities", async () => {
    const h = await createHarness();
    await initialise(h);
    await h.settings.set("retention.workosUnusedIdentityHours", 48);
    const emailMatch = await h.seed.member();
    const linked = await h.seed.member();
    await h.db
      .update(user)
      .set({ workosUserId: ids[1] })
      .where(eq(user.id, linked.id));
    const first = directory([
      record(h, 0),
      record(h, 1),
      record(h, 2, { email: emailMatch.email }),
      record(h, 3, { hasExternalId: true }),
    ]);
    await run(h, first.port);
    expect(first.inspect.mock.calls).toEqual([[ids[0]]]);
    expect(first.remove.mock.calls).toEqual([[ids[0]]]);
    const second = directory([
      record(h, 4, {
        createdAt: new Date(h.clock.now().getTime() - 30 * 60 * 60_000),
      }),
      record(h, 5),
    ]);
    second.inspect.mockImplementation(async (id) => ({
      ...second.entries.get(id)!,
      lastSignInAt: h.clock.now(),
    }));
    await run(h, second.port, 2);
    expect(second.inspect.mock.calls).toEqual([[ids[5]]]);
    expect(second.remove).not.toHaveBeenCalled();
    expect(await audited(h)).toEqual([
      { values: { observed: 4, eligible: 1, deleted: 1 } },
      { values: { observed: 2, eligible: 0, deleted: 0 } },
    ]);
  });

  it("dispatches an independent nightly census while general enforcement is off", async () => {
    const h = await createHarness();
    await initialise(h);
    const fake = directory([record(h, 0)], false);
    const deps = { ...h.deps, workosIdentityDirectory: fake.port };
    expect(await h.settings.get("retention.enforce")).toBe(false);
    await runNightly(deps, h.clock.now().toISOString(), async () => {});
    await drainUntilIdle(deps);
    expect(fake.inspect).toHaveBeenCalledWith(ids[0]);
    expect(fake.remove).not.toHaveBeenCalled();
    expect(await audited(h)).toEqual([
      { values: { observed: 1, eligible: 1, deleted: 0 } },
    ]);
  });

  it("blocks cleanup during authentication and new authentication during a deletion", async () => {
    const h = await createHarness();
    const first = record(h, 0);
    const second = record(h, 1);
    await expect(
      reserveWorkOSAuthentication(
        h.db,
        h.deps.blindIndex,
        first.email,
        h.clock.now()
      )
    ).resolves.toBe("reserved");
    const fake = directory([first, second]);
    const inspection = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    fake.inspect.mockImplementation(async (id) => {
      inspection.resolve();
      await resume.promise;
      return fake.entries.get(id) ?? null;
    });
    const running = run(h, fake.port);
    await inspection.promise;
    try {
      const visitor = h.as(h.visitor());
      expect(
        await visitor.verifyEmailCode({
          intent: "sign-in",
          email: second.email,
          code: "123456",
        })
      ).toEqual({ ok: false, error: "code_invalid" });
      await expect(
        reserveWorkOSAuthentication(
          h.db,
          h.deps.blindIndex,
          second.email,
          h.clock.now()
        )
      ).resolves.toBe("cleanup_pending");
      await run(h, fake.port, 2);
      expect(fake.inspect.mock.calls).toEqual([[second.providerUserId]]);
    } finally {
      resume.resolve();
      await running;
    }
    expect(fake.remove.mock.calls).toEqual([[second.providerUserId]]);
    expect(fake.entries.has(first.providerUserId)).toBe(true);
    await expect(
      reserveWorkOSAuthentication(
        h.db,
        h.deps.blindIndex,
        second.email,
        h.clock.now()
      )
    ).resolves.toBe("reserved");
  });

  it("refuses to link a Google session while the returned address is reserved for cleanup", async () => {
    const email = "google-retention@example.test";
    const h = await createHarness({ googleEmail: email });
    await h.settings.set("auth.googleSignIn", true);
    const visitor = h.as(h.visitor());
    const started = await visitor.startGoogleSignIn({
      state: "google-retention-state",
      redirectUri: "https://foa.example.test/sign-in/google/callback",
    });
    if (!started.ok) throw new Error("Could not start fake Google sign-in");
    const code = new URL(started.url).searchParams.get("code");
    if (!code) throw new Error("Fake Google callback has no code");

    const candidate = record(h, 0, { email });
    const fake = directory([candidate]);
    const inspection = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    fake.inspect.mockImplementation(async () => {
      inspection.resolve();
      await resume.promise;
      return candidate;
    });
    const running = run(h, fake.port);
    try {
      await Promise.race([
        inspection.promise,
        running.then(() => {
          throw new Error("The cleanup claim never reached inspection");
        }),
      ]);
      await h.seed.member({ email });

      expect(await visitor.completeGoogleSignIn({ code })).toEqual({
        ok: false,
        error: "no_account",
      });
      expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
    } finally {
      resume.resolve();
      await running;
    }
    expect(fake.remove).not.toHaveBeenCalled();
  });

  it("keeps the same identity excluded until an interrupted delete can be confirmed", async () => {
    const h = await createHarness();
    await initialise(h);
    const abandoned = record(h, 0);
    const fake = directory([abandoned]);
    fake.remove.mockImplementationOnce(async (id) => {
      fake.entries.delete(id);
      throw new Error("Lost provider response");
    });
    await expect(run(h, fake.port)).rejects.toThrow();
    const [claim] = await h.db
      .select()
      .from(workosRetentionGuard)
      .where(eq(workosRetentionGuard.providerUserId, abandoned.providerUserId));
    expect(claim).toMatchObject({ deleteStarted: true });
    await expect(
      reserveWorkOSAuthentication(
        h.db,
        h.deps.blindIndex,
        abandoned.email,
        h.clock.now()
      )
    ).resolves.toBe("cleanup_pending");
    h.clock.advance({ minutes: 6 });
    await run(h, fake.port);
    expect(fake.remove).toHaveBeenCalledTimes(1);
    expect(await audited(h)).toEqual([
      { values: { observed: 0, eligible: 1, deleted: 1 } },
    ]);
    await expect(
      reserveWorkOSAuthentication(
        h.db,
        h.deps.blindIndex,
        abandoned.email,
        h.clock.now()
      )
    ).resolves.toBe("reserved");
  });

  it("fails closed when the web and worker blind-index keys disagree", async () => {
    const h = await createHarness();
    await initialise(h);
    const other = { of: () => "different-proof" };
    const fake = directory([record(h, 0)]);
    await expect(
      runWorkOSIdentityRetention(
        { ...h.deps, blindIndex: other, workosIdentityDirectory: fake.port },
        {
          eventId: idFor(1),
          phase: 0,
          occurrence: h.clock.now().toISOString(),
        },
        vi.fn()
      )
    ).rejects.toThrow("The identity provider is unavailable");
    await expect(
      reserveWorkOSAuthentication(
        h.db,
        other,
        "key-mismatch@example.test",
        h.clock.now()
      )
    ).resolves.toBe("configuration_changed");
    expect(fake.list).not.toHaveBeenCalled();
    expect(fake.remove).not.toHaveBeenCalled();
  });

  it("persists an opaque cursor across bounded nightly pages", async () => {
    const h = await createHarness();
    await initialise(h);
    const fake = directory([], false);
    fake.list.mockImplementation(async ({ after }) => ({
      identities: [],
      nextCursor: after === undefined ? "opaque-page" : null,
    }));
    const next = vi.fn();
    await runWorkOSIdentityRetention(
      { ...h.deps, workosIdentityDirectory: fake.port },
      { eventId: idFor(1), phase: 3, occurrence: h.clock.now().toISOString() },
      next
    );
    expect(next).not.toHaveBeenCalled();
    expect((await h.db.select().from(workosRetentionControl))[0]?.cursor).toBe(
      "opaque-page"
    );
    await run(h, fake.port, 2);
    expect(fake.list.mock.calls).toEqual([
      [{ limit: 4, after: undefined }],
      [{ limit: 4, after: "opaque-page" }],
    ]);
    expect(
      (await h.db.select().from(workosRetentionControl))[0]?.cursor
    ).toBeNull();
    expect(JSON.stringify(await audited(h))).not.toContain("opaque-page");
  });
});
