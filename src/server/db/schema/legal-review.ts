// Legal reviews (#370): a super admin's record that FOA's lawyer approved
// one exact text of a policy page. A CMS policy page's text is its
// published revision (`revision:<id>`); the refunds page, which is not in
// the CMS, is identified by a fingerprint of its words (`text:<hash>`).
// A page whose shown text has no review in force says it has not yet been
// reviewed by a lawyer, so publishing a new version brings that line back
// by itself. A withdrawn review stays, with who withdrew it and when.
//
// Loads under plain Node (drizzle-kit, the seed script): relative imports
// only, no "server-only".

import { sql } from "drizzle-orm";
import {
  check,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  LEGAL_REVIEW_PAGES,
  LEGAL_REVIEW_REFERENCE_MAX,
  type LegalReviewPage,
} from "../../modules/cms/domain/legal-review";
import { user } from "./identity";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

const pageList = sql.raw(
  LEGAL_REVIEW_PAGES.map((page) => `'${page}'`).join(", ")
);

export const legalReview = pgTable(
  "legal_review",
  {
    /** UUIDv7 from the clock. */
    id: uuid().primaryKey(),
    page: text().$type<LegalReviewPage>().notNull(),
    /** The exact text approved: `revision:<cms revision id>` or `text:<hash>`. */
    versionRef: text("version_ref").notNull(),
    /** Where the lawyer's approval is recorded, e.g. a comment on #392. */
    reference: text().notNull(),
    /** Null once the super admin's account is deleted. */
    approvedByUserId: uuid("approved_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    approvedAt: timestamptz("approved_at").notNull(),
    withdrawnByUserId: uuid("withdrawn_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    withdrawnAt: timestamptz("withdrawn_at"),
  },
  (table) => [
    uniqueIndex("legal_review_one_in_force")
      .on(table.page, table.versionRef)
      .where(sql`${table.withdrawnAt} IS NULL`),
    check("legal_review_page_known", sql`${table.page} IN (${pageList})`),
    check(
      "legal_review_reference_length",
      sql`char_length(${table.reference}) BETWEEN 1 AND ${sql.raw(String(LEGAL_REVIEW_REFERENCE_MAX))}`
    ),
  ]
);

export type LegalReviewRow = typeof legalReview.$inferSelect;
