import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Role } from "@/server/access/domain/roles";
import type { Actor } from "@/server/actor";
import { auditLog, legalReview } from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

import type { LegalReviewPage } from "./domain/legal-review";

// #370 (was #371): each policy page and the refunds page say they have not
// yet been reviewed by a lawyer, until a super admin, after Step-up,
// records the lawyer's approval of the exact text the page shows. A new
// version is a new text, so the line comes back by itself.

const global = { type: "global" } as const;
const REFERENCE = "https://github.com/example/issues/392#issuecomment-1";

function legalBody(paragraph: string) {
  return {
    short: [["Short words."]],
    sections: [{ id: "about", title: "About", blocks: [{ p: [paragraph] }] }],
  };
}

async function holding(h: Harness, ...roles: Role[]) {
  const account = await h.seed.member();
  for (const role of roles)
    await h.seed.grant(account, { role, scope: global });
  return h.signIn(account);
}

/** Publishes `words` as the next version of a page, as its publisher would. */
async function publishPage(
  h: Harness,
  key: "legal_privacy" | "legal_safeguarding",
  words: string
) {
  const editor = await holding(h, "content_manager", "super_admin");
  const saved = await h.as(editor).saveDraft({ key, body: legalBody(words) });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const first = await h
    .as(editor)
    .publishRevision({ revisionId: saved.revisionId });
  const published =
    !first.ok && first.error === "confirmation_required"
      ? await h.as(editor).publishRevision({
          revisionId: saved.revisionId,
          confirmVersion: first.version,
        })
      : first;
  if (!published.ok) throw new Error(JSON.stringify(published));
  h.cookies.clear();
}

/** The text a page shows now, as staff see it in the review list. */
async function shownText(h: Harness, actor: Actor, page: LegalReviewPage) {
  const pages = await h.as(actor).listLegalReviews();
  const found = pages.find((each) => each.page === page);
  if (!found) throw new Error(`No ${page}`);
  return found;
}

async function reviewed(h: Harness, page: LegalReviewPage) {
  const answer = await h.as(h.visitor()).isLegalPageReviewed({ page });
  if (!answer.ok) throw new Error(JSON.stringify(answer));
  return answer.reviewed;
}

async function superAdmin(h: Harness) {
  return h.signIn(await h.seed.superAdmin());
}

