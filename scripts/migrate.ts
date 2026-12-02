// Applies the SQL migrations in ./drizzle: by hand and locally
// (`pnpm db:migrate`), in the Docker Compose `migrate` service, in CI, and in
// the production deploy workflow's own migration step, which alone gets the
// production DIRECT_URL from the protected GitHub environment. It never runs
// in `vercel build`, and no Vercel runtime has a migration credential.
//
// Migrations connect through DIRECT_URL only: a direct connection (Neon's
// direct endpoint as foa_migrator in production). DATABASE_URL may point at
// the transaction-mode pooler, so it is never a fallback; the env schema
// refuses a pooled DIRECT_URL, so the advisory lock below holds for the whole
// run. The database DIRECT_URL names is migrated in place; nothing is
// created.

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import {
  migrationEnvSchema,
  parseEnv,
  type MigrationEnv,
} from "../src/env.schema";
import { directTls, MIGRATION_LOCK_KEY } from "../src/server/db/database-url";
import { loadEnvFiles } from "./load-env";

/** The connection options both clients share. */
function clientOptions(url: string) {
  return {
    ...directTls(url),
    max: 1,
    prepare: false,
    // Never retire the one connection mid-run: the lock lives on it.
    max_lifetime: null,
    connect_timeout: 10,
    // Silence "already exists, skipping" notices on every re-run.
    onnotice: () => {},
  };
}

loadEnvFiles();

let config: MigrationEnv;
try {
  config = parseEnv(migrationEnvSchema, process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const url = config.DIRECT_URL;

const client = postgres(url, clientOptions(url));

try {
  await withMigrationLock(client, async () => {
    console.log(`Running migrations on ${new URL(url).pathname.slice(1)}...`);
    await migrate(drizzle({ client }), { migrationsFolder: "drizzle" });
    console.log("Migrations complete.");
  });
  await client.end();
} catch (error) {
  console.error("Migration failed:", error);
  await client.end({ timeout: 5 });
  process.exit(1);
}

/**
 * Runs `work` while holding the migration lock on the client's one
 * connection. A second migrator waits here until the first is done, then
 * finds nothing left to apply.
 */
async function withMigrationLock(sql: postgres.Sql, work: () => Promise<void>) {
  const [row] = await sql<[{ locked: boolean }]>`
    select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) as locked
  `;
  if (!row?.locked) {
    console.log(
      "Waiting for the migration lock: another migration is running on " +
        "this database..."
    );
    const started = performance.now();
    await sql`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`;
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`Got the migration lock after ${seconds} s.`);
  }
  try {
    await work();
  } finally {
    // Closing the session would release it too: Postgres drops a session's
    // advisory locks when it ends.
    try {
      const [unlock] = await sql<[{ unlocked: boolean }]>`
        select pg_advisory_unlock(${MIGRATION_LOCK_KEY}) as unlocked
      `;
      if (!unlock?.unlocked) {
        console.warn(
          "The migration lock was already gone: the connection dropped and " +
            "reconnected while migrating."
        );
      }
    } catch (error) {
      console.warn("Could not release the migration lock:", error);
    }
  }
}
