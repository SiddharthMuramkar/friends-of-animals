import { expect, it, vi } from "vitest";

import { outbox } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { emit } from "./emit";
import { withPostCommitWake, type WakeSignal } from "./wake";
import { createHarness } from "@/test/harness";
import { readMediaFixture } from "@/test/media-fixtures";
import { emitUserSignedUp } from "./testing";
import { hostedHandlerEnabled } from "./availability";
import {
  consumeOutboxWake,
  repairQueueWakes,
  signalNextDelivery,
} from "./relay";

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
  expect(wake.mock.calls).toEqual([[dueAt, "default"]]);
  wake.mockClear();
  await consumeOutboxWake(h.deps, wake, { maxPasses: 1 });
  expect(h.email.sent).toHaveLength(0);
  expect(wake.mock.calls).toEqual([[dueAt, "default"]]);
  h.clock.advance({ minutes: 1 });
  wake.mockClear();
  await consumeOutboxWake(h.deps, wake, { maxPasses: 1 });
  expect(h.email.sent).toHaveLength(1);
  expect(wake.mock.calls).toEqual([[dueAt, "default"]]);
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
    [new Date(h.clock.now().getTime() + 30_000), "default"],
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
    [new Date(h.clock.now().getTime() + 300_000), "default"],
  ]);
  expect(h.email.sent).toHaveLength(0);
  release();
  await first;
  await consumeOutboxWake(h.deps, wake);
  expect(h.email.sent).toHaveLength(1);
});

it("signals scan, media and default separately without the default Worker claiming file work", async () => {
  const h = await createHarness();
  const signals: WakeSignal[] = [];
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
  expect(signals).toEqual([
    { queue: "scan", at: h.clock.now() },
    { queue: "media", at: h.clock.now() },
  ]);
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

it("wakes the next lane after a scan and after media, while Default work stays responsive", async () => {
  const h = await createHarness();
  const owner = await h.signIn(await h.seed.member());
  const jpeg = readMediaFixture("gpsJpeg");
  const upload = await h.as(owner).requestUpload({
    purpose: "test_upload",
    contentType: "image/jpeg",
    sizeBytes: jpeg.length,
  });
  if (!upload.ok) throw new Error(upload.error);
  expect((await h.storage.put(upload.uploadUrl, jpeg, upload.headers)).ok).toBe(
    true
  );
  const complete = await h.as(owner).completeUpload({ fileId: upload.fileId });
  expect(complete.ok).toBe(true);
  const member = await h.seed.member();
  await emitUserSignedUp(h.deps, member.id);
  const wake = vi.fn(async () => {});
  await consumeOutboxWake(h.deps, wake);
  expect(h.email.lastTo(member.email)).toBeDefined();
  expect(wake).not.toHaveBeenCalled();
  await consumeOutboxWake(h.deps, wake, { queue: "scan" });
  expect(wake).toHaveBeenCalledWith(h.clock.now(), "media");
  wake.mockClear();
  await consumeOutboxWake(h.deps, wake, { queue: "media" });
  expect(wake).toHaveBeenCalledWith(h.clock.now(), "default");
});

it("leaves unconfigured work dormant and repairs its expired claim when configured again", async () => {
  const h = await createHarness();
  const id = uuidv7(h.clock.now());
  await emit(h.db, h.clock, {
    type: "files.file_uploaded",
    aggregate: { type: "file_asset", id },
    payload: { fileId: id },
  });
  const wake = vi.fn(async () => {});
  const disabled = hostedHandlerEnabled({
    normalStorage: false,
    mediaStorage: false,
    scan: false,
    image: false,
    certificatePdf: false,
  });
  await consumeOutboxWake(h.deps, wake, {
    queue: "scan",
    handlerEnabled: disabled,
  });
  await repairQueueWakes(h.deps, wake, disabled);
  expect(wake).not.toHaveBeenCalled();
  expect(await h.db.select().from(outbox)).toMatchObject([
    { attempts: 0, status: "pending" },
  ]);

  const lease = new Date(h.clock.now().getTime() + 300_000);
  await h.db.update(outbox).set({ lockedUntil: lease, attempts: 1 });
  const configured = hostedHandlerEnabled({
    normalStorage: true,
    mediaStorage: true,
    scan: true,
    image: false,
    certificatePdf: false,
  });
  await repairQueueWakes(h.deps, wake, configured);
  expect(wake).toHaveBeenCalledWith(lease, "scan");
  wake.mockClear();
  h.clock.advance({ minutes: 5 });
  await consumeOutboxWake(h.deps, wake, {
    queue: "scan",
    handlerEnabled: configured,
  });
  expect(await h.db.select().from(outbox)).toMatchObject([
    { attempts: 2, status: "dispatched" },
  ]);
  expect(wake).not.toHaveBeenCalled();
});
