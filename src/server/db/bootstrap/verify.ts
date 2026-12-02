// Read-only checks of a bootstrapped, migrated FOA database through the
// three logins the deployment uses (`pnpm db:verify`,
// scripts/db-verify.ts). Safe on production: it changes no row, setting or
// grant. Privileges are read with has_*_privilege, never tried. The
// migration lock is only tested with pg_try_advisory_lock and released at
// once. Results name roles and checks only, never a URL or password.

import { readFileSync } from "node:fs";

import postgres from "postgres";

import {
  directTls,
  isNeonHost,
  isNeonPooledHost,
  MIGRATION_LOCK_KEY,
} from "../database-url";
import { DATABASE_LOCALE } from "./bootstrap";

export type VerifyUrls = {
  /** DATABASE_URL: the website, foa_app, pooled on Neon. */
  app: string;
  /** WORKER_DATABASE_URL: the Worker, foa_worker, pooled on Neon. */
  worker: string;
  /** DIRECT_URL: migrations, foa_migrator, the direct endpoint. */
  migrator: string;
};

export type Check = { name: string; ok: boolean; detail: string };

const journalLength = () =>
  (
    JSON.parse(
      readFileSync(
        new URL("../../../../drizzle/meta/_journal.json", import.meta.url),
        "utf8"
      )
    ) as { entries: unknown[] }
  ).entries.length;

const EXPECTED_LIMITS = {
  app: { statement: "15s", lock: "0", idle: "1min", transaction: "1min" },
  worker: { statement: "1min", lock: "10s", idle: "1min", transaction: "3min" },
  migrator: { statement: "0", lock: "30s" },
} as const;

const ROLE = { app: "foa_app", worker: "foa_worker", migrator: "foa_migrator" };

/**
 * Table privileges each login must have (true) or lack (false). DELETE on
 * the two retention tables belongs to the Worker alone (0072); audit and
 * consent tables are append-only for both.
 */
const TABLE_PRIVILEGES: [string, string, { app: boolean; worker: boolean }][] =
  [
    ["donation", "INSERT", { app: true, worker: true }],
    ["donation", "UPDATE", { app: true, worker: true }],
    ["outbox", "INSERT", { app: true, worker: true }],
    ["contact_message", "DELETE", { app: false, worker: true }],
    ["safeguarding_report", "DELETE", { app: false, worker: true }],
    ["contact_message", "TRUNCATE", { app: false, worker: false }],
    ["contact_note", "DELETE", { app: false, worker: false }],
    ["contact_note", "UPDATE", { app: false, worker: false }],
    ["safeguarding_incident_log", "DELETE", { app: false, worker: false }],
    ["audit_log", "UPDATE", { app: false, worker: false }],
    ["audit_log", "DELETE", { app: false, worker: false }],
    ["erasure_record", "INSERT", { app: true, worker: true }],
  ];

const SORT_SAMPLE = ["Zoe", "émile", "anil", "Asha", "esha", "Ben"];
const SORTED = ["anil", "Asha", "Ben", "émile", "esha", "Zoe"];

