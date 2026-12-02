// Checks a bootstrapped, migrated FOA database through the three logins a
// deployment uses (`pnpm db:verify`; src/server/db/bootstrap/verify.ts):
// roles, time limits, rights, collation, migration count, the migration
// lock and, on Neon, pooled versus direct endpoints. Read-only, so safe on
// production. Prints check names and results, never a URL or password.
//
//   DATABASE_URL         foa_app, pooled
//   WORKER_DATABASE_URL  foa_worker, pooled
//   DIRECT_URL           foa_migrator, direct
//
// Exits 1 if any check fails.

import { verifyDatabase } from "../src/server/db/bootstrap/verify";
import { loadEnvFiles } from "./load-env";

loadEnvFiles();

const names = {
  app: "DATABASE_URL",
  worker: "WORKER_DATABASE_URL",
  migrator: "DIRECT_URL",
} as const;
const missing = Object.values(names).filter(
  (name) => !process.env[name] || !URL.canParse(process.env[name]!)
);
if (missing.length > 0) {
  console.error(
    `Set ${missing.join(", ")} (see the comment in scripts/db-verify.ts).`
  );
  process.exit(2);
}

try {
  const checks = await verifyDatabase({
    app: process.env.DATABASE_URL!,
    worker: process.env.WORKER_DATABASE_URL!,
    migrator: process.env.DIRECT_URL!,
  });
  for (const check of checks) {
    console.log(`${check.ok ? "ok  " : "FAIL"} ${check.name}: ${check.detail}`);
  }
  const failed = checks.filter((check) => !check.ok).length;
  console.log(
    failed === 0
      ? `All ${checks.length} checks passed.`
      : `${failed} of ${checks.length} checks failed.`
  );
  process.exit(failed === 0 ? 0 : 1);
} catch (error) {
  // postgres.js errors carry no connection string; print the message only.
  console.error(
    "Could not verify:",
    error instanceof Error ? error.message : error
  );
  process.exit(1);
}
