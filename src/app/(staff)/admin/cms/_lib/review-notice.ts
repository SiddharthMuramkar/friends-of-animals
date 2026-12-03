// Which notice /admin/cms shows after a legal review form redirected back
// to it (#370). Pure, so the mapping is tested without a page.

import {
  LEGAL_REVIEW_PAGES,
  type LegalReviewPage,
} from "@/server/modules/cms/domain/legal-review";

export const REVIEW_NOTICE_REASONS = [
  "recorded",
  "withdrawn",
  "not_shown",
  "already_reviewed",
  "not_reviewed",
  "reference",
  "forbidden",
] as const;

export type ReviewNoticeReason = (typeof REVIEW_NOTICE_REASONS)[number];

export type ReviewNotice = {
  page: LegalReviewPage;
  reason: ReviewNoticeReason;
  /** Whether it reports a change made, rather than a refusal. */
  done: boolean;
  key: string;
};

type Params = Record<string, string | string[] | undefined>;

/** `?review=<reason>&page=<page>&t=<token>`, or null for anything else. */
export function reviewNoticeOf(params: Params): ReviewNotice | null {
  const { review, page, t } = params;
  const reason = REVIEW_NOTICE_REASONS.find((each) => each === review);
  const known = LEGAL_REVIEW_PAGES.find((each) => each === page);
  if (!reason || !known) return null;
  return {
    page: known,
    reason,
    done: reason === "recorded" || reason === "withdrawn",
    key: typeof t === "string" ? t : "",
  };
}
