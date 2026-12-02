// A fresh database set up the way production's Neon database is (#316):
// `pnpm db:bootstrap` as an owner role that, like Neon's, may create roles
// and databases but is no superuser, then every migration as foa_migrator,
// then the website and Worker as their own limited logins. Real roles on
// real PostgreSQL (`pnpm test:pg`): PGlite has one superuser session.
//
// Roles are cluster-wide, and 0072 grants the Worker's deletions to
// `foa_worker` by name, so this file creates the real role names and drops
// them afterwards. It refuses to start if they already exist.

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { donation, receipt } from "@/server/db/schema";
import { donationForm } from "@/server/modules/donations/testing";
import { createPgWorld, pgTestUrl } from "@/test/pg";
import { TestSettings } from "@/test/settings";

import { bootstrapDatabase, FOA_ROLES, type FoaRole } from "./bootstrap";
import { verifyDatabase } from "./verify";

const run = promisify(execFile);
const suffix = randomBytes(4).toString("hex");
const database = `foa_bootstrap_${suffix}`;
const owner = `foa_test_owner_${suffix}`;
const secret = () => randomBytes(24).toString("base64url");
const passwords = Object.fromEntries(
  FOA_ROLES.map((role) => [role, secret()])
) as Record<FoaRole, string>;
const ownerPassword = secret();

/** The test server's URL with another login and database. */
function login(user: string, password: string, db = database) {
  const url = new URL(pgTestUrl());
  url.username = user;
  url.password = password;
  url.pathname = `/${db}`;
  return url.href;
}

const urls = {
  owner: () =>
    login(owner, ownerPassword, new URL(pgTestUrl()).pathname.slice(1)),
  migrator: () => login("foa_migrator", passwords.foa_migrator),
  app: () => login("foa_app", passwords.foa_app),
  worker: () => login("foa_worker", passwords.foa_worker),
};

const clients: postgres.Sql[] = [];
function connect(url: string) {
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  clients.push(sql);
  return sql;
}

let superuser: postgres.Sql | undefined;
let setupStarted = false;

beforeAll(async () => {
  superuser = postgres(pgTestUrl(), { max: 1, onnotice: () => {} });
  const taken = await superuser<{ rolname: string }[]>`
    select rolname from pg_roles where rolname in ${superuser(FOA_ROLES)}
  `;
  if (taken.length > 0) {
    throw new Error(
      `Roles ${taken.map((r) => r.rolname).join(", ")} already exist on the ` +
        "test server: another run is using them, or one left them behind."
    );
  }
  setupStarted = true;
  // Like Neon's neondb_owner: creates roles and databases, no superuser.
  await superuser.unsafe(
    `CREATE ROLE ${owner} LOGIN CREATEROLE CREATEDB PASSWORD '${ownerPassword}'`
  );
  await bootstrapDatabase(urls.owner(), { database, passwords });
  await run("pnpm", ["db:migrate"], {
    env: { ...process.env, DIRECT_URL: urls.migrator(), APP_ENV: "production" },
  });
  await run("pnpm", ["db:seed"], {
    env: { ...process.env, DIRECT_URL: urls.migrator(), APP_ENV: "production" },
  });
}, 120_000);

afterAll(async () => {
  await Promise.all(clients.map((sql) => sql.end()));
  if (!superuser) return;
  try {
    // Never delete pre-existing roles when the collision guard above fails.
    if (setupStarted) {
      await superuser.unsafe(
        `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`
      );
      for (const role of [...FOA_ROLES].reverse()) {
        await superuser.unsafe(`DROP ROLE IF EXISTS ${role}`);
      }
      await superuser.unsafe(`DROP ROLE IF EXISTS ${owner}`);
    }
  } finally {
    await superuser.end();
  }
});

