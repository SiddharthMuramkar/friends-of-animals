import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";
import {
  auditLog,
  outbox,
  secondFactor,
  secondFactorLockout,
  session,
  sessionSecondFactor,
  user,
  userRole,
  webauthnChallenge,
} from "../db/schema";
import { ensureVerifiedAccount } from "../identity/verified-account";
import { recoverSuperAdminSecondFactors } from "../modules/second-factor/manage";
import { runProductionOperation } from "./production-operations";

const clock = new FakeClock();
const email = "owner@example.test";

async function appDatabase({ schemaCreate = false } = {}) {
  const db = await createTestDb();
  // The isolated PGlite database has no deployment connection.
  await db.execute(sql`create role foa_app login nocreatedb nocreaterole`);
  await db.execute(sql`revoke create on schema public from public`);
  await db.execute(sql`grant usage on schema public to foa_app`);
  if (schemaCreate)
    await db.execute(sql`grant create on schema public to foa_app`);
  await db.execute(
    sql`grant select, insert, update, delete on all tables in schema public to foa_app`
  );
  await db.execute(
    sql`grant usage, select on all sequences in schema public to foa_app`
  );
  await db.execute(sql`set session authorization foa_app`);
  const [database] = await db
    .select({ name: sql<string>`current_database()` })
    .from(sql`(values (1)) as probe`);
  if (!database) throw new Error("Missing test database");
  return { db, clock, database: database.name };
}

it("reads the expected target without writing", async () => {
  const fixture = await appDatabase();
  try {
    expect(await runProductionOperation(fixture, { kind: "preflight" })).toBe(
      "target-verified"
    );
    await expect(
      runProductionOperation(
        { ...fixture, database: "other" },
        { kind: "preflight" }
      )
    ).rejects.toThrow(/restricted app connection/i);
    expect(await fixture.db.select().from(user)).toEqual([]);
    expect(await fixture.db.select().from(auditLog)).toEqual([]);
  } finally {
    await fixture.db.$client.close();
  }
});

it("rolls back the User, grant, and audit during a dry run", async () => {
  const fixture = await appDatabase();
  try {
    expect(
      await runProductionOperation(fixture, {
        kind: "bootstrap-first-admin",
        email,
        dryRun: true,
      })
    ).toBe("bootstrap-rolled-back");
    expect(await fixture.db.select().from(user)).toEqual([]);
    expect(await fixture.db.select().from(userRole)).toEqual([]);
    expect(await fixture.db.select().from(auditLog)).toEqual([]);
  } finally {
    await fixture.db.$client.close();
  }
});

it("creates one audited first admin and refuses a second bootstrap", async () => {
  const fixture = await appDatabase();
  try {
    expect(
      await runProductionOperation(fixture, {
        kind: "bootstrap-first-admin",
        email,
        dryRun: false,
      })
    ).toBe("first-admin-created");
    expect(await fixture.db.select().from(user)).toMatchObject([{ email }]);
    expect(await fixture.db.select().from(userRole)).toMatchObject([
      { role: "super_admin" },
    ]);
    expect(await fixture.db.select().from(auditLog)).toMatchObject([
      { actorKind: "system", actorProcess: "cli", action: "role.granted" },
    ]);
    expect(
      await runProductionOperation(fixture, {
        kind: "bootstrap-first-admin",
        email: "second@example.test",
        dryRun: false,
      })
    ).toBe("first-admin-exists");
    expect(await fixture.db.select().from(user)).toHaveLength(1);
    expect(await fixture.db.select().from(auditLog)).toHaveLength(1);
  } finally {
    await fixture.db.$client.close();
  }
});

it("refuses a privileged database login before bootstrapping", async () => {
  const db = await createTestDb();
  try {
    await expect(
      runProductionOperation(
        { db, clock, database: "postgres" },
        {
          kind: "bootstrap-first-admin",
          email,
          dryRun: false,
        }
      )
    ).rejects.toThrow(/restricted app connection/i);
    expect(await db.select().from(user)).toEqual([]);
  } finally {
    await db.$client.close();
  }
});

