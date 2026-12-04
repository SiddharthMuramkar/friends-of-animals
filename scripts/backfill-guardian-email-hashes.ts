// Indexes the guardian emails of school enrolments saved before migration
// 0180 (#408), so a guardian with no account can find those children:
// `pnpm registration:backfill-guardian-email-hashes [--target <host>/<database>]`.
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
import { backfillGuardianEmailHashes } from "../src/server/modules/registration/guardian-email-hashes";
import { importTarget } from "./import-pincodes-args";
import { loadEnvFiles } from "./load-env";

const USAGE =
  "Usage: pnpm registration:backfill-guardian-email-hashes [--target <host>/<database>]";

let target: string | undefined;
try {
  const args = process.argv.slice(2);
  ({
    values: { target },
  } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: { target: { type: "string" } },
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
let crypto: ReturnType<typeof fieldCryptoFor>;
try {
  url = parseEnv(migrationEnvSchema, process.env).DIRECT_URL;
  crypto = fieldCryptoFor(parseEnv(fieldKeyEnvSchema, process.env));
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
  onnotice: () => {},
});

try {
  const { indexed } = await backfillGuardianEmailHashes({
    db: drizzle({ client, schema }),
    ...crypto,
  });
  await client.end();
  console.log(`Indexed ${indexed} guardian emails.`);
} catch (error) {
  console.error(`Backfill failed: ${errorSummaryForLogs(error)}`);
  await client.end({ timeout: 5 });
  process.exit(1);
}