describe("a fresh database from pnpm db:bootstrap", () => {
  it("is ICU en-US, owned by foa_migrator, with every migration applied", async () => {
    const sql = connect(urls.migrator());
    const [db] = await sql`
      select pg_get_userbyid(datdba) as owner, datlocprovider as provider,
             datlocale as locale
      from pg_database where datname = current_database()
    `;
    expect(db).toEqual({
      owner: "foa_migrator",
      provider: "i",
      locale: "en-US",
    });
    const journal = JSON.parse(
      await readFile("drizzle/meta/_journal.json", "utf8")
    ) as { entries: unknown[] };
    const [applied] = await sql`
      select count(*)::int as n from drizzle.__drizzle_migrations
    `;
    expect(applied!.n).toBe(journal.entries.length);
    const [accounts] = await sql`select count(*)::int as n from "user"`;
    expect(accounts!.n).toBe(0);
  });

  it("sorts names as people expect, and keeps the explicit C collation", async () => {
    const sql = connect(urls.app());
    const sorted = await sql<{ name: string }[]>`
      select name from (values ('Zoe'), ('émile'), ('anil'), ('Asha'), ('esha'), ('Ben'))
        as t(name) order by name
    `;
    expect(sorted.map((row) => row.name)).toEqual([
      "anil",
      "Asha",
      "Ben",
      "émile",
      "esha",
      "Zoe",
    ]);
    const [c] = await sql`select '2026-10' < '2026-9' collate "C" as before`;
    expect(c!.before).toBe(true);
  });

  it("gives each login its own time limits", async () => {
    const limits = async (url: string) => {
      const [row] = await connect(url)`
        select current_setting('statement_timeout') as statement,
               current_setting('lock_timeout') as lock,
               current_setting('idle_in_transaction_session_timeout') as idle,
               current_setting('transaction_timeout') as transaction,
               current_setting('TimeZone') as zone
      `;
      return row;
    };
    expect(await limits(urls.app())).toEqual({
      statement: "15s",
      lock: "0",
      idle: "1min",
      transaction: "1min",
      zone: "UTC",
    });
    expect(await limits(urls.worker())).toEqual({
      statement: "1min",
      lock: "10s",
      idle: "1min",
      transaction: "3min",
      zone: "UTC",
    });
    expect(await limits(urls.migrator())).toMatchObject({
      statement: "0",
      lock: "30s",
    });
  });

  it("lets the website take and capture a donation", async () => {
    const world = createPgWorld({ url: urls.app() });
    try {
      await new TestSettings({ db: world.db, clock: world.clock }).set(
        "donations.enabled",
        true
      );
      const visitor = world.as({
        kind: "visitor",
        meta: { ip: "203.0.113.10", userAgent: "bootstrap test" },
      });
      const started = await visitor.startDonation(
        donationForm({ email: world.uniqueEmail() })
      );
      if (!started.ok) throw new Error(started.error);
      const paying = await visitor.payForDonation({
        donationId: started.donationId,
        checkoutToken: started.checkoutToken,
      });
      if (!paying.ok || paying.kind !== "checkout") {
        throw new Error(JSON.stringify(paying));
      }
      const { orderId } = paying.checkout;
      world.gateway.capture(orderId);
      await visitor.receiveGatewayWebhook(
        world.gateway.webhook({ type: "payment.captured", orderId })
      );
      await world.drain();
      const [captured] = await world.db
        .select({ status: donation.status })
        .from(donation)
        .where(eq(donation.id, started.donationId));
      expect(captured?.status).toBe("captured");
      expect(
        await world.db
          .select()
          .from(receipt)
          .where(eq(receipt.donationId, started.donationId))
      ).toHaveLength(1);
    } finally {
      await world.close();
    }
  });

  it("keeps the website from changing structure or deleting protected rows", async () => {
    const sql = connect(urls.app());
    const refused = (query: string) =>
      expect(sql.unsafe(query), query).rejects.toThrow(
        /permission denied|must be owner|append-only|immutable/
      );
    await refused("create table intruder (id int)");
    await refused("create temporary table intruder (id int)");
    await refused("alter table donation add column intruder int");
    await refused("drop table donation");
    await refused("create index intruder on donation (id)");
    await refused("delete from contact_message where false");
    await refused("delete from safeguarding_report where false");
    await refused("update contact_note set body = body where false");
    await refused("truncate contact_message");
    await refused("update audit_log set action = action where false");
    await refused("delete from consent_document where false");
    await refused("select count(*) from drizzle.__drizzle_migrations");
  });

  it("lets the Worker make only the retention deletions it was granted", async () => {
    const sql = connect(urls.worker());
    await expect(
      sql`delete from contact_message where false`
    ).resolves.toBeDefined();
    await expect(
      sql`delete from safeguarding_report where false`
    ).resolves.toBeDefined();
    const refused = (query: string) =>
      expect(sql.unsafe(query), query).rejects.toThrow(
        /permission denied|must be owner|append-only/
      );
    await refused("delete from contact_note where false");
    await refused("delete from safeguarding_incident_log where false");
    await refused("create table intruder (id int)");
    await refused("alter table contact_message add column intruder int");
    await refused("update audit_log set action = action where false");
  });

  it("changes no narrowed grant when run again after migrations", async () => {
    await bootstrapDatabase(urls.owner(), { database, passwords: {} });
    const sql = connect(urls.app());
    await expect(sql`delete from contact_message where false`).rejects.toThrow(
      /permission denied/
    );
    await expect(
      sql`update audit_log set action = action where false`
    ).rejects.toThrow(/permission denied|append-only/);
  });

  it("passes pnpm db:verify on all three logins", async () => {
    const report = await verifyDatabase({
      app: urls.app(),
      worker: urls.worker(),
      migrator: urls.migrator(),
    });
    expect(report.filter((check) => !check.ok)).toEqual([]);
    expect(report.length).toBeGreaterThan(10);
  });
});