it("refuses an app login that unexpectedly has schema write privileges", async () => {
  const fixture = await appDatabase({ schemaCreate: true });
  try {
    await expect(
      runProductionOperation(fixture, { kind: "preflight" })
    ).rejects.toThrow(/restricted app connection/i);
    expect(await fixture.db.select().from(auditLog)).toEqual([]);
  } finally {
    await fixture.db.$client.close();
  }
});

it("rolls back recovery and then commits factor cleanup, audit and WorkOS revocation together", async () => {
  const fixture = await appDatabase();
  const { db } = fixture;
  try {
    await runProductionOperation(fixture, {
      kind: "bootstrap-first-admin",
      email,
      dryRun: false,
    });
    const [admin] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    if (!admin) throw new Error("Expected a synthetic super admin");
    const now = clock.now();
    const until = new Date(now.getTime() + 60_000);
    const sessionId = randomUUID();
    const providerSessionId = `session_${randomUUID()}`;
    await db.insert(secondFactor).values({
      id: randomUUID(),
      userId: admin.id,
      kind: "totp",
      label: "Test authenticator",
      totpSecretSealed: "synthetic",
      confirmedAt: now,
      createdAt: now,
    });
    await db.insert(session).values({
      id: sessionId,
      userId: admin.id,
      token: "synthetic",
      workosSessionId: providerSessionId,
      createdAt: now,
      updatedAt: now,
      expiresAt: until,
    });
    await db.insert(sessionSecondFactor).values({
      sessionId,
      verifiedAt: now,
      method: "totp",
    });
    await db.insert(webauthnChallenge).values({
      sessionId,
      challenge: "synthetic",
      purpose: "verify",
      expiresAt: until,
    });
    await db.insert(secondFactorLockout).values({
      userId: admin.id,
      failures: 5,
      lockedUntil: until,
    });

    const recovery = {
      kind: "reset-second-factor",
      email: email.toUpperCase(),
    } as const;
    expect(
      await runProductionOperation(fixture, { ...recovery, dryRun: true })
    ).toBe("recovery-rolled-back");
    expect(await db.select().from(secondFactor)).toHaveLength(1);
    expect(await db.select().from(session)).toHaveLength(1);
    expect(await db.select().from(sessionSecondFactor)).toHaveLength(1);
    expect(await db.select().from(webauthnChallenge)).toHaveLength(1);
    expect(await db.select().from(secondFactorLockout)).toHaveLength(1);
    expect(await db.select().from(outbox)).toEqual([]);
    expect(await db.select().from(auditLog)).toHaveLength(1);

    expect(
      await runProductionOperation(fixture, { ...recovery, dryRun: false })
    ).toBe("factors-reset");
    expect(await db.select().from(secondFactor)).toEqual([]);
    expect(await db.select().from(session)).toEqual([]);
    expect(await db.select().from(sessionSecondFactor)).toEqual([]);
    expect(await db.select().from(webauthnChallenge)).toEqual([]);
    expect(await db.select().from(secondFactorLockout)).toEqual([]);
    expect(await db.select().from(outbox)).toMatchObject([
      {
        eventType: "identity.session_ended",
        payload: { providerSessionId },
      },
    ]);
    expect(
      await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "second_factor.reset"))
    ).toMatchObject([
      { actorKind: "system", actorProcess: "cli", entityId: admin.id },
    ]);
    expect(await db.select().from(userRole)).toMatchObject([
      { role: "super_admin" },
    ]);
  } finally {
    await db.$client.close();
  }
});

it("restricts protected recovery to the CLI and a current global super admin", async () => {
  const fixture = await appDatabase();
  try {
    const ordinary = await ensureVerifiedAccount(fixture, {
      email,
      name: "Ordinary member",
    });
    await expect(
      recoverSuperAdminSecondFactors(
        {
          ...fixture,
          actor: {
            kind: "user",
            userId: ordinary.id,
            sessionId: randomUUID(),
            meta: { ip: "127.0.0.1", userAgent: "test" },
          },
        },
        { email }
      )
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(
      await runProductionOperation(fixture, {
        kind: "reset-second-factor",
        email,
        dryRun: false,
      })
    ).toBe("recovery-target-not-found");
    expect(await fixture.db.select().from(auditLog)).toEqual([]);
  } finally {
    await fixture.db.$client.close();
  }
});
