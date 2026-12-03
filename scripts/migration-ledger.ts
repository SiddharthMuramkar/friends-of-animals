import { readMigrationFiles } from "drizzle-orm/migrator";
import { fileURLToPath } from "node:url";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export type AppliedMigration = { hash: string; createdAt: string | null };

/** Compares the database's insertion-ordered ledger with this checkout. */
export function migrationLedgerMatches(
  applied: readonly AppliedMigration[]
): boolean {
  const expected = readMigrationFiles({ migrationsFolder });
  return (
    expected.length > 0 &&
    applied.length === expected.length &&
    expected.every((entry, index) => {
      const row = applied[index];
      return (
        row?.hash === entry.hash && row.createdAt === String(entry.folderMillis)
      );
    })
  );
}
