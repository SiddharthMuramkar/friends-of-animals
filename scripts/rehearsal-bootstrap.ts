import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { DATABASE_LOGINS, directTls } from "../src/server/db/database-url";
import * as schema from "../src/server/db/schema";
import { systemClock } from "../src/server/ports/clock";
import {
  migrationLedgerMatches,
  type AppliedMigration,
} from "./migration-ledger";
import {
  RehearsalBootstrapError,
  rehearsalConnection,
  rehearsalScope,
  verifiedDirectHost,
} from "./rehearsal-bootstrap-config";
import { bootstrapRehearsalStaff } from "./rehearsal-bootstrap-fixture";

function rehearsalClient(url: string) {
  return postgres(url, {
    ...directTls(url),
    port: 5432,
    ssl: { rejectUnauthorized: true },
    debug: false,
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => {},
  });
}

async function verifyLedger(url: string, database: string) {
  const client = rehearsalClient(url);
  try {
    const applied = await client.begin("read only", async (tx) => {
      await tx`set local statement_timeout = '10s'`;
      const [role] = await tx<{ permitted: boolean }[]>`
        select (
          current_user = ${DATABASE_LOGINS.migrator}
          and session_user = ${DATABASE_LOGINS.migrator}
          and current_database() = ${database}
        ) as permitted
      `;
      if (role?.permitted !== true)
        throw new RehearsalBootstrapError(
          "Rehearsal migration verification requires the direct migrator login."
        );
      return tx<AppliedMigration[]>`
        select hash, created_at::text as "createdAt"
        from drizzle.__drizzle_migrations
        order by id
      `;
    });
    if (!migrationLedgerMatches(applied))
      throw new RehearsalBootstrapError(
        "The rehearsal migration ledger does not match this checkout."
      );
  } finally {
    await client.end({ timeout: 5 });
  }
}

try {
  const { values } = parseArgs({
    options: { "scope-file": { type: "string" }, apply: { type: "boolean" } },
  });
  if (!values["scope-file"])
    throw new RehearsalBootstrapError(
      "Supply the private rehearsal scope with --scope-file."
    );
  const input: unknown = JSON.parse(
    await readFile(values["scope-file"], "utf8")
  );
  const scope = rehearsalScope(input, process.env);
  const directHost = await verifiedDirectHost(
    scope,
    process.env.REHEARSAL_NEON_API_KEY
  );
  const migrator = rehearsalConnection(
    process.env.REHEARSAL_MIGRATOR_DATABASE_URL,
    directHost,
    scope.database,
    "migrator"
  );
  const app = rehearsalConnection(
    process.env.REHEARSAL_APP_DATABASE_URL,
    directHost,
    scope.database,
    "app"
  );
  await verifyLedger(migrator, scope.database);
  const client = rehearsalClient(app);
  try {
    const outcome = await bootstrapRehearsalStaff(
      { db: drizzle({ client, schema }), clock: systemClock },
      {
        database: scope.database,
        staffEmail: scope.staffEmail,
        apply: values.apply === true,
      }
    );
    console.log(`Synthetic rehearsal bootstrap ${outcome}.`);
  } finally {
    await client.end({ timeout: 5 });
  }
} catch (error) {
  // Native errors can carry a scope file path, endpoint, address or SQL values.
  console.error(
    error instanceof RehearsalBootstrapError
      ? error.message
      : "Synthetic rehearsal bootstrap failed."
  );
  process.exitCode = 1;
}