describe("recording a legal review", () => {
  it("clears the line on that page only, with an audit entry naming the page, version and where the approval is", async () => {
    const h = await createHarness();
    await publishPage(h, "legal_privacy", "Privacy words.");
    await publishPage(h, "legal_safeguarding", "Safeguarding words.");
    const admin = await superAdmin(h);
    const { shown } = await shownText(h, admin, "privacy");
    expect(shown?.label).toEqual({ version: 1 });

    const result = await h.as(admin).recordLegalReview({
      page: "privacy",
      versionRef: shown?.ref ?? "",
      reference: REFERENCE,
    });

    expect(result).toEqual({ ok: true });
    expect(await reviewed(h, "privacy")).toBe(true);
    for (const page of [
      "terms",
      "safeguarding",
      "childProtection",
      "refunds",
    ] as const) {
      expect(await reviewed(h, page), page).toBe(false);
    }
    const [entry] = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "legal_review.recorded"));
    expect(entry).toMatchObject({
      actorRole: "super_admin",
      entityType: "legal_review",
      after: {
        page: "privacy",
        versionRef: shown?.ref,
        version: 1,
        reference: REFERENCE,
      },
    });
    expect(await shownText(h, admin, "privacy")).toMatchObject({
      review: { reference: REFERENCE, approvedAt: h.clock.now() },
    });
  });

  it("brings the line back when a new version is published", async () => {
    const h = await createHarness();
    await publishPage(h, "legal_privacy", "Reviewed words.");
    const admin = await superAdmin(h);
    const { shown } = await shownText(h, admin, "privacy");
    await h.as(admin).recordLegalReview({
      page: "privacy",
      versionRef: shown?.ref ?? "",
      reference: REFERENCE,
    });
    h.cookies.clear();

    await publishPage(h, "legal_privacy", "Revised, unreviewed words.");

    expect(await reviewed(h, "privacy")).toBe(false);
  });

  it("refuses a version the page no longer shows, and one never published", async () => {
    const h = await createHarness();
    await publishPage(h, "legal_privacy", "Old words.");
    const admin = await superAdmin(h);
    const { shown: old } = await shownText(h, admin, "privacy");
    h.cookies.clear();
    await publishPage(h, "legal_privacy", "New words.");
    const again = await superAdmin(h);

    expect(
      await h.as(again).recordLegalReview({
        page: "privacy",
        versionRef: old?.ref ?? "",
        reference: REFERENCE,
      })
    ).toEqual({ ok: false, error: "not_shown" });
    expect(
      await h.as(again).recordLegalReview({
        page: "terms",
        versionRef: "revision:01938a00-0000-7000-8000-000000000e11",
        reference: REFERENCE,
      })
    ).toEqual({ ok: false, error: "not_shown" });
    expect(await h.db.select().from(legalReview)).toEqual([]);
  });

  it("reviews the refunds page by its words", async () => {
    const h = await createHarness();
    const admin = await superAdmin(h);
    const { shown } = await shownText(h, admin, "refunds");
    expect(shown?.ref).toMatch(/^text:[0-9a-f]{16}$/);
    expect(shown?.label).toEqual({ updated: expect.any(String) });

    await h.as(admin).recordLegalReview({
      page: "refunds",
      versionRef: shown?.ref ?? "",
      reference: REFERENCE,
    });

    expect(await reviewed(h, "refunds")).toBe(true);
  });

  it("withdraws a review, and the line comes back", async () => {
    const h = await createHarness();
    await publishPage(h, "legal_safeguarding", "Words.");
    const admin = await superAdmin(h);
    const { shown } = await shownText(h, admin, "safeguarding");
    await h.as(admin).recordLegalReview({
      page: "safeguarding",
      versionRef: shown?.ref ?? "",
      reference: REFERENCE,
    });

    expect(
      await h.as(admin).withdrawLegalReview({ page: "safeguarding" })
    ).toEqual({ ok: true });

    expect(await reviewed(h, "safeguarding")).toBe(false);
    expect(
      await h.as(admin).withdrawLegalReview({ page: "safeguarding" })
    ).toEqual({ ok: false, error: "not_reviewed" });
    const [entry] = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "legal_review.withdrawn"));
    expect(entry).toMatchObject({
      actorRole: "super_admin",
      before: { page: "safeguarding", reference: REFERENCE },
    });
  });

  it("refuses an empty or overlong reference", async () => {
    const h = await createHarness();
    const admin = await superAdmin(h);
    const { shown } = await shownText(h, admin, "refunds");
    for (const reference of ["  ", "x".repeat(301)]) {
      expect(
        await h.as(admin).recordLegalReview({
          page: "refunds",
          versionRef: shown?.ref ?? "",
          reference,
        })
      ).toMatchObject({ ok: false, error: "invalid_input" });
    }
  });
});

describe("who may record a legal review", () => {
  it("asks a super admin for a fresh Step-up, and records nothing without one", async () => {
    const h = await createHarness();
    const admin = await superAdmin(h);
    const { shown } = await shownText(h, admin, "refunds");
    h.clock.advance({ minutes: 11 });

    await expect(
      h.as(admin).recordLegalReview({
        page: "refunds",
        versionRef: shown?.ref ?? "",
        reference: REFERENCE,
      })
    ).rejects.toMatchObject({ code: "step_up_required" });
    await expect(
      h.as(admin).withdrawLegalReview({ page: "refunds" })
    ).rejects.toMatchObject({ code: "step_up_required" });
    expect(await h.db.select().from(legalReview)).toEqual([]);
  });

  it.each([
    ["a content manager", ["content_manager"]],
    ["a staff admin", ["staff_admin"]],
    ["a member", []],
  ] as const)("refuses %s", async (_who, roles) => {
    const h = await createHarness();
    const actor = await holding(h, ...roles);

    await expect(
      h.as(actor).recordLegalReview({
        page: "refunds",
        versionRef: "text:0000000000000000",
        reference: REFERENCE,
      })
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      h.as(actor).withdrawLegalReview({ page: "refunds" })
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(await h.db.select().from(legalReview)).toEqual([]);
  });

  it("lets anyone ask whether a page is reviewed", async () => {
    const h = await createHarness();
    expect(await reviewed(h, "terms")).toBe(false);
  });

  it("answers invalid_input for a page that has no review, instead of throwing", async () => {
    const h = await createHarness();
    expect(
      await h
        .as(h.visitor())
        .isLegalPageReviewed({ page: "pricing" as LegalReviewPage })
    ).toMatchObject({ ok: false, error: "invalid_input" });
  });

  it.each([
    ["a staff admin", ["staff_admin"]],
    ["a member", []],
  ] as const)("refuses %s the review list", async (_who, roles) => {
    const h = await createHarness();
    const actor = await holding(h, ...roles);
    await expect(h.as(actor).listLegalReviews()).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("refuses a visitor the review list", async () => {
    const h = await createHarness();
    await expect(
      h.as(h.visitor()).listLegalReviews()
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
