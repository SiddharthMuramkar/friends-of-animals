import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { encryptedText } from "../types/encrypted-text";

export const signupAllowlistEntry = pgTable(
  "signup_allowlist_entry",
  {
    id: uuid().primaryKey(),
    emailCiphertext: encryptedText("email_ciphertext").notNull(),
    emailHash: text("email_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (entry) => [
    uniqueIndex("signup_allowlist_entry_current_email_idx")
      .on(entry.emailHash)
      .where(sql`${entry.revokedAt} is null`),
    index("signup_allowlist_entry_expiry_idx").on(entry.expiresAt, entry.id),
    check(
      "signup_allowlist_entry_expiry_after_creation",
      sql`${entry.expiresAt} > ${entry.createdAt}`
    ),
  ]
);
