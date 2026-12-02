// Sets up a fresh FOA database and its three logins before the first
// migration (`pnpm db:bootstrap`; src/server/db/bootstrap/bootstrap.ts).
// Production runs it once against its new Neon project (README, "A new
// production database"). It reads only the environment, never .env files:
//
//   NEON_OWNER_URL         the project owner role (neondb_owner) on the
//                          DIRECT endpoint, database neondb
//   FOA_MIGRATOR_PASSWORD  \
//   FOA_APP_PASSWORD        > a new role needs one; a given one replaces
//   FOA_WORKER_PASSWORD    /  local PostgreSQL only (rotation). On Neon,
//                             reset the three SQL-created roles' passwords
//                             in the Console after bootstrap.
//   BOOTSTRAP_DATABASE     the database to create, default `foa`
//
// It prints what it did, never a URL or password, and adds no sample data.

import { isNeonPooledHost } from "../src/server/db/database-url";
import { bootstrapDatabase } from "../src/server/db/bootstrap/bootstrap";

const ownerUrl = process.env.NEON_OWNER_URL;
if (!ownerUrl || !URL.canParse(ownerUrl)) {
  console.error(
    "NEON_OWNER_URL is not set: the Neon project owner's direct connection " +
      "string (Connection details, pooling off), database neondb."
  );
  process.exit(2);
}
if (isNeonPooledHost(ownerUrl)) {
  console.error(
    "NEON_OWNER_URL names the pooled endpoint (-pooler). Use the direct one."
  );
  process.exit(2);
}

const password = (name: string) => process.env[name] || undefined;

try {
  const result = await bootstrapDatabase(ownerUrl, {
    database: process.env.BOOTSTRAP_DATABASE || "foa",
    passwords: {
      foa_migrator: password("FOA_MIGRATOR_PASSWORD"),
      foa_app: password("FOA_APP_PASSWORD"),
      foa_worker: password("FOA_WORKER_PASSWORD"),
    },
    log: (line) => console.log(line),
  });
  console.log(
    result.createdDatabase
      ? "Done. After obtaining the role passwords: pnpm db:migrate as foa_migrator, then pnpm db:verify."
      : "Done."
  );
} catch (error) {
  console.error(
    "Bootstrap failed:",
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
}
