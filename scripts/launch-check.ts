// Read-only production launch-readiness check (`pnpm owner:launch-check`).
// Runs SELECT queries only against DATABASE_URL (or DIRECT_URL fallback) and
// checks environment variables, printing "set" or "missing" — never secret
// values. Exits 0 when no launch blockers remain, 1 when blockers remain or
// on runtime failure, and 2 on usage / missing database URL.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { directTls } from "../src/server/db/database-url";
import * as schema from "../src/server/db/schema";
import { errorSummaryForLogs } from "../src/server/errors";
import { formatLaunchCheckReport, runLaunchCheck } from "./launch-check-report";
import { loadEnvFiles } from "./load-env";

class LaunchCheckConfigError extends Error {
  override name = "LaunchCheckConfigError";
}

function resolveDatabaseUrl(env: Record<string, string | undefined>): string {
  const raw = env.DATABASE_URL?.trim() || env.DIRECT_URL?.trim();
  if (!raw) {
    throw new LaunchCheckConfigError(
      "DATABASE_URL is not set. Point DATABASE_URL (or DIRECT_URL) at the target Postgres database."
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new LaunchCheckConfigError(
      "DATABASE_URL is not a valid postgres:// or postgresql:// URL."
    );
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new LaunchCheckConfigError(
      "DATABASE_URL must use the postgres:// or postgresql:// protocol."
    );
  }
  return raw;
}

loadEnvFiles();

try {
  if (process.argv.length !== 2) {
    throw new LaunchCheckConfigError(
      "Usage: pnpm owner:launch-check (takes no command-line arguments; reads environment variables)."
    );
  }
  const url = resolveDatabaseUrl(process.env);
  const client = postgres(url, {
    ...directTls(url),
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => {},
  });
  try {
    const db = drizzle({ client, schema });
    const report = await runLaunchCheck({
      db,
      env: process.env,
      now: new Date(),
    });
    process.stdout.write(formatLaunchCheckReport(report));
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    await client.end({ timeout: 5 });
  }
} catch (error) {
  if (error instanceof LaunchCheckConfigError) {
    console.error(error.message);
    process.exitCode = 2;
  } else {
    console.error(`Launch check failed: ${errorSummaryForLogs(error)}.`);
    process.exitCode = 1;
  }
}
