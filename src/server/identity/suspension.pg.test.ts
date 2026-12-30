import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { session, setting } from "@/server/db/schema";
import { createPgWorld, type PgWorld } from "@/test/pg";

import { SUSPENSION_KEY } from "./suspension-fields";
import { openLinkedWorkOSSession } from "./workos-session";

let world: PgWorld;

beforeAll(() => {
  world = createPgWorld();
});

afterAll(async () => {
  await world.db.delete(setting).where(eq(setting.key, SUSPENSION_KEY));
  await world.close();
});

it("ends a suspended person's sign-in that was under way when suspending came back on", async () => {
  const admin = await world.seed.superAdmin({ email: world.uniqueEmail() });
  await world.seed.authenticator(admin);
  const app = world.as(await world.signedIn(admin, { secondFactor: true }));
  const turn = (value: boolean) =>
    app.changeSetting({ key: SUSPENSION_KEY, value });
  const member = await world.seed.member({ email: world.uniqueEmail() });
  const other = await world.seed.member({ email: world.uniqueEmail() });
  expect(await turn(true)).toMatchObject({ ok: true });
  expect(
    await app.suspendAccount({ userId: member.id, reason: "Spam listings" })
  ).toEqual({ ok: true });
  expect(await turn(false)).toMatchObject({ ok: true });

  // The sign-in reads that suspending is off, then waits to store its
  // session behind this one, which has the same provider session.
  const providerSessionId = `session_${randomUUID()}`;
  const holding = await world.sql.reserve();
  try {
    await holding`begin`;
    await holding`
      insert into session
        (id, user_id, token, workos_session_id, expires_at, created_at, updated_at)
      values
        (${randomUUID()}, ${other.id}, ${randomUUID()}, ${providerSessionId},
         now() + interval '1 hour', now(), now())`;
    const signIn = openLinkedWorkOSSession(
      world,
      {
        providerUserId: `user_${randomUUID()}`,
        providerSessionId,
        email: member.email,
        externalId: null,
      },
      member.email,
      { ip: "203.0.113.21", userAgent: "pg concurrency test" }
    );
    void signIn.catch(() => {});
    await world.waitForLockWaiters(1);
    const switchedOn = turn(true);
    void switchedOn.catch(() => {});
    await Promise.race([switchedOn, world.waitForLockWaiters(2)]);
    await holding`rollback`;

    await expect(signIn).resolves.not.toBeNull();
    await expect(switchedOn).resolves.toMatchObject({ ok: true });
    expect(await world.db.$count(session, eq(session.userId, member.id))).toBe(
      0
    );
  } finally {
    await holding`rollback`.catch(() => {});
    holding.release();
  }
});
