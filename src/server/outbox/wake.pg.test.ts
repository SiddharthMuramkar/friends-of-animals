import { inArray } from "drizzle-orm";
import { expect, it } from "vitest";

import { outbox } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { createPgWorld } from "@/test/pg";

import { emit } from "./emit";
import { userSignedUp } from "./testing";
import { withPostCommitWake, type WakeSignal } from "./wake";

it("isolates the post-commit signals of concurrent real Postgres transactions", async () => {
  const world = createPgWorld();
  const times: WakeSignal[] = [];
  const db = withPostCommitWake(world.db, (dates) => times.push(...dates));
  const now = world.clock.now();
  const committedAt = new Date(now.getTime() + 10000);
  const lostId = uuidv7(now);
  const committedId = uuidv7(now);
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rolledBack = db.transaction(async (tx) => {
    await tx.transaction((nested) =>
      emit(nested, world.clock, userSignedUp(lostId))
    );
    entered();
    await pause;
    throw new Error("rollback");
  });
  // Attach the rejection handler before releasing the paused transaction.
  const rejected = expect(rolledBack).rejects.toThrow("rollback");
  try {
    await started;
    await db.transaction((tx) =>
      emit(tx, world.clock, userSignedUp(committedId), {
        availableAt: committedAt,
      })
    );
    expect(times).toEqual([{ queue: "default", at: committedAt }]);
    const rows = await world.db
      .select()
      .from(outbox)
      .where(inArray(outbox.aggregateId, [lostId, committedId]));
    expect(rows.map((row) => row.aggregateId)).toEqual([committedId]);
  } finally {
    release();
    try {
      await rejected;
    } finally {
      await world.db
        .delete(outbox)
        .where(inArray(outbox.aggregateId, [lostId, committedId]));
      await world.close();
    }
  }
  expect(times).toEqual([{ queue: "default", at: committedAt }]);
});
