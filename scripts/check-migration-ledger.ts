import postgres from "postgres";

import { migrationEnvSchema, parseEnv } from "../src/env.schema";
import { directTls } from "../src/server/db/database-url";
import { errorSummaryForLogs } from "../src/server/errors";
import { loadEnvFiles } from "./load-env";
import {
  migrationLedgerMatches,
  type AppliedMigration,
} from "./migration-ledger";

async function readMigrationLedger(url: string): Promise<AppliedMigration[]> {
  const client = postgres(url, {
    ...directTls(url),
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => {},
  });
  try {
    return await client.begin(
      "read only",
      (transaction) => transaction<AppliedMigration[]>`
      select hash, created_at::text as "createdAt"
      from drizzle.__drizzle_migrations
      order by id
    `
    );
  } finally {
    await client.end({ timeout: 5 });
  }
}

try {
  loadEnvFiles();
  const { DIRECT_URL } = parseEnv(migrationEnvSchema, process.env);
  if (migrationLedgerMatches(await readMigrationLedger(DIRECT_URL))) {
    console.log("Migration ledger matches this checkout.");
  } else {
    console.error("Migration ledger does not match this checkout.");
    process.exitCode = 1;
  }
} catch (error) {
  console.error(
    `Migration ledger check failed: ${errorSummaryForLogs(error)}.`
  );
  process.exitCode = 1;
}
