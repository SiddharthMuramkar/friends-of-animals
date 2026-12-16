// Active ClamAV signatures snapshot pointer, keyed by Vercel Sandbox region.
// Updated by the nightly refresh job before the 48-hour signature max-age
// elapses and read at scan time by the production media worker.
// Losing these rows is safe: the scanner falls back to SANDBOX_CLAMAV_SNAPSHOT_ID
// and the next nightly run rebuilds from the base image.
//
// Loads under plain Node (drizzle-kit, the worker): relative imports only,
// no "server-only".

import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

export const clamavSnapshot = pgTable("clamav_snapshot", {
  /** Approved Vercel Sandbox region (sin1 or bom1). */
  region: text().primaryKey(),
  /** Immutable validated Vercel Sandbox snapshot ID (snap_*). */
  snapshotId: text("snapshot_id").notNull(),
  /** When the signatures in this snapshot were last refreshed and validated. */
  refreshedAt: timestamptz("refreshed_at").notNull(),
  /** When the provider snapshot itself expires. */
  expiresAt: timestamptz("expires_at").notNull(),
  updatedAt: timestamptz("updated_at").notNull(),
});

export type ClamavSnapshotRow = typeof clamavSnapshot.$inferSelect;
