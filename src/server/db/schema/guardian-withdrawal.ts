// A guardian's no-account withdrawal (#408): one row per guardian email
// that asked for a code in the last few minutes. It holds keyed hashes
// only, never the address: the one-time code's digest, its tries, and
// after a right code the short verified session's digest. A row is
// deleted once `expires_at` passes (src/server/modules/guardian-withdrawal).

import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });

export const guardianWithdrawalCode = pgTable(
  "guardian_withdrawal_code",
  {
    /**
     * Blind index of the normalised email, purpose
     * "participant_profile.guardian_email": the column it finds children by.
     */
    emailHash: text("email_hash").primaryKey(),
    /** The same email's index as a consent link contact ("consent_link.contact"). */
    contactHash: text("contact_hash").notNull(),
    /** HMAC of the current code; null once it is spent. */
    codeHash: text("code_hash"),
    codeExpiresAt: time("code_expires_at"),
    /** Wrong guesses on the current code. */
    codeAttempts: integer("code_attempts").notNull().default(0),
    /** Digest of the verified session's token; null before a right code. */
    sessionTokenHash: text("session_token_hash"),
    /** When the row stops working and may be deleted. */
    expiresAt: time("expires_at").notNull(),
    createdAt: time("created_at").notNull(),
    updatedAt: time("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("guardian_withdrawal_code_session_unique").on(
      table.sessionTokenHash
    ),
    index("guardian_withdrawal_code_expires_at_idx").on(table.expiresAt),
    check(
      "guardian_withdrawal_code_attempts",
      sql`${table.codeAttempts} BETWEEN 0 AND 5`
    ),
  ]
);

export type GuardianWithdrawalCode = typeof guardianWithdrawalCode.$inferSelect;
