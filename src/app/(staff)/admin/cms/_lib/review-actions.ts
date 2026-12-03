"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import {
  LEGAL_REVIEW_PAGES,
  legalReviewTag,
  type LegalReviewPage,
} from "@/server/modules/cms/domain/legal-review";

import { adminCall } from "../../_lib/boundary";
import type { ReviewNoticeReason } from "./review-notice";

// The legal review forms on /admin/cms (#370). Each calls one use case,
// which authorises again (super admin, Step-up): a stale Step-up is sent
// to pass it and comes back here. The page then says what happened.

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function pageOf(formData: FormData): LegalReviewPage | null {
  const page = field(formData, "page");
  return LEGAL_REVIEW_PAGES.find((each) => each === page) ?? null;
}

function back(page: LegalReviewPage, outcome: ReviewNoticeReason): never {
  redirect(
    `${APP_ROUTES.adminCms}?review=${outcome}&page=${page}&t=${Date.now().toString(36)}#legal-review`
  );
}

async function signedInActor() {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  return actor;
}

/** Records counsel's approval of the selected text. */
export async function recordLegalReviewAction(formData: FormData) {
  const actor = await signedInActor();
  const page = pageOf(formData);
  if (!page) redirect(APP_ROUTES.adminCms);
  const result = await adminCall(
    () =>
      as(actor).recordLegalReview({
        page,
        versionRef: field(formData, "versionRef"),
        reference: field(formData, "reference"),
      }),
    APP_ROUTES.adminCms
  );
  if (!result.ok) back(page, "forbidden");
  if (!result.value.ok) {
    back(
      page,
      result.value.error === "invalid_input" ? "reference" : result.value.error
    );
  }
  updateTag(legalReviewTag(page));
  back(page, "recorded");
}

/** Withdraws counsel's approval of the selected text. */
export async function withdrawLegalReviewAction(formData: FormData) {
  const actor = await signedInActor();
  const page = pageOf(formData);
  if (!page) redirect(APP_ROUTES.adminCms);
  const result = await adminCall(
    () =>
      as(actor).withdrawLegalReview({
        page,
        versionRef: field(formData, "versionRef"),
      }),
    APP_ROUTES.adminCms
  );
  if (!result.ok) back(page, "forbidden");
  if (!result.value.ok) back(page, "not_reviewed");
  updateTag(legalReviewTag(page));
  back(page, "withdrawn");
}
