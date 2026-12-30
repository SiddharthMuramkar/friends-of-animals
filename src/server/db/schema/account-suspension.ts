// Accounts a super admin has suspended. Suspending ends the person's
// sessions, so signing in checks this table, and so do the public reads of
// what they list (src/server/identity/suspension.ts), only while
// `accounts.suspensionEnabled` is on: a deployment goes live before its
// migration runs.
//
// Loads under plain Node (drizzle-kit, the seed script): relative imports
// only, no "server-only".

import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { encryptedText } from "../types/encrypted-text";
import { user } from "./identity";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

export const accountSuspension = pgTable(
  "account_suspension",
  {
    id: uuid().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Why, for staff: encrypted for purpose "account_suspension.reason". */
    reasonCiphertext: encryptedText("reason_ciphertext").notNull(),
    suspendedAt: timestamptz("suspended_at").notNull(),
    suspendedByUserId: uuid("suspended_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    liftedAt: timestamptz("lifted_at"),
    liftedByUserId: uuid("lifted_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    uniqueIndex("account_suspension_current_idx")
      .on(table.userId)
      .where(sql`${table.liftedAt} IS NULL`),
    index("account_suspension_suspended_by_idx").on(table.suspendedByUserId),
    index("account_suspension_lifted_by_idx").on(table.liftedByUserId),
    check(
      "account_suspension_lifted_after_start",
      sql`${table.liftedAt} IS NULL OR ${table.liftedAt} >= ${table.suspendedAt}`
    ),
  ]
);
