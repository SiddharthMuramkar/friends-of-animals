import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { capturedMessage, retentionRunProgress } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { createPgWorld, type PgWorld } from "@/test/pg";

import { runScheduledRetentionPage } from "./sweep";

let world: PgWorld;

beforeAll(() => {
  world = createPgWorld();
});

afterAll(async () => {
  await world.close();
});

it("does not delete when enforcement is disabled before a waiting page acquires its lock", async () => {
  const before = await world.deps.settings.get("retention.enforce");
  const now = world.clock.now();
  const runId = uuidv7(now);
  const messageId = uuidv7(now);
  const ctx = {
    ...world.deps,
    actor: { kind: "system", process: "worker" } as const,
  };
  const lock = await world.sql.reserve();
  let waiting: Promise<void> | undefined;
  try {
    await world.deps.settings.set("retention.enforce", true);
    await world.db
      .execute(sql`INSERT INTO captured_message (id, channel, to_address, subject, body_text, created_at)
      VALUES (${messageId}, 'email', 'test@example.test', 'subject', 'body', '2000-01-01T00:00:00Z')`);
    // Start an enforcing scheduled run before its captured-message page.
    await runScheduledRetentionPage(
      ctx,
      {
        runId,
        eventId: uuidv7(now),
        successorEventId: uuidv7(now),
        phase: 0,
      },
      async () => {}
    );
    await lock`begin`;
    await lock`select pg_advisory_xact_lock(114, 1)`;
    waiting = runScheduledRetentionPage(
      ctx,
      {
        runId,
        eventId: uuidv7(now),
        successorEventId: uuidv7(now),
        phase: 2,
        dryRun: false,
      },
      async () => {}
    );
    void waiting.catch(() => {});
    await world.waitForLockWaiters(1);
    await world.deps.settings.set("retention.enforce", false);
    await lock`rollback`;
    await waiting;
    expect(
      await world.db.$count(capturedMessage, eq(capturedMessage.id, messageId))
    ).toBe(1);
  } finally {
    await lock`rollback`.catch(() => {});
    lock.release();
    await Promise.allSettled([waiting]);
    await world.db
      .delete(capturedMessage)
      .where(eq(capturedMessage.id, messageId));
    await world.db
      .delete(retentionRunProgress)
      .where(eq(retentionRunProgress.id, runId));
    await world.deps.settings.set("retention.enforce", before);
  }
});
