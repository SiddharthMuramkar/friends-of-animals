// Legal reviews (#370): recording that FOA's lawyer approved the exact
// text a policy page (or the refunds page) shows.
//
//   isLegalPageReviewed({ page })                       → anyone
//   listLegalReviews()                                   → content manager, super admin
//   recordLegalReview({ page, versionRef, reference })   → super admin, Step-up
//   withdrawLegalReview({ page })                        → super admin, Step-up
//
// A review names one text: a CMS page's published revision, or the
// refunds page's words by fingerprint. A page whose shown text has no
// review in force says "not yet reviewed by a lawyer"; so publishing a
// new version, or changing the refunds words in code, brings that back
// without anyone withdrawing anything. Counsel's answers themselves are
// recorded on #392; the reference says where.
//
// Loads under plain Node: relative imports only.

import { createHash } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import refundsMessages from "../../../../messages/en-IN/refunds.json";
import { authorize } from "../../access/can";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import { legalReview, user } from "../../db/schema";
import { uuidv7 } from "../../ids";
import { invalidInput, type InvalidInput } from "../../input";
import {
  LEGAL_REVIEW_PAGES,
  LEGAL_REVIEW_REFERENCE_MAX,
  legalReviewDocument,
  revisionRef,
  textRef,
  type LegalReviewPage,
  type ReviewableText,
} from "./domain/legal-review";
import type { CmsContext } from "./publishing";
import { revisionBodyOf } from "./repository";

export type LegalReviewSummary = {
  page: LegalReviewPage;
  /** The text the page shows now; null while nothing is published. */
  shown: ReviewableText | null;
  /** The review in force for that text, or null. */
  review: {
    reference: string;
    approvedAt: Date;
    approvedBy: { id: string; name: string } | null;
  } | null;
};

export type RecordLegalReviewResult =
  | { ok: true }
  | InvalidInput
  | { ok: false; error: "not_shown" | "already_reviewed" };

export type WithdrawLegalReviewResult =
  | { ok: true }
  | InvalidInput
  | { ok: false; error: "not_reviewed" };

const pageInput = z.object({ page: z.enum(LEGAL_REVIEW_PAGES) });

const recordInput = pageInput.extend({
  versionRef: z.string().min(1).max(200),
  reference: z.string().trim().min(1).max(LEGAL_REVIEW_REFERENCE_MAX),
});

/**
 * The refunds page's words by fingerprint: any change to its copy is a
 * new text that needs its own review.
 */
const REFUNDS_TEXT: ReviewableText = {
  ref: textRef(
    createHash("sha256")
      .update(JSON.stringify(refundsMessages))
      .digest("hex")
      .slice(0, 16)
  ),
  label: { updated: refundsMessages.refunds.updated },
};

/** What `page` shows now, as a review names it. */
async function shownTextOf(
  db: AppDb,
  page: LegalReviewPage
): Promise<ReviewableText | null> {
  const key = legalReviewDocument(page);
  if (key === null) return REFUNDS_TEXT;
  const published = await revisionBodyOf(db, key, "published");
  return published?.version != null
    ? {
        ref: revisionRef(published.id),
        label: { version: published.version },
      }
    : null;
}

