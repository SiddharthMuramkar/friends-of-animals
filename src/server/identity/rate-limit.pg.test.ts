import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPgWorld, type PgWorld } from "@/test/pg";
import { reserveCodeAllowance, takeCodeAllowance } from "./rate-limit";
import { CODE_REQUEST_LIMITS } from "./settings";

let world: PgWorld;
beforeAll(() => {
  world = createPgWorld();
});
afterAll(() => world.close());

it("refunds exactly one allowance during a concurrent successful reservation", async () => {
  const input = {
    to: { channel: "email" as const, key: "signer@example.test" },
    ip: "198.51.100.20",
    now: world.clock.now(),
    secret: randomUUID(),
    limits: { ...CODE_REQUEST_LIMITS, perRecipient: 2, perIp: 2 },
  };
  const first = await reserveCodeAllowance(world.db, input);
  if (!first.ok) throw Error("Expected an available reservation");

  const queued = await world.sql.begin(async (blocker) => {
    // Let a reservation and the compensating refund wait on the same rows.
    await blocker`lock table otp_rate_limit in share row exclusive mode`;
    const reserve = reserveCodeAllowance(world.db, input);
    reserve.catch(() => {});
    await world.waitForLockWaiters(1);
    const refund = Promise.all([first.refund(), first.refund()]);
    refund.catch(() => {});
    await world.waitForLockWaiters(2);
    return { reserve, refund };
  });
  const [second] = await Promise.all([queued.reserve, queued.refund]);
  expect(second).toMatchObject({ ok: true });
  expect(await takeCodeAllowance(world.db, input)).toEqual({ ok: true });
  expect(await takeCodeAllowance(world.db, input)).toMatchObject({ ok: false });
});
