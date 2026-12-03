import { expect, it } from "vitest";

import { outbox } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { createHarness } from "@/test/harness";

import { emit } from "./emit";
import { userSignedUp } from "./testing";
import { afterCommitWake, withPostCommitWake } from "./wake";

it("rings once after each committed due time, never for a rolled-back savepoint or transaction", async () => {
  const h = await createHarness();
  const signals: Date[] = [];
  const reads: Promise<unknown[]>[] = [];
  const db = withPostCommitWake(h.db, (times) => {
    signals.push(...times);
    reads.push(h.db.select().from(outbox));
  });
  const now = h.clock.now();
  const later = new Date(now.getTime() + 10000);
  const lost = new Date(now.getTime() + 20000);
  const event = () => userSignedUp(uuidv7(now));

  await expect(
    db.transaction(async (tx) => {
      await tx.transaction((nested) => emit(nested, h.clock, event()));
      expect(signals).toEqual([]);
      throw new Error("rolled back");
    })
  ).rejects.toThrow("rolled back");
  expect(signals).toEqual([]);
  expect(await h.db.select().from(outbox)).toHaveLength(0);

  await db.transaction(async (tx) => {
    await expect(
      tx.transaction(async (nested) => {
        await emit(nested, h.clock, event(), { availableAt: lost });
        throw new Error("savepoint rolled back");
      })
    ).rejects.toThrow("savepoint rolled back");
    await emit(tx, h.clock, event());
    await tx.transaction(async (nested) => {
      await emit(nested, h.clock, event());
      await emit(nested, h.clock, event(), { availableAt: later });
    });
    expect(signals).toEqual([]);
  });
  expect(signals).toEqual([now, later]);
  expect(await reads[0]).toHaveLength(3);
});

it("registers work after commit and preserves the delivery when publication fails", async () => {
  const h = await createHarness();
  const deferred: (() => Promise<void>)[] = [];
  const db = withPostCommitWake(
    h.db,
    afterCommitWake(
      async () => {
        throw new Error("provider unavailable with sensitive detail");
      },
      (work) => deferred.push(work),
      h.errors
    )
  );
  const member = await h.seed.member();
  await db.transaction(async (tx) => {
    await emit(tx, h.clock, userSignedUp(member.id));
    expect(deferred).toHaveLength(0);
  });
  expect(deferred).toHaveLength(1);
  expect(await h.db.select().from(outbox)).toHaveLength(1);
  await deferred[0]?.();
  expect(h.errors.reported).toMatchObject([
    { message: "Outbox wake-up publication failed" },
  ]);
  await h.drain();
  expect(h.email.lastTo(member.email)).toBeDefined();
});

it("rings each queue that a commit adds Deliveries to, with its earliest due time", async () => {
  const h = await createHarness();
  const rung: [string, Date[]][] = [];
  const db = withPostCommitWake(h.db, (times, queue) =>
    rung.push([queue, [...times]])
  );
  const now = h.clock.now();
  const later = new Date(now.getTime() + 60_000);
  const fileId = uuidv7(now);
  const certificateId = uuidv7(now);
  await db.transaction(async (tx) => {
    await emit(tx, h.clock, {
      type: "files.file_uploaded",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId },
    });
    await emit(
      tx,
      h.clock,
      {
        type: "certificate.render",
        aggregate: { type: "certificate", id: certificateId },
        payload: { certificateId },
      },
      { availableAt: later }
    );
    await emit(tx, h.clock, userSignedUp(uuidv7(now)));
  });
  expect(rung).toEqual([
    ["default", [now]],
    ["scan", [now]],
    ["media", [later]],
  ]);

  rung.length = 0;
  await db.transaction((tx) =>
    emit(tx, h.clock, {
      type: "files.file_uploaded",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId },
    })
  );
  expect(rung).toEqual([["scan", [now]]]);
});

it("publishes each rung queue's earliest time to that queue after commit", async () => {
  const h = await createHarness();
  const deferred: (() => Promise<void>)[] = [];
  const published: unknown[][] = [];
  const db = withPostCommitWake(
    h.db,
    afterCommitWake(
      async (...args) => {
        published.push(args);
      },
      (work) => deferred.push(work),
      h.errors
    )
  );
  const now = h.clock.now();
  const fileId = uuidv7(now);
  await db.transaction(async (tx) => {
    await emit(tx, h.clock, userSignedUp(uuidv7(now)));
    await emit(tx, h.clock, {
      type: "files.file_uploaded",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId },
    });
  });
  for (const work of deferred) await work();
  expect(published).toEqual([[now], [now, "scan"]]);
});
