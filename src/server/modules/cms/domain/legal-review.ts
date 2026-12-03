// Legal reviews (#370): which pages carry one, and what a reviewed text
// is. Pure. Loads under plain Node (schema, seed): relative imports only.

import type { LegalDocId } from "../../../../content/legal";
import { legalDocumentKey, type CmsDocumentKey } from "./documents";

/** The policy pages, plus the refunds page (not in the CMS). */
export const LEGAL_REVIEW_PAGES = [
  "privacy",
  "terms",
  "safeguarding",
  "childProtection",
  "refunds",
] as const satisfies readonly (LegalDocId | "refunds")[];

export type LegalReviewPage = (typeof LEGAL_REVIEW_PAGES)[number];

/** The most a review's reference (where the approval is recorded) may say. */
export const LEGAL_REVIEW_REFERENCE_MAX = 300;

/** The CMS document behind a page, or null for the refunds page. */
export function legalReviewDocument(
  page: LegalReviewPage
): CmsDocumentKey | null {
  return page === "refunds" ? null : legalDocumentKey(page);
}

/**
 * The text a page shows now, as a review names it: a CMS page's published
 * revision, or the refunds page's words by fingerprint. `label` is what
 * staff see: the version number, or the page's "last updated" line.
 */
export type ReviewableText = {
  ref: string;
  label: { version: number } | { updated: string } | { draft: true };
};

export function revisionRef(revisionId: string, fingerprint: string): string {
  return `revision:${revisionId}:${fingerprint}`;
}

export function textRef(fingerprint: string): string {
  return `text:${fingerprint}`;
}

/**
 * The cache tag of a page's review status. Recording or withdrawing a
 * review refreshes it; publishing a CMS page refreshes the page's own tag,
 * which the status also caches under.
 */
export function legalReviewTag(page: LegalReviewPage): string {
  return `legal-review:${page}`;
}