/** The review in force for one text of a page, if any. */
async function reviewInForce(
  db: AppDb,
  page: LegalReviewPage,
  versionRef: string
) {
  const [row] = await db
    .select({
      id: legalReview.id,
      reference: legalReview.reference,
      approvedAt: legalReview.approvedAt,
      approverId: user.id,
      approverName: user.name,
    })
    .from(legalReview)
    .leftJoin(user, eq(user.id, legalReview.approvedByUserId))
    .where(
      and(
        eq(legalReview.page, page),
        eq(legalReview.versionRef, versionRef),
        isNull(legalReview.withdrawnAt)
      )
    )
    .orderBy(desc(legalReview.approvedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Whether the text `page` shows now has the lawyer's approval. False
 * while nothing is published: the repo's fallback text is never reviewed.
 */
export async function isLegalPageReviewed(
  ctx: CmsContext,
  input: { page: LegalReviewPage }
): Promise<{ ok: true; reviewed: boolean } | InvalidInput> {
  await authorize(ctx, "cms.read_published");
  const valid = pageInput.safeParse(input);
  if (!valid.success) return invalidInput(valid.error);
  const { page } = valid.data;
  const shown = await shownTextOf(ctx.db, page);
  return {
    ok: true,
    reviewed:
      shown !== null &&
      (await reviewInForce(ctx.db, page, shown.ref)) !== null,
  };
}

/** Every page, with the text it shows and that text's review. */
export async function listLegalReviews(
  ctx: CmsContext
): Promise<LegalReviewSummary[]> {
  await authorize(ctx, "cms.legal_review.read");
  return Promise.all(
    LEGAL_REVIEW_PAGES.map(async (page) => {
      const shown = await shownTextOf(ctx.db, page);
      const row = shown ? await reviewInForce(ctx.db, page, shown.ref) : null;
      return {
        page,
        shown,
        review: row
          ? {
              reference: row.reference,
              approvedAt: row.approvedAt,
              approvedBy:
                row.approverId !== null && row.approverName !== null
                  ? { id: row.approverId, name: row.approverName }
                  : null,
            }
          : null,
      };
    })
  );
}

/**
 * Records the lawyer's approval of the text `page` shows now. `versionRef`
 * is the text the super admin saw: a page that has moved on since is
 * refused, so an approval never lands on words the lawyer didn't see.
 */
export async function recordLegalReview(
  ctx: CmsContext,
  input: { page: LegalReviewPage; versionRef: string; reference: string }
): Promise<RecordLegalReviewResult> {
  const { role } = await authorize(ctx, "cms.legal_review.record");
  const valid = recordInput.safeParse(input);
  if (!valid.success) return invalidInput(valid.error);
  const { page, versionRef, reference } = valid.data;
  const now = ctx.clock.now();

  return ctx.db.transaction(async (tx) => {
    const shown = await shownTextOf(tx, page);
    if (!shown || shown.ref !== versionRef) {
      return { ok: false, error: "not_shown" } as const;
    }
    if (await reviewInForce(tx, page, versionRef)) {
      return { ok: false, error: "already_reviewed" } as const;
    }
    const id = uuidv7(now);
    await tx.insert(legalReview).values({
      id,
      page,
      versionRef,
      reference,
      approvedByUserId: ctx.actor.kind === "user" ? ctx.actor.userId : null,
      approvedAt: now,
    });
    await recordAudit(tx, ctx, {
      action: "legal_review.recorded",
      entity: { type: "legal_review", id },
      before: null,
      after: { page, versionRef, ...shown.label, reference },
      actorRole: role,
    });
    return { ok: true } as const;
  });
}

/** Withdraws the review of the text `page` shows now. */
export async function withdrawLegalReview(
  ctx: CmsContext,
  input: { page: LegalReviewPage }
): Promise<WithdrawLegalReviewResult> {
  const { role } = await authorize(ctx, "cms.legal_review.record");
  const valid = pageInput.safeParse(input);
  if (!valid.success) return invalidInput(valid.error);
  const { page } = valid.data;
  const now = ctx.clock.now();

  return ctx.db.transaction(async (tx) => {
    const shown = await shownTextOf(tx, page);
    const row = shown ? await reviewInForce(tx, page, shown.ref) : null;
    if (!shown || !row) return { ok: false, error: "not_reviewed" } as const;
    await tx
      .update(legalReview)
      .set({
        withdrawnAt: now,
        withdrawnByUserId: ctx.actor.kind === "user" ? ctx.actor.userId : null,
      })
      .where(eq(legalReview.id, row.id));
    await recordAudit(tx, ctx, {
      action: "legal_review.withdrawn",
      entity: { type: "legal_review", id: row.id },
      before: {
        page,
        versionRef: shown.ref,
        ...shown.label,
        reference: row.reference,
      },
      after: { withdrawnAt: now.toISOString() },
      actorRole: role,
    });
    return { ok: true } as const;
  });
}
