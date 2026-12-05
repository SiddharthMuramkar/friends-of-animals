// Indexes the guardian emails of school enrolments saved before migration
// 0180 (#408), so a guardian with no account can find those children:
// `pnpm registration:backfill-guardian-email-hashes [--dry-run] [--target <host>/<database>]`.
// Run it once on every database that held school enrolments before 0180
// was applied; rerunning it changes nothing. It needs the database's own
// FIELD_ENCRYPTION_KEYS and FIELD_HMAC_KEY, which SQL never has.
//
// It connects through DIRECT_URL, like the migration. A database on
// another machine needs `--target` naming the same one.

import { parseArgs } from "node:util";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import {
  fieldKeyEnvSchema,
  migrationEnvSchema,
  parseEnv,
} from "../src/env.schema";
import { fieldCryptoFor } from "../src/server/crypto/keys";
import { directTls } from "../src/server/db/database-url";
import * as schema from "../src/server/db/schema";
import { errorSummaryForLogs } from "../src/server/errors";
import {
  backfillGuardianEmailHashes,
  countUnindexedSchoolGuardians,
} from "../src/server/modules/registration/guardian-email-hashes";
import { importTarget } from "./import-pincodes-args";
import { loadEnvFiles } from "./load-env";

const USAGE =
  "Usage: pnpm registration:backfill-guardian-email-hashes [--dry-run] [--target <host>/<database>]";

let target: string | undefined;
let dryRun: boolean;
try {
  const args = process.argv.slice(2);
  ({
    values: { target, "dry-run": dryRun },
  } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      target: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
    strict: true,
  }));
} catch (error) {
  console.error(
    `${error instanceof Error ? error.message : String(error)}\n${USAGE}`
  );
  process.exit(2);
}

loadEnvFiles();

let url: string;
try {
  url = parseEnv(migrationEnvSchema, process.env).DIRECT_URL;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const named = importTarget(url, target?.trim() || undefined, {
  name: "a guardian email backfill",
  verb: "backfill",
});
if (!named.ok) {
  console.error(named.error);
  process.exit(2);
}
console.log(`Target: ${named.host}/${named.database}`);

const client = postgres(url, {
  ...directTls(url),
  max: 1,
  prepare: false,
  connect_timeout: 10,
  connection: { lock_timeout: 5_000 },
  onnotice: () => {},
});

try {
  const db = drizzle({ client, schema });
  if (!dryRun) {
    const crypto = fieldCryptoFor(parseEnv(fieldKeyEnvSchema, process.env));
    const { indexed } = await backfillGuardianEmailHashes({ db, ...crypto });
    console.log(`Indexed ${indexed} guardian emails.`);
  }
  const pending = await countUnindexedSchoolGuardians(db);
  console.log(`School profiles awaiting a guardian email index: ${pending}.`);
  if (!dryRun && pending > 0) process.exitCode = 1;
} catch (error) {
  console.error(`Backfill failed: ${errorSummaryForLogs(error)}`);
  process.exitCode = 1;
} finally {
  await client.end({ timeout: 5 });
}