export async function verifyDatabase(urls: VerifyUrls): Promise<Check[]> {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail: string) =>
    checks.push({ name, ok, detail });

  const migratorUrl = new URL(urls.migrator);
  const usesNeon = Object.values(urls).some(isNeonHost);
  for (const login of ["app", "worker", "migrator"] as const) {
    const url = new URL(urls[login]);
    if (!usesNeon) continue;
    check(
      `${login} database endpoint matches`,
      isNeonHost(url.href) &&
        url.hostname.replace(/-pooler(?=\.)/, "") === migratorUrl.hostname &&
        url.port === migratorUrl.port &&
        url.pathname === migratorUrl.pathname,
      "same project endpoint and database required"
    );
    const pooled = isNeonPooledHost(url.href);
    check(
      `${login} endpoint`,
      pooled === (login !== "migrator"),
      pooled ? "pooled (-pooler)" : "direct"
    );
    const sslmode = url.searchParams.get("sslmode");
    check(
      `${login} TLS`,
      sslmode === "verify-full",
      `sslmode=${sslmode ?? "unset"}`
    );
  }

  const clients = {
    app: connect(urls.app),
    worker: connect(urls.worker),
    migrator: connect(urls.migrator),
  };
  try {
    for (const login of ["app", "worker", "migrator"] as const) {
      const sql = clients[login];
      const [me] = await sql<
        {
          user: string;
          db: string;
          plain: boolean;
          unexpected_membership: boolean;
          statement: string;
          lock: string;
          idle: string;
          transaction: string;
          zone: string;
        }[]
      >`
        select current_user as user, current_database() as db,
          not (r.rolsuper or r.rolcreaterole or r.rolcreatedb
               or r.rolreplication or r.rolbypassrls) as plain,
          exists (
            select from pg_auth_members m join pg_roles g on g.oid = m.roleid
            where m.member = r.oid and not (
              r.rolname = 'foa_worker' and g.rolname = 'foa_app'
            )
          ) as unexpected_membership,
          current_setting('statement_timeout') as statement,
          current_setting('lock_timeout') as lock,
          current_setting('idle_in_transaction_session_timeout') as idle,
          current_setting('transaction_timeout') as transaction,
          current_setting('TimeZone') as zone
        from pg_roles r where r.rolname = current_user
      `;
      if (!me) throw new Error(`No pg_roles row for the ${login} login`);
      check(`${login} role`, me.user === ROLE[login], me.user);
      check(
        `${login} is a plain role`,
        me.plain && !me.unexpected_membership,
        me.unexpected_membership
          ? "unexpected role membership"
          : me.plain
            ? "plain"
            : "has admin attributes"
      );
      const want: Record<string, string> = EXPECTED_LIMITS[login];
      const got: Record<string, string> = {
        statement: me.statement,
        lock: me.lock,
        idle: me.idle,
        transaction: me.transaction,
      };
      const wrong = Object.keys(want).filter((key) => got[key] !== want[key]);
      check(
        `${login} time limits`,
        wrong.length === 0,
        Object.keys(want)
          .map((key) => `${key}=${got[key]}`)
          .join(" ")
      );
      check(`${login} time zone`, me.zone === "UTC", me.zone);
    }

    for (const login of ["app", "worker"] as const) {
      const sql = clients[login];
      const [rights] = await sql<
        {
          schema_create: boolean;
          database_create: boolean;
          temp: boolean;
        }[]
      >`
        select has_schema_privilege('public', 'CREATE') as schema_create,
               has_database_privilege(current_database(), 'CREATE') as database_create,
               has_database_privilege(current_database(), 'TEMP') as temp
      `;
      check(
        `${login} cannot change structure`,
        !rights!.schema_create && !rights!.database_create && !rights!.temp,
        `CREATE on public: ${rights!.schema_create}, CREATE on database: ${rights!.database_create}, TEMP: ${rights!.temp}`
      );
      const wrong: string[] = [];
      for (const [table, privilege, expected] of TABLE_PRIVILEGES) {
        const [row] = await sql<{ has: boolean }[]>`
          select has_table_privilege(${`public.${table}`}, ${privilege}) as has
        `;
        if (row!.has !== expected[login]) {
          wrong.push(`${privilege} ${table}: ${row!.has}`);
        }
      }
      check(
        `${login} table privileges`,
        wrong.length === 0,
        wrong.length === 0
          ? `${TABLE_PRIVILEGES.length} as expected`
          : wrong.join(", ")
      );
    }

    const sql = clients.migrator;
    const [db] = await sql<
      {
        owner: string;
        provider: string;
        locale: string | null;
        trgm: boolean;
      }[]
    >`
      select pg_get_userbyid(datdba) as owner, datlocprovider as provider,
             datlocale as locale,
             exists (select from pg_extension where extname = 'pg_trgm') as trgm
      from pg_database where datname = current_database()
    `;
    check("database owner", db!.owner === "foa_migrator", db!.owner);
    check(
      "database collation",
      db!.provider === "i" && db!.locale === DATABASE_LOCALE,
      `${db!.provider === "i" ? "ICU" : db!.provider} ${db!.locale ?? ""}`.trim()
    );
    check("pg_trgm extension", db!.trgm, db!.trgm ? "installed" : "missing");
    const sorted = (
      await sql<{ name: string }[]>`
        select name from unnest(${SORT_SAMPLE}::text[]) as name order by name
      `
    ).map((row) => row.name);
    check("sort order", sorted.join() === SORTED.join(), sorted.join(" < "));
    const [c] = await sql<{ ordered: boolean }[]>`
      select '2026-10' < '2026-9' collate "C" as ordered
    `;
    check("explicit C collation", c!.ordered, "byte ordering retained");
    const [guards] = await sql<{ active: number }[]>`
      select count(*)::int as active from pg_trigger
      where (tgrelid = 'audit_log'::regclass and tgname in ('audit_log_no_update_or_delete', 'audit_log_no_truncate')
          or tgrelid = 'consent_document'::regclass and tgname in ('consent_document_no_update_or_delete', 'consent_document_no_truncate'))
        and tgenabled in ('O', 'A')
    `;
    check(
      "immutable audit and consent",
      guards!.active === 4,
      `${guards!.active} of 4 active triggers`
    );

    const [applied] = await sql<{ n: number }[]>`
      select count(*)::int as n from drizzle.__drizzle_migrations
    `;
    const expected = journalLength();
    check(
      "migrations applied",
      applied!.n === expected,
      `${applied!.n} applied, ${expected} in the journal`
    );

    const [lock] = await sql<{ locked: boolean }[]>`
      select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) as locked
    `;
    let released = false;
    if (lock!.locked) {
      const [unlock] = await sql<
        { unlocked: boolean }[]
      >`select pg_advisory_unlock(${MIGRATION_LOCK_KEY}) as unlocked`;
      released = unlock!.unlocked;
    }
    check(
      "migration lock",
      lock!.locked && released,
      lock!.locked
        ? released
          ? "taken and released on the direct connection"
          : "release failed"
        : "held by another session: is a migration running?"
    );
  } finally {
    await Promise.all(
      Object.values(clients).map((sql) => sql.end({ timeout: 5 }))
    );
  }
  return checks;
}

function connect(url: string) {
  return postgres(url, {
    ...directTls(url),
    max: 1,
    max_lifetime: null,
    prepare: false,
    connect_timeout: 10,
    connection: { application_name: "foa-db-verify" },
    onnotice: () => {},
  });
}
