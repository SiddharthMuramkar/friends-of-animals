import postgres from "postgres";

import { migrationEnvSchema, parseEnv } from "../src/env.schema";
import { DATABASE_LOGINS, directTls } from "../src/server/db/database-url";
import { errorSummaryForLogs } from "../src/server/errors";
import { loadEnvFiles } from "./load-env";
import {
  migrationLedgerMatches,
  type AppliedMigration,
} from "./migration-ledger";
import {
  productionConnection,
  ProductionOperationsConfigError,
} from "./production-operations-config";

async function readMigrationLedger(
  url: string,
  database?: string
): Promise<AppliedMigration[]> {
  const client = postgres(url, {
    ...directTls(url),
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => {},
  });
  try {
    return await client.begin("read only", async (transaction) => {
      if (database !== undefined) {
        const [role] = await transaction<{ permitted: boolean }[]>`
          select (
            current_user = ${DATABASE_LOGINS.migrator}
            and session_user = ${DATABASE_LOGINS.migrator}
            and current_database() = ${database}
          ) as permitted
        `;
        if (role?.permitted !== true)
          throw new ProductionOperationsConfigError(
            "The migration check requires the confirmed direct migrator connection."
          );
      }
      return transaction<AppliedMigration[]>`
        select hash, created_at::text as "createdAt"
        from drizzle.__drizzle_migrations
        order by id
      `;
    });
  } finally {
    await client.end({ timeout: 5 });
  }
}

try {
  loadEnvFiles();
  const { DIRECT_URL } = parseEnv(migrationEnvSchema, process.env);
  // The protected workflow requires a single concrete target shared by this
  // read-only migrator step and the later restricted app step.
  const confirmed = process.env.FOA_PRODUCTION_TARGET;
  const database =
    confirmed === undefined
      ? undefined
      : productionConnection(DIRECT_URL, confirmed, "migrator").database;
  if (migrationLedgerMatches(await readMigrationLedger(DIRECT_URL, database))) {
    console.log("Migration ledger matches this checkout.");
  } else {
    console.error("Migration ledger does not match this checkout.");
    process.exitCode = 1;
  }
} catch (error) {
  console.error(
    error instanceof ProductionOperationsConfigError
      ? error.message
      : `Migration ledger check failed: ${errorSummaryForLogs(error)}.`
  );
  process.exitCode = 1;
}
