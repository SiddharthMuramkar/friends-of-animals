import { getFormatter, getTranslations } from "next-intl/server";

import { SubmitButton, TextField } from "@/components/form";
import { getWorkspaceAccess } from "@/components/workspace/access";
import { decide } from "@/server/access/domain/policy";
import { POLICY } from "@/server/access/policies";
import { as, type UseCases } from "@/server/app";
import { DomainError } from "@/server/errors";
import type { LegalReviewSummary } from "@/server/modules/cms";

import {
  recordLegalReviewAction,
  withdrawLegalReviewAction,
} from "../_lib/review-actions";
import type { ReviewNotice } from "../_lib/review-notice";
import { EditorNotice } from "./editor-notice";

// Legal review (#370), on the site content page rather than a dashboard of
// its own: which policy pages FOA's lawyer has reviewed, as the version
// each shows now. A super admin records the approval of the version shown,
// with where it is recorded (counsel's answers are on #392), or withdraws
// it; everyone else who may open this page only reads it.

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-8";

type Actor = Parameters<typeof as>[0];

async function reviewsFor(
  actor: Actor
): Promise<Awaited<ReturnType<UseCases["listLegalReviews"]>> | null> {
  try {
    return await as(actor).listLegalReviews();
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") return null;
    throw error;
  }
}

async function mayRecord(): Promise<boolean> {
  const user = await getWorkspaceAccess();
  if (!user) return false;
  return decide(
    POLICY,
    { kind: "user", userId: user.actor.userId, grants: user.access.grants },
    "cms.legal_review.record"
  ).allowed;
}

export async function LegalReviews({
  actor,
  notice,
}: {
  actor: Actor;
  notice: ReviewNotice | null;
}) {
  const [t, format, reviews, canRecord] = await Promise.all([
    getTranslations("adminCms.review"),
    getFormatter(),
    reviewsFor(actor),
    mayRecord(),
  ]);
  if (!reviews) return null;

  return (
    <section
      id="legal-review"
      aria-labelledby="legal-review-heading"
      className={`mt-10 ${CARD}`}
    >
      <h2 id="legal-review-heading" className="text-h3">
        {t("heading")}
      </h2>
      <p className="mt-2 max-w-3xl text-ink-muted">
        {canRecord ? t("leadRecord") : t("leadRead")}
      </p>
      {notice ? (
        <div className="mt-6">
          <EditorNotice
            key={notice.key}
            tone={notice.done ? "success" : "danger"}
            label={notice.done ? t("done") : t("problem")}
            message={t(`notices.${notice.reason}`, {
              page: t(`pages.${notice.page}`),
            })}
          />
        </div>
      ) : null}
      <ul className="mt-6 flex flex-col gap-6">
        {reviews.map((each) => (
          <li
            key={each.page}
            className="border-t-2 border-border pt-6 first:border-t-0 first:pt-0"
          >
            <PageReview
              summary={each}
              canRecord={canRecord}
              t={t}
              date={(at) => format.dateTime(at, "long")}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function PageReview({
  summary: { page, shown, review, draft },
  canRecord,
  t,
  date,
}: {
  summary: LegalReviewSummary;
  canRecord: boolean;
  t: Awaited<ReturnType<typeof getTranslations<"adminCms.review">>>;
  date: (at: Date) => string;
}) {
  const name = t(`pages.${page}`);
  return (
    <>
      <h3 className="text-lead font-bold text-ink">{name}</h3>
      <ReviewText
        page={page}
        text={shown}
        review={review}
        canRecord={canRecord}
        t={t}
        date={date}
      />
      {draft ? (
        <div className="mt-4">
          <ReviewText
            page={page}
            text={draft.text}
            review={draft.review}
            canRecord={canRecord}
            t={t}
            date={date}
          />
        </div>
      ) : null}
    </>
  );
}

function ReviewText({
  page,
  text,
  review,
  canRecord,
  t,
  date,
}: {
  page: LegalReviewSummary["page"];
  text: LegalReviewSummary["shown"];
  review: LegalReviewSummary["review"];
  canRecord: boolean;
  t: Awaited<ReturnType<typeof getTranslations<"adminCms.review">>>;
  date: (at: Date) => string;
}) {
  const name = t(`pages.${page}`);
  const isDraft = text !== null && "draft" in text.label;
  const label = !text
    ? t("notPublished")
    : "version" in text.label
      ? t("version", { version: text.label.version })
      : "updated" in text.label
        ? text.label.updated
        : t("draft");
  const formLabel = { page: name, text: label };
  return (
    <>
      <p className="mt-1 text-ink">
        {isDraft ? t("draftStatus") : t("shows", { text: label })}{" "}
        {review
          ? t("reviewed", {
              date: date(review.approvedAt),
              name: review.approvedBy?.name ?? t("someone"),
            })
          : t("unreviewed")}
      </p>
      {review ? (
        <p className="mt-1 text-sm text-ink-muted wrap-anywhere">
          {t("reference", { reference: review.reference })}
        </p>
      ) : null}
      {canRecord && text ? (
        review ? (
          <form
            action={withdrawLegalReviewAction}
            aria-label={t("withdraw", formLabel)}
            className="mt-4"
          >
            <input type="hidden" name="page" value={page} />
            <input type="hidden" name="versionRef" value={text.ref} />
            <SubmitButton variant="secondary" pendingLabel={t("withdrawing")}>
              {t("withdraw", formLabel)}
            </SubmitButton>
          </form>
        ) : (
          <form
            action={recordLegalReviewAction}
            aria-label={t("recordForm", formLabel)}
            className="mt-4 flex max-w-xl flex-col gap-4"
          >
            <input type="hidden" name="page" value={page} />
            <input type="hidden" name="versionRef" value={text.ref} />
            <TextField
              id={`review-reference-${page}-${isDraft ? "draft" : "current"}`}
              name="reference"
              label={t("referenceLabel", formLabel)}
              hint={t("referenceHint", { text: label })}
              required
              maxLength={300}
            />
            <div>
              <SubmitButton pendingLabel={t("recording")}>
                {t("record")}
              </SubmitButton>
            </div>
          </form>
        )
      ) : null}
    </>
  );
}
