import { expect, it, vi } from "vitest";

import { outbox } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { emit } from "./emit";
import { withPostCommitWake } from "./wake";
import { createHarness } from "@/test/harness";
import { emitUserSignedUp } from "./testing";
import { consumeOutboxWake, signalNextDelivery } from "./relay";

it("repairs a lost future signal, avoids early sends, and wakes remaining due business work after a bounded pass", async () => {
  const h = await createHarness();
  const one = await h.seed.member();
  const two = await h.seed.member();
  const dueAt = new Date(h.clock.now().getTime() + 60_000);
  await emitUserSignedUp(h.deps, one.id, { availableAt: dueAt });
  await emitUserSignedUp(h.deps, two.id, { availableAt: dueAt });
  const wake = vi.fn(async (_at: Date) => {});
  // Nightly looks at the entire pending queue, not just current due rows.
  await signalNextDelivery(h.deps, wake);
  expect(wake.mock.calls).toEqual([[dueAt]]);
  wake.mockClear();
  await consumeOutboxWake(h.deps, wake, { maxPasses: 1 });
  expect(h.email.sent).toHaveLength(0);
  expect(wake.mock.calls).toEqual([[dueAt]]);
  h.clock.advance({ minutes: 1 });
  wake.mockClear();
  await consumeOutboxWake(h.deps, wake, { maxPasses: 1 });
  expect(h.email.sent).toHaveLength(1);
  expect(wake.mock.calls).toEqual([[dueAt]]);
  wake.mockClear();
  await consumeOutboxWake(h.deps, wake);
  await consumeOutboxWake(h.deps, wake);
  expect(h.email.sent).toHaveLength(2);
  expect(wake.mock.calls).toEqual([]);
});

it("resignals a retry before acknowledging, then exhausts only once with a sanitized report", async () => {
  const h = await createHarness();
  const member = await h.seed.member();
  await emitUserSignedUp(h.deps, member.id);
  h.email.failNext(5, new Error("sensitive provider detail"));
  const failedWake = vi.fn(async (_at: Date) => {
    throw new Error("queue unavailable");
  });
  await expect(
    consumeOutboxWake(h.deps, failedWake, { errors: h.errors })
  ).rejects.toThrow("queue unavailable");
  expect(failedWake.mock.calls).toEqual([
    [new Date(h.clock.now().getTime() + 30_000)],
  ]);
  const wake = vi.fn(async (_at: Date) => {});
  // Retried queue callback is early; it doesn't count as a delivery try.
  await consumeOutboxWake(h.deps, wake, { errors: h.errors });
  expect(wake.mock.calls).toEqual(failedWake.mock.calls);
  for (const seconds of [30, 60, 120, 240]) {
    h.clock.advance({ seconds });
    await consumeOutboxWake(h.deps, wake, { errors: h.errors });
  }
  await consumeOutboxWake(h.deps, wake, { errors: h.errors });
  expect(h.errors.reported).toMatchObject([
    {
      message: "Outbox delivery exhausted retries",
      tags: { handler: "notifications.dispatch", reason: "handler_failed" },
      extra: { attempts: 5, deliveryId: expect.any(String) },
    },
  ]);
  expect(h.email.sent).toHaveLength(0);
});

it("duplicate signals respect an active lease and schedule its expiry instead of re-delivering", async () => {
  const h = await createHarness();
  const member = await h.seed.member();
  await emitUserSignedUp(h.deps, member.id);
  let began!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    began = resolve;
  });
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  const wake = vi.fn(async (_at: Date) => {});
  const first = consumeOutboxWake(
    {
      ...h.deps,
      email: {
        async send(message) {
          began();
          await pause;
          await h.email.send(message);
        },
      },
    },
    wake
  );
  await started;
  await consumeOutboxWake(h.deps, wake);
  expect(wake.mock.calls).toEqual([
    [new Date(h.clock.now().getTime() + 300_000)],
  ]);
  expect(h.email.sent).toHaveLength(0);
  release();
  await first;
  await consumeOutboxWake(h.deps, wake);
  expect(h.email.sent).toHaveLength(1);
});

it("leaves scans and certificate rendering durable without a standard Worker wake-up or claim", async () => {
  const h = await createHarness();
  const signals: Date[] = [];
  const db = withPostCommitWake(h.db, (times) => signals.push(...times));
  const fileId = uuidv7(h.clock.now());
  await db.transaction(async (tx) => {
    await emit(tx, h.clock, {
      type: "files.file_uploaded",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId },
    });
    const certificateId = uuidv7(h.clock.now());
    await emit(tx, h.clock, {
      type: "certificate.render",
      aggregate: { type: "certificate", id: certificateId },
      payload: { certificateId },
    });
  });
  expect(signals).toEqual([]);
  const wake = vi.fn(async (_at: Date) => {});
  await consumeOutboxWake(h.deps, wake);
  expect(wake).not.toHaveBeenCalled();
  const deliveries = await h.db.select().from(outbox);
  expect(deliveries).toHaveLength(2);
  expect(deliveries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        handler: "files.scan_file",
        status: "pending",
        attempts: 0,
      }),
      expect.objectContaining({
        handler: "certificate.render",
        status: "pending",
        attempts: 0,
      }),
    ])
  );
});
