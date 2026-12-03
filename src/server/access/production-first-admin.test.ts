import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";
import { auditLog, user, userRole } from "../db/schema";
import { runProductionFirstAdmin } from "./production-first-admin";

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
    expect(await runProductionFirstAdmin(fixture, { kind: "preflight" })).toBe(
      "target-verified"
    );
    await expect(
      runProductionFirstAdmin(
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
      await runProductionFirstAdmin(fixture, {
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
      await runProductionFirstAdmin(fixture, {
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
      await runProductionFirstAdmin(fixture, {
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
      runProductionFirstAdmin(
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
      runProductionFirstAdmin(fixture, { kind: "preflight" })
    ).rejects.toThrow(/restricted app connection/i);
    expect(await fixture.db.select().from(auditLog)).toEqual([]);
  } finally {
    await fixture.db.$client.close();
  }
});
