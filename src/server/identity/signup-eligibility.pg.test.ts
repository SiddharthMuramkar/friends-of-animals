import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import { setting, signupAllowlistEntry } from "@/server/db/schema";
import { createPgWorld } from "@/test/pg";

import { isSignupAllowed, SIGNUP_ALLOWLIST_EMAIL } from "./signup-eligibility";
import { SIGNUP_MODE_KEY } from "./signup-mode";

const world = createPgWorld();
afterAll(() => world.close());

it("serializes removal behind account creation and denies later completion", async () => {
  const email = world.uniqueEmail();
  const now = world.clock.now();
  const [previous] = await world.db
    .select()
    .from(setting)
    .where(eq(setting.key, SIGNUP_MODE_KEY));
  await world.db
    .insert(setting)
    .values({
      key: SIGNUP_MODE_KEY,
      value: "listed",
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: setting.key,
      set: { value: "listed", updatedAt: now, signOffIssue: null },
    });
  const account = await world.seed.superAdmin();
  await world.seed.authenticator(account);
  const admin = world.as(await world.signedIn(account, { secondFactor: true }));
  const options = {
    appEnv: "local" as const,
    blindIndex: world.deps.blindIndex,
    now,
    forAccountCreation: true,
  };
  const hash = world.deps.blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, email);
  let removal: ReturnType<typeof admin.removeSignupAllowlistEntry> | undefined;
  try {
    expect(await admin.addSignupAllowlistEntry(email)).toEqual({
      ok: true,
      changed: true,
    });
    const [entry] = await world.db
      .select({ id: signupAllowlistEntry.id })
      .from(signupAllowlistEntry)
      .where(eq(signupAllowlistEntry.emailHash, hash));

    await world.db.transaction(async (tx) => {
      expect(await isSignupAllowed(tx, email, options)).toBe(true);
      removal = admin.removeSignupAllowlistEntry(entry!.id);
      void removal.catch(() => {});
      await world.waitForLockWaiters(1);
      expect(await isSignupAllowed(tx, email, options)).toBe(true);
    });

    await expect(removal).resolves.toEqual({ ok: true, changed: true });
    expect(
      await world.db.transaction((tx) => isSignupAllowed(tx, email, options))
    ).toBe(false);
  } finally {
    await Promise.allSettled([removal]);
    await world.db
      .delete(signupAllowlistEntry)
      .where(eq(signupAllowlistEntry.emailHash, hash));
    await world.db.delete(setting).where(eq(setting.key, SIGNUP_MODE_KEY));
    if (previous) await world.db.insert(setting).values(previous);
  }
});
