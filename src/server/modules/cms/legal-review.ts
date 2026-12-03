// Counsel reviews record the exact text approved for publication (#370).
// Drafts can be edited in place, so the review names the revision and body.
// A record remains in the audit trail if the body changes or approval is withdrawn.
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
  mirroredConsentPurpose,
  type CmsDocumentKey,
} from "./domain/documents";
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

type Review = {
  reference: string;
  approvedAt: Date;
  approvedBy: { id: string; name: string } | null;
};

export type LegalReviewSummary = {
  page: LegalReviewPage;
  shown: ReviewableText | null;
  review: Review | null;
  draft: { text: ReviewableText; review: Review | null } | null;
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

const reviewedInput = pageInput.extend({
  version: z.number().int().positive().optional(),
});

const textInput = pageInput.extend({
  versionRef: z.string().min(1).max(200),
});

const recordInput = textInput.extend({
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
        ref: reviewRef(published),
        label: { version: published.version },
      }
    : null;
}

function reviewRef(revision: { id: string; body: unknown }): string {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(revision.body))
    .digest("hex");
  return revisionRef(revision.id, fingerprint);
}

async function draftTextOf(db: AppDb, page: LegalReviewPage) {
  const key = legalReviewDocument(page);
  if (key === null || mirroredConsentPurpose(key) === null) return null;
  const draft = await revisionBodyOf(db, key, "draft");
  return draft
    ? ({ ref: reviewRef(draft), label: { draft: true } } as const)
    : null;
}

async function textMatching(
  db: AppDb,
  page: LegalReviewPage,
  versionRef: string
): Promise<ReviewableText | null> {
  const shown = await shownTextOf(db, page);
  if (shown?.ref === versionRef) return shown;
  const draft = await draftTextOf(db, page);
  return draft?.ref === versionRef ? draft : null;
}

function activeReview(page: LegalReviewPage, versionRef: string) {
  return and(
    eq(legalReview.page, page),
    eq(legalReview.versionRef, versionRef),
    isNull(legalReview.withdrawnAt)
  );
}

/** Locks the active review so it cannot be withdrawn during publication. */
export async function hasConsentPageApproval(
  tx: AppDb,
  key: CmsDocumentKey,
  revision: { id: string; body: unknown }
): Promise<boolean> {
  const page = key === "legal_privacy" ? "privacy" : "terms";
  const [row] = await tx
    .select({ id: legalReview.id })
    .from(legalReview)
    .where(activeReview(page, reviewRef(revision)))
    .for("update");
  return row !== undefined;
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
    .where(activeReview(page, versionRef))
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
  input: { page: LegalReviewPage; version?: number }
): Promise<{ ok: true; reviewed: boolean } | InvalidInput> {
  await authorize(ctx, "cms.read_published");
  const valid = reviewedInput.safeParse(input);
  if (!valid.success) return invalidInput(valid.error);
  const { page, version } = valid.data;
  const shown = await shownTextOf(ctx.db, page);
  if (!shown) return { ok: true, reviewed: false };
  if (
    version !== undefined &&
    (!("version" in shown.label) || shown.label.version !== version)
  ) {
    return { ok: true, reviewed: false };
  }
  return {
    ok: true,
    reviewed: (await reviewInForce(ctx.db, page, shown.ref)) !== null,
  };
}

async function displayReview(
  db: AppDb,
  page: LegalReviewPage,
  text: ReviewableText | null
): Promise<Review | null> {
  const row = text && (await reviewInForce(db, page, text.ref));
  return row
    ? {
        reference: row.reference,
        approvedAt: row.approvedAt,
        approvedBy:
          row.approverId !== null && row.approverName !== null
            ? { id: row.approverId, name: row.approverName }
            : null,
      }
    : null;
}

export async function listLegalReviews(
  ctx: CmsContext
): Promise<LegalReviewSummary[]> {
  await authorize(ctx, "cms.legal_review.read");
  return Promise.all(
    LEGAL_REVIEW_PAGES.map(async (page) => {
      const shown = await shownTextOf(ctx.db, page);
      const draft = await draftTextOf(ctx.db, page);
      return {
        page,
        shown,
        review: await displayReview(ctx.db, page, shown),
        draft: draft
          ? { text: draft, review: await displayReview(ctx.db, page, draft) }
          : null,
      };
    })
  );
}

/** Records counsel approval of the exact text the administrator selected. */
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
    const shown = await textMatching(tx, page, versionRef);
    if (!shown) {
      return { ok: false, error: "not_shown" } as const;
    }
    const id = uuidv7(now);
    const [inserted] = await tx
      .insert(legalReview)
      .values({
        id,
        page,
        versionRef,
        reference,
        approvedByUserId: ctx.actor.kind === "user" ? ctx.actor.userId : null,
        approvedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: legalReview.id });
    if (!inserted) return { ok: false, error: "already_reviewed" } as const;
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

/** Withdraws the approval attached to the selected text. */
export async function withdrawLegalReview(
  ctx: CmsContext,
  input: { page: LegalReviewPage; versionRef: string }
): Promise<WithdrawLegalReviewResult> {
  const { role } = await authorize(ctx, "cms.legal_review.record");
  const valid = textInput.safeParse(input);
  if (!valid.success) return invalidInput(valid.error);
  const { page, versionRef } = valid.data;
  const now = ctx.clock.now();

  return ctx.db.transaction(async (tx) => {
    const shown = await textMatching(tx, page, versionRef);
    const row = shown ? await reviewInForce(tx, page, shown.ref) : null;
    if (!shown || !row) return { ok: false, error: "not_reviewed" } as const;
    const [withdrawn] = await tx
      .update(legalReview)
      .set({
        withdrawnAt: now,
        withdrawnByUserId: ctx.actor.kind === "user" ? ctx.actor.userId : null,
      })
      .where(and(eq(legalReview.id, row.id), isNull(legalReview.withdrawnAt)))
      .returning({ id: legalReview.id });
    if (!withdrawn) return { ok: false, error: "not_reviewed" } as const;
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
