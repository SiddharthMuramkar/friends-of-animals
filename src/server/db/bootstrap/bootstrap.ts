// Sets up a fresh FOA database and its three logins, before the first
// migration (#306, #316). Production runs it once against its Neon project
// (`pnpm db:bootstrap`, scripts/db-bootstrap.ts); `bootstrap.pg.test.ts`
// runs it against the test server.
//
// It connects as the Neon project's owner role (neondb_owner), which may
// create roles and databases but is not a superuser. It:
//   1. creates foa_migrator, foa_app and foa_worker with their limits
//      (roles.sql). Neon requires plaintext to initialize a role's password;
//      generate an unused initial password, then rotate it via Neon Console
//      before use. On local Postgres, send only a SCRAM verifier;
//   2. creates the database, owned by foa_migrator, with ICU `en-US`
//      collation (fixed at creation: it can't be changed later);
//   3. as foa_migrator, inside the database, takes rights away from PUBLIC
//      and sets the default privileges every migration's tables inherit
//      (database.sql).
// Migrations then run as foa_migrator (`pnpm db:migrate`). A rerun is safe:
// it re-grants nothing a migration narrowed. It never adds sample data.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import postgres from "postgres";

import {
  DATABASE_LOGINS,
  directTls,
  isNeonHost,
  isNeonPooledHost,
  verifiesFullTls,
} from "../database-url";

export const FOA_ROLES = [
  DATABASE_LOGINS.migrator,
  DATABASE_LOGINS.app,
  DATABASE_LOGINS.worker,
] as const;
export type FoaRole = (typeof FOA_ROLES)[number];

/** The database's collation: ICU, US English (#307). */
export const DATABASE_LOCALE = "en-US";

const sqlFile = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");

export type BootstrapOptions = {
  /** The database to create or check, `foa` in production. */
  database: string;
  /**
   * Local PostgreSQL only: a role this run creates must have a password;
   * for an existing role, one given here replaces it. For Neon, rotate
   * initial unused passwords via the Console after SQL bootstrap.
   */
  passwords: Partial<Record<FoaRole, string>>;
  /** Progress lines. Never given a password or a URL. */
  log?: (line: string) => void;
};

export type BootstrapResult = {
  createdRoles: FoaRole[];
  passwordsSet: FoaRole[];
  createdDatabase: boolean;
};

/** Connection options for the one-off admin sessions here. */
function clientOptions(url: string) {
  return {
    ...directTls(url),
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => {},
  };
}

