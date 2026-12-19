// Guarded, dry-run-by-default smoke-test cleanup CLI:
// `pnpm owner:cleanup-smoke-test --competition-slug <slug> --institution-slug <slug-or-code-or-id> [--allowlist-email <email> ...] [--apply --confirm-delete <competition-slug>] [--target <host>/<database>]`
//
// Connects through DIRECT_URL only (as `foa_migrator`, which owns the tables
// needed to temporarily disable & re-enable the rubric immutability triggers
// inside the single cleanup transaction). Remote databases require `--target`
// matching `<host>/<database>` plus explicit FIELD_ENCRYPTION_KEYS and
// FIELD_HMAC_KEY in the environment.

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
  cleanupSmokeTest,
  formatCleanupSmokeTestReport,
} from "../src/server/ops/cleanup-smoke-test";
import { notLocal } from "../src/server/seed/target";
import {
  cleanupTarget,
  parseCleanupSmokeTestArgs,
} from "./cleanup-smoke-test-args";
import { loadEnvFiles } from "./load-env";

const args = parseCleanupSmokeTestArgs(process.argv.slice(2));
if (!args.ok) {
  console.error(args.error);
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

const target = cleanupTarget(url, args.target);
if (!target.ok) {
  console.error(target.error);
  process.exit(2);
}
console.log(`Target: ${target.host}/${target.database}`);

let crypto: ReturnType<typeof fieldCryptoFor>;
try {
  const fieldEnv = parseEnv(fieldKeyEnvSchema, process.env);
  const isRemote = notLocal(url, "a smoke-test cleanup") !== undefined;
  if (
    isRemote &&
    (!fieldEnv.FIELD_ENCRYPTION_KEYS || !fieldEnv.FIELD_HMAC_KEY)
  ) {
    console.error(
      "Refused: non-local smoke-test cleanup requires FIELD_ENCRYPTION_KEYS and FIELD_HMAC_KEY in the environment (development keys are not allowed)."
    );
    process.exit(2);
  }
  crypto = fieldCryptoFor(fieldEnv);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}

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
  const result = await cleanupSmokeTest(
    { db, cipher: crypto.cipher, blindIndex: crypto.blindIndex },
    {
      competitionSlug: args.competitionSlug,
      institutionSlug: args.institutionSlug,
      allowlistEmails: args.allowlistEmails,
      apply: args.apply,
      confirmDelete: args.confirmDelete,
    }
  );
  const report = formatCleanupSmokeTestReport(result);
  if (result.ok) {
    process.stdout.write(report);
    process.exitCode = 0;
  } else {
    process.stderr.write(report);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Smoke-test cleanup failed: ${errorSummaryForLogs(error)}`);
  process.exitCode = 1;
} finally {
  await client.end({ timeout: 5 });
}
