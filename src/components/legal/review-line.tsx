import { TriangleAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { draftMode } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { errorSummaryForLogs } from "@/server/errors";
import { loadLegalPageReviewed } from "@/server/modules/cms/cached";
import type { LegalReviewPage } from "@/server/modules/cms/domain/legal-review";

/**
 * "Draft: this page has not yet been reviewed by a lawyer" (#370), until a
 * super admin records the lawyer's approval of the text the page shows.
 * Decided at request time. The static shell shows the line, and so do a
 * failed read and a Draft preview: a fault never hides it.
 */
export function LegalReviewLine({ page }: { page: LegalReviewPage }) {
  return (
    <Suspense fallback={<UnreviewedLine />}>
      <ReviewedOrLine page={page} />
    </Suspense>
  );
}

async function ReviewedOrLine({ page }: { page: LegalReviewPage }) {
  await connection();
  return (await isReviewed(page)) ? null : <UnreviewedLine />;
}

async function isReviewed(page: LegalReviewPage): Promise<boolean> {
  try {
    if ((await draftMode()).isEnabled) return false;
    return await loadLegalPageReviewed(page);
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Legal review: could not read ${page}: ${errorSummaryForLogs(error)}`
    );
    return false;
  }
}

export async function UnreviewedLine() {
  const t = await getTranslations("legal.common.unreviewed");
  return (
    <p
      data-legal-review="unreviewed"
      className="mt-5 flex max-w-3xl items-start gap-2.5 rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-ink"
    >
      <TriangleAlert
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 text-warning"
      />
      <span className="min-w-0">
        <strong className="font-semibold">{t("label")}:</strong> {t("body")}
      </span>
    </p>
  );
}