export async function bootstrapDatabase(
  ownerUrl: string,
  { database, passwords, log = () => {} }: BootstrapOptions
): Promise<BootstrapResult> {
  if (!/^[a-z_][a-z0-9_]*$/.test(database)) {
    throw new Error(
      `Database name ${database} must be lowercase letters, digits and _.`
    );
  }
  const neon = isNeonHost(ownerUrl);
  if (isNeonPooledHost(ownerUrl)) {
    throw new Error("Bootstrap needs the owner's direct endpoint.");
  }
  if (neon && !verifiesFullTls(ownerUrl)) {
    throw new Error("The Neon owner URL must use sslmode=verify-full.");
  }
  if (neon && Object.values(passwords).some(Boolean)) {
    throw new Error(
      "Do not supply FOA_*_PASSWORD on Neon: reset the three SQL-created roles' passwords in the Console after bootstrap."
    );
  }
  for (const [role, password] of Object.entries(passwords)) {
    if (password !== undefined) checkPassword(role, password);
  }
  const owner = postgres(ownerUrl, clientOptions(ownerUrl));
  try {
    const existingRoles = await owner<
      { rolname: string; privileged: boolean }[]
    >`
      select r.rolname,
        (r.rolsuper or r.rolcreaterole or r.rolcreatedb
         or r.rolreplication or r.rolbypassrls or exists (
           select from pg_auth_members m join pg_roles g on g.oid = m.roleid
           where m.member = r.oid and not (
             r.rolname = 'foa_worker' and g.rolname = 'foa_app'
           )
         )) as privileged
      from pg_roles r where r.rolname in ${owner(FOA_ROLES)}
    `;
    const privileged = existingRoles.filter((r) => r.privileged);
    if (privileged.length) {
      throw new Error(
        `Refusing to reuse privileged roles: ${privileged.map((r) => r.rolname).join(", ")}. Use a fresh project.`
      );
    }
    const existing = new Set(existingRoles.map((row) => row.rolname));
    const createdRoles = FOA_ROLES.filter((role) => !existing.has(role));
    const unset = createdRoles.filter((role) => !passwords[role]);
    if (!neon && unset.length > 0) {
      throw new Error(
        `${unset.join(", ")} would be created and needs a password. Nothing was changed.`
      );
    }

    if (neon) {
      // A role created in SQL without a password cannot be reset via Neon's
      // API. Neon rejects SCRAM verifiers and requires plaintext here. Use
      // a random, unused initialization credential, never the final login
      // secret. Do not report SQL errors for this statement: even error
      // details could contain the initialization credential.
      for (const role of createdRoles) {
        try {
          await owner.unsafe(
            `CREATE ROLE ${role} PASSWORD '${randomBytes(32).toString("base64url")}'`
          );
        } catch {
          throw new Error(
            `Could not initialize ${role}; use a fresh project or check the role in Neon.`
          );
        }
      }
    }
    await owner.unsafe(sqlFile("./roles.sql"));
    log(
      createdRoles.length > 0
        ? `Created roles ${createdRoles.join(", ")}; limits set on all three.`
        : "Roles exist; limits set on all three."
    );

    const passwordsSet: FoaRole[] = [];
    for (const role of FOA_ROLES) {
      const password = passwords[role];
      if (!password) continue;
      // Only a SCRAM verifier reaches the server: the password itself never
      // appears in a statement, a log or pg_stat_statements.
      await owner.unsafe(
        `ALTER ROLE ${role} PASSWORD '${scramVerifier(password)}'`
      );
      passwordsSet.push(role);
    }
    if (passwordsSet.length > 0)
      log(`Set passwords: ${passwordsSet.join(", ")}.`);
    if (neon && createdRoles.length > 0) {
      log(
        `Before connecting, reset passwords for ${createdRoles.join(", ")} in Neon Console; keep them in the password manager.`
      );
    }

    const createdDatabase = await ensureDatabase(owner, database);
    log(
      createdDatabase
        ? `Created database ${database} (ICU ${DATABASE_LOCALE}, owner foa_migrator).`
        : `Database ${database} exists with the expected owner and collation.`
    );
    await owner.end();

    const inside = new URL(ownerUrl);
    inside.pathname = `/${database}`;
    const migrator = postgres(inside.href, clientOptions(inside.href));
    try {
      await migrator.begin(async (sql) => {
        await sql.unsafe("SET LOCAL ROLE foa_migrator");
        await sql.unsafe(sqlFile("./database.sql"));
      });
    } finally {
      await migrator.end();
    }
    log(`Set rights and default privileges in ${database}.`);
    return { createdRoles, passwordsSet, createdDatabase };
  } finally {
    await owner.end({ timeout: 5 });
  }
}

/** Creates the database, or checks the one there. True when created. */
async function ensureDatabase(
  owner: postgres.Sql,
  database: string
): Promise<boolean> {
  const [found] = await owner<
    { owner: string; provider: string; locale: string | null }[]
  >`
    select pg_get_userbyid(datdba) as owner, datlocprovider as provider,
           datlocale as locale
    from pg_database where datname = ${database}
  `;
  if (!found) {
    await owner.unsafe(
      `CREATE DATABASE ${database} OWNER foa_migrator TEMPLATE template0 ` +
        `ENCODING 'UTF8' LOCALE_PROVIDER icu ICU_LOCALE '${DATABASE_LOCALE}'`
    );
    return true;
  }
  const problems = [
    found.owner !== "foa_migrator" &&
      `is owned by ${found.owner}, not foa_migrator`,
    (found.provider !== "i" || found.locale !== DATABASE_LOCALE) &&
      `has collation ${found.provider}/${found.locale ?? "none"}, not ICU ${DATABASE_LOCALE} (fixed at creation: drop and recreate it while it is empty)`,
  ].filter(Boolean);
  if (problems.length > 0) {
    throw new Error(`Database ${database} ${problems.join(" and ")}.`);
  }
  return false;
}

/** Long random passwords only: they go into SCRAM unnormalised. */
function checkPassword(role: string, password: string) {
  if (!/^[\x21-\x7e]{24,}$/.test(password)) {
    throw new Error(
      `The password for ${role} must be at least 24 printable ASCII ` +
        "characters without spaces, e.g. from `openssl rand -base64 32`."
    );
  }
}

/**
 * The SCRAM-SHA-256 verifier Postgres stores for `password`
 * (`SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>`, RFC 7677).
 * ASCII passwords need no SASLprep.
 */
export function scramVerifier(
  password: string,
  salt: Buffer = randomBytes(16),
  iterations = 4096
): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return (
    `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}` +
    `$${storedKey.toString("base64")}:${serverKey.toString("base64")}`
  );
}
