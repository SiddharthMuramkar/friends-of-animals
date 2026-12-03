// Runtime settings (#62). One row per setting a super admin has set; a
// setting without a row has its default (src/server/modules/settings/catalogue.ts).
// `value` is whatever the setting's schema allows, so it is jsonb, checked
// by the settings module on every write and read. The audit log keeps the
// history of changes.
//
// Loads under plain Node (drizzle-kit, the seed script): relative imports
// only, no "server-only".

import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { user } from "./identity";

export const setting = pgTable(
  "setting",
  {
    /** `<group>.<name>`, e.g. `auth.staffSessionHours`. */
    key: text().primaryKey(),
    value: jsonb().notNull(),
    /** Owner sign-off issue, recorded by the authorized Settings change. */
    signOffIssue: integer("sign_off_issue"),
    /** Null for seed data, or once the changing user's account is gone. */
    updatedByUserId: uuid("updated_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    // Deleting a user sets this to null; the index keeps that from scanning.
    index("setting_updated_by_user_id_idx").on(table.updatedByUserId),
    check("setting_sign_off_issue_positive", sql`${table.signOffIssue} > 0`),
  ]
);

export type Setting = typeof setting.$inferSelect;
