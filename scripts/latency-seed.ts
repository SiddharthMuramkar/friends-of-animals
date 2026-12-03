// Seeds a DISPOSABLE Neon benchmark database for the #324 latency gate
// (`pnpm tsx scripts/latency-seed.ts`; docs/vps-exit/latency.md). Never
// production: the normal seed refuses remote hosts and production, and so
// does this unless all of these hold:
//
//   LATENCY_BENCH_CONSENT=throwaway-only
//   LATENCY_BENCH_HOST     the new disposable project's DIRECT host, which
//                          DIRECT_URL must name exactly (Singapore Neon)
//   the database is empty of accounts, or carries this script's marker
//
// It adds the same synthetic accounts, competition and settings the local
// journeys use, encrypted under the benchmark deployment's own field keys.
// It prints nothing secret.

import { readFoaAuthSecret } from "../src/env.schema";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { fieldCryptoFor } from "../src/server/crypto/keys";
import { directTls } from "../src/server/db/database-url";
import * as schema from "../src/server/db/schema";
import { systemClock } from "../src/server/ports/clock";
import { seedAccess } from "../src/server/seed/access";
import { seedCompetitionTerms } from "../src/server/seed/competition-terms";
import { seedCompetitions } from "../src/server/seed/competitions";
import { seedConsent } from "../src/server/seed/consent";
import { seedIdentity } from "../src/server/seed/identity";
import { seedSettings } from "../src/server/seed/settings";

const MARKER = "foa-latency-bench throwaway (#324)";
const SINGAPORE_DIRECT_HOST =
  /^ep-[a-z0-9-]+\.c-\d+\.ap-southeast-1\.aws\.neon\.tech$/;

function refuse(reason: string): never {
  console.error(`Not seeding: ${reason}`);
  process.exit(2);
}

const url = process.env.DIRECT_URL ?? "";
if (process.env.LATENCY_BENCH_CONSENT !== "throwaway-only")
  refuse("set LATENCY_BENCH_CONSENT=throwaway-only for a disposable project.");
if (!URL.canParse(url)) refuse("DIRECT_URL is not a URL.");
const host = new URL(url).hostname;
if (
  !SINGAPORE_DIRECT_HOST.test(host) ||
  host !== process.env.LATENCY_BENCH_HOST
)
  refuse(
    "DIRECT_URL must name exactly LATENCY_BENCH_HOST, a direct Singapore Neon host."
  );
const secret = readFoaAuthSecret(process.env);
if (!secret) refuse("FOA_AUTH_SECRET (the benchmark deployment's) is not set.");

const client = postgres(url, {
  ...directTls(url),
  max: 1,
  prepare: false,
  onnotice: () => {},
});
try {
  const db = drizzle({ client, schema });
  const [state] = await client<{ marker: string | null; accounts: number }[]>`
    SELECT shobj_description(d.oid, 'pg_database') AS marker,
           (SELECT count(*)::int FROM "user") AS accounts
    FROM pg_database d WHERE d.datname = current_database()`;
  if (state?.marker !== MARKER && (state?.accounts ?? 1) > 0)
    refuse("the database already has accounts and no benchmark marker.");
  await db.execute(
    sql.raw(`COMMENT ON DATABASE ${client.options.database} IS '${MARKER}'`)
  );
  const deps = {
    db,
    clock: systemClock,
    ...fieldCryptoFor({
      APP_ENV: "production",
      FIELD_ENCRYPTION_KEYS: process.env.FIELD_ENCRYPTION_KEYS,
      FIELD_HMAC_KEY: process.env.FIELD_HMAC_KEY,
    }),
    auth: { secret },
  };
  for (const seed of [
    seedIdentity,
    seedAccess,
    seedCompetitions,
    seedConsent,
    seedCompetitionTerms,
    seedSettings,
  ]) {
    await seed(deps);
    console.log(`Seeded ${seed.name}`);
  }
} finally {
  await client.end({ timeout: 5 });
}
