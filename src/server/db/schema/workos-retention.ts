import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** One web-initialised key proof and a private cursor for the paged directory. */
export const workosRetentionControl = pgTable(
  "workos_retention_control",
  {
    singleton: boolean().primaryKey().default(true),
    keyProof: text("key_proof").notNull(),
    cursor: text(),
  },
  (table) => [
    check("workos_retention_control_singleton", sql`${table.singleton}`),
  ]
);

/** A blind email index and the minimal state shared by sign-in and cleanup. */
export const workosRetentionGuard = pgTable(
  "workos_retention_guard",
  {
    emailHash: text("email_hash").primaryKey(),
    authUntil: timestamp("auth_until", { withTimezone: true }).notNull(),
    providerUserId: text("provider_user_id").unique(),
    claimToken: uuid("claim_token"),
    claimUntil: timestamp("claim_until", { withTimezone: true }),
    deleteStarted: boolean("delete_started").notNull().default(false),
  },
  (table) => [
    index("workos_retention_guard_claim_due_idx")
      .on(table.claimUntil)
      .where(sql`${table.providerUserId} is not null`),
    index("workos_retention_guard_auth_expiry_idx")
      .on(table.authUntil)
      .where(sql`${table.providerUserId} is null`),
    check(
      "workos_retention_guard_coherent_claim",
      sql`
      (${table.providerUserId} is null and ${table.claimToken} is null and ${table.claimUntil} is null and not ${table.deleteStarted}) or
      (${table.providerUserId} is not null and ${table.claimToken} is not null and ${table.claimUntil} is not null)
    `
    ),
  ]
);
