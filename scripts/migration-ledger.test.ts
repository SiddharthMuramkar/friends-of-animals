import { sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { createTestDb } from "../src/test/db";
import {
  migrationLedgerMatches,
  type AppliedMigration,
} from "./migration-ledger";

async function appliedMigrations(): Promise<AppliedMigration[]> {
  const db = await createTestDb();
  try {
    const ledger = await db.execute<AppliedMigration>(sql`
      select hash, created_at::text as "createdAt"
      from drizzle.__drizzle_migrations
      order by id
    `);
    return ledger.rows;
  } finally {
    await db.$client.close();
  }
}

it("accepts the migration fingerprints recorded on a fresh database", async () => {
  expect(migrationLedgerMatches(await appliedMigrations())).toBe(true);
});

it("rejects a different fingerprint even when the count is identical", async () => {
  const applied = await appliedMigrations();
  const changed = applied.map((entry, index) =>
    index === 0 ? { ...entry, hash: "0".repeat(64) } : entry
  );

  expect(migrationLedgerMatches(changed)).toBe(false);
});

it("rejects an applied ledger in a different order", async () => {
  const applied = await appliedMigrations();

  expect(migrationLedgerMatches(applied.toReversed())).toBe(false);
});
