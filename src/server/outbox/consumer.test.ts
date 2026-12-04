import { and, eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { fileAsset, outbox } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { emit } from "./emit";
import { runNightly } from "./nightly";
import type { MediaCapability } from "./queues";
import type { WakeQueue } from "./wake";
import { createHarness, type Harness } from "@/test/harness";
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

it("the default Worker never claims or signals Scan or media work", async () => {
  const h = await createHarness();
  const fileId = uuidv7(h.clock.now());
  await h.db.transaction(async (tx) => {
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
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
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

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);

/** A member uploads a picture whose clean Scan queues its Derivatives. */
async function upload(h: Harness) {
  const owner = await h.signIn(await h.seed.member());
  const requested = await h.as(owner).requestUpload({
    purpose: "test_upload",
    contentType: "image/png",
    sizeBytes: PNG.length,
  });
  if (!requested.ok) throw new Error(`refused: ${requested.error}`);
  await h.storage.put(requested.uploadUrl, PNG, requested.headers);
  const completed = await h
    .as(owner)
    .completeUpload({ fileId: requested.fileId });
  if (!completed.ok) throw new Error(`not completed: ${completed.error}`);
  return requested.fileId;
}

async function fileStatus(h: Harness, fileId: string) {
  const [row] = await h.db
    .select({ status: fileAsset.status })
    .from(fileAsset)
    .where(eq(fileAsset.id, fileId));
  return row?.status;
}

async function pending(h: Harness, handler: string) {
  return h.db
    .select({ attempts: outbox.attempts })
    .from(outbox)
    .where(and(eq(outbox.handler, handler), eq(outbox.status, "pending")));
}

const SCANNING = new Set<MediaCapability>(["storage", "scan"]);

it("the Scan consumer scans, then rings the media topic for the Derivatives before acknowledging", async () => {
  const h = await createHarness();
  const fileId = await upload(h);
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
  await consumeOutboxWake(h.deps, wake, {
    queue: "scan",
    capabilities: SCANNING,
  });
  expect(await fileStatus(h, fileId)).toBe("clean");
  // processing_requested also tells the entry (default queue).
  expect(wake.mock.calls).toEqual([[h.clock.now()], [h.clock.now(), "media"]]);
  expect(await pending(h, "files.process_image")).toEqual([{ attempts: 0 }]);
});

it("a Scan consumer that can't scan claims nothing and does not signal, so nothing loops", async () => {
  const h = await createHarness();
  const fileId = await upload(h);
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
  for (const capabilities of [
    new Set<MediaCapability>(),
    new Set<MediaCapability>(["storage"]),
  ])
    await consumeOutboxWake(h.deps, wake, { queue: "scan", capabilities });
  expect(wake).not.toHaveBeenCalled();
  expect(await fileStatus(h, fileId)).toBe("uploaded");
  expect(await pending(h, "files.scan_file")).toEqual([{ attempts: 0 }]);
});

it("a redelivered Scan wake recovers committed downstream work after publication failed", async () => {
  const h = await createHarness();
  const fileId = await upload(h);
  const scan = { queue: "scan" as const, capabilities: SCANNING };
  const failMedia = vi.fn(async (_at: Date, queue?: WakeQueue) => {
    if (queue === "media") throw new Error("media topic unavailable");
  });
  await expect(consumeOutboxWake(h.deps, failMedia, scan)).rejects.toThrow(
    "media topic unavailable"
  );
  expect(await fileStatus(h, fileId)).toBe("clean");

  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
  await consumeOutboxWake(h.deps, wake, { ...scan, redelivered: true });
  expect(wake.mock.calls).toContainEqual([h.clock.now(), "media"]);
  expect(await pending(h, "files.process_image")).toEqual([{ attempts: 0 }]);
});

it("the media consumer runs only set-up processing, and rings the default Worker for what follows", async () => {
  const h = await createHarness();
  const fileId = await upload(h);
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
  await consumeOutboxWake(h.deps, wake, {
    queue: "scan",
    capabilities: SCANNING,
  });
  wake.mockClear();
  // Storage alone can build ZIPs, not Derivatives.
  await consumeOutboxWake(h.deps, wake, {
    queue: "media",
    capabilities: new Set(["storage"]),
  });
  expect(wake).not.toHaveBeenCalled();
  expect(await pending(h, "files.process_image")).toEqual([{ attempts: 0 }]);
  await consumeOutboxWake(h.deps, wake, {
    queue: "media",
    capabilities: new Set(["storage", "images"]),
  });
  expect(await pending(h, "files.process_image")).toEqual([]);
  expect(await fileStatus(h, fileId)).toBe("clean");
  // files.file_ready goes to the default queue: the implicit Wake-up.
  expect(wake.mock.calls).toEqual([[h.clock.now()]]);
});

it("a bounded Scan drain re-signals its own topic when more Scans are due", async () => {
  const h = await createHarness();
  await upload(h);
  await upload(h);
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
  await consumeOutboxWake(h.deps, wake, {
    queue: "scan",
    capabilities: SCANNING,
    maxPasses: 1,
  });
  expect(wake.mock.calls).toEqual([
    [h.clock.now()],
    [h.clock.now(), "media"],
    [h.clock.now(), "scan"],
  ]);
  // A failed successor signal fails the callback: the Queue redelivers.
  const failed = vi.fn(async (_at: Date, queue?: WakeQueue) => {
    if (queue === "scan") throw new Error("queue unavailable");
  });
  await expect(
    consumeOutboxWake(h.deps, failed, {
      queue: "scan",
      capabilities: SCANNING,
      maxPasses: 0,
    })
  ).rejects.toThrow("queue unavailable");
});

it("nightly repair finds lost Scan and media wake-ups, future ones included", async () => {
  const h = await createHarness();
  const later = new Date(h.clock.now().getTime() + 3_600_000);
  const fileId = uuidv7(h.clock.now());
  const certificateId = uuidv7(h.clock.now());
  await h.db.transaction(async (tx) => {
    await emit(
      tx,
      h.clock,
      {
        type: "files.file_uploaded",
        aggregate: { type: "file_asset", id: fileId },
        payload: { fileId },
      },
      { availableAt: later }
    );
    await emit(tx, h.clock, {
      type: "certificate.render",
      aggregate: { type: "certificate", id: certificateId },
      payload: { certificateId },
    });
  });
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});
  await runNightly(h.deps, "2027-01-15T22:00:00.000Z", wake);
  expect(wake.mock.calls).toEqual(
    expect.arrayContaining([
      [later, "scan"],
      [h.clock.now(), "media"],
    ])
  );
});
