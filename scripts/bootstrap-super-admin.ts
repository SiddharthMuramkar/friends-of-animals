// Makes the first global super admin (`pnpm admin:bootstrap-super-admin
// --email <address> [--name <name>] [--target <host>/<database>]`),
// creating a verified account if the address has none. Only a super admin
// can grant roles in the app, so this is how the first one is made on a
// local rehearsal database. Production uses the protected workflow.
// It refuses once any global super
// admin exists; later ones are granted in the app. The grant goes through
// grantRole as the platform's command line, so the audit log records it.
//
// It uses the local DIRECT_URL and names the target before connecting.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { migrationEnvSchema, parseEnv } from "../src/env.schema";
import { bootstrapSuperAdmin } from "../src/server/access/bootstrap";
import { directTls } from "../src/server/db/database-url";
import * as schema from "../src/server/db/schema";
import { errorSummaryForLogs } from "../src/server/errors";
import { systemClock } from "../src/server/ports/clock";
import { notLocal } from "../src/server/seed/target";
import {
  bootstrapTarget,
  parseBootstrapArgs,
} from "./bootstrap-super-admin-args";
import { loadEnvFiles } from "./load-env";

const args = parseBootstrapArgs(process.argv.slice(2));
if (!args.ok) {
  console.error(args.error);
  process.exit(2);
}

loadEnvFiles();

let url: string;
try {
  const config = parseEnv(migrationEnvSchema, process.env);
  url = config.DIRECT_URL;
  if (
    (config.APP_ENV ?? "local") !== "local" ||
    notLocal(url, "the local bootstrap")
  ) {
    console.error(
      "Use a local rehearsal database or the protected production workflow."
    );
    process.exit(2);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const target = bootstrapTarget(url, args.target);
if (!target.ok) {
  console.error(target.error);
  process.exit(2);
}
console.log(`Target: ${target.host}/${target.database}`);

const client = postgres(url, {
  ...directTls(url),
  max: 1,
  prepare: false,
  connect_timeout: 10,
  onnotice: () => {},
});

try {
  const result = await bootstrapSuperAdmin(
    { db: drizzle({ client, schema }), clock: systemClock },
    { email: args.email, name: args.name }
  );
  await client.end();
  if (!result.ok) {
    console.error(
      "Refused: a global super admin already exists. Grant further roles in the app; nothing was written."
    );
    process.exit(1);
  }
  console.log(`User ${result.userId} is now a global super admin.`);
} catch (error) {
  // Only the error's class and Postgres code: a failed query's message
  // lists its parameters, the address included.
  console.error(`Bootstrap failed: ${errorSummaryForLogs(error)}`);
  await client.end({ timeout: 5 });
  process.exit(1);
}
