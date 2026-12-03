import { and, asc, count, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { LEGAL_DOCS } from "@/content/legal";
import type { Actor } from "@/server/actor";
import {
  auditLog,
  cmsDocument,
  cmsRevision,
  consentDocument,
} from "@/server/db/schema";
import { toConsentDocumentBody } from "@/server/modules/consent/domain/document-body";
import type { ConsentPurpose } from "@/server/modules/consent/domain/purposes";
import { createHarness, type Harness } from "@/test/harness";

import type { CmsDocumentKey } from "./domain/documents";

const global = { type: "global" } as const;

function legalBody(paragraph: string) {
  return {
    short: [["The short version."]],
    sections: [
      {
        id: "who-we-are",
        title: "Who we are",
        blocks: [{ p: [paragraph] }],
      },
    ],
  };
}

/**
 * A content manager who is also a super admin, so they also publish the
 * privacy notice and terms (#370: super admin, Step-up, confirmed).
 */
async function contentManager(h: Harness) {
  const account = await h.seed.member({ name: "Chitra Content" });
  await h.seed.grant(account, { role: "content_manager", scope: global });
  await h.seed.grant(account, { role: "super_admin", scope: global });
  return { account, actor: await h.signIn(account) };
}

/**
 * Publishes as the editor does: the Version the first refusal names,
 * confirmed (the actor signed in within the Step-up window).
 */
async function publishConfirmed(
  h: Harness,
  actor: Actor,
  revisionId: string,
  key: CmsDocumentKey
) {
  const first = await h.as(actor).publishRevision({ revisionId });
  if (first.ok || first.error !== "confirmation_required") return first;
  const page = key === "legal_privacy" ? "privacy" : "terms";
  const status = (await h.as(actor).listLegalReviews()).find(
    (each) => each.page === page
  );
  if (!status?.draft) throw new Error("Missing consent draft");
  const review = await h.as(actor).recordLegalReview({
    page,
    versionRef: status.draft.text.ref,
    reference: "Synthetic counsel approval",
  });
  if (!review.ok) throw new Error("Could not record test approval");
  return h
    .as(actor)
    .publishRevision({ revisionId, confirmVersion: first.version });
}

async function publish(
  h: Harness,
  actor: Actor,
  key: CmsDocumentKey,
  body: unknown
) {
  const saved = await h.as(actor).saveDraft({ key, body });
  if (!saved.ok) throw new Error(`Could not save: ${JSON.stringify(saved)}`);
  const published = await publishConfirmed(h, actor, saved.revisionId, key);
  if (!published.ok) throw new Error("Could not publish");
  return { revisionId: saved.revisionId, ...published };
}

async function consentVersions(h: Harness, purpose: ConsentPurpose) {
  return h.db
    .select({
      version: consentDocument.version,
      title: consentDocument.title,
      body: consentDocument.body,
      legalRevisionId: consentDocument.legalRevisionId,
      publishedAt: consentDocument.publishedAt,
      publishedByUserId: consentDocument.publishedByUserId,
    })
    .from(consentDocument)
    .where(eq(consentDocument.purpose, purpose))
    .orderBy(asc(consentDocument.version));
}

describe("publishing a legal page", () => {
  it("publishes the next privacy notice with the same text, linked to the revision", async () => {
    const h = await createHarness();
    const { account, actor } = await contentManager(h);
    const v1 = await publish(h, actor, "legal_privacy", legalBody("One."));
    h.clock.advance({ days: 2 });
    // Two days on, she signs in again: Step-up lasts 10 minutes.
    h.cookies.clear();
    const later = await h.signIn(account);

    const v2 = await publish(h, later, "legal_privacy", legalBody("Two."));

    expect(await consentVersions(h, "privacy_notice")).toEqual([
      expect.objectContaining({
        version: 1,
        title: "Privacy policy",
        body: legalBody("One."),
        legalRevisionId: v1.revisionId,
      }),
      {
        version: 2,
        title: "Privacy policy",
        body: legalBody("Two."),
        legalRevisionId: v2.revisionId,
        publishedAt: h.clock.now(),
        publishedByUserId: account.id,
      },
    ]);
    expect(
      await h.as(h.visitor()).currentLegalVersion({ key: "legal_privacy" })
    ).toEqual({ version: 2, publishedAt: h.clock.now() });
    expect(v2.tags).toEqual([
      "cms:legal_privacy",
      "consent-document:privacy_notice",
    ]);
  });

  it("publishes the next terms with the title the last version had", async () => {
    const h = await createHarness();
    await h.seed.preview();
    const { actor } = await contentManager(h);

    const published = await publish(h, actor, "legal_terms", legalBody("New."));

    expect(published.version).toBe(2);
    expect(published.tags).toEqual([
      "cms:legal_terms",
      "consent-document:terms",
    ]);
    expect(await consentVersions(h, "terms")).toEqual([
      expect.objectContaining({ version: 1, legalRevisionId: null }),
      expect.objectContaining({
        version: 2,
        title: "Terms of use",
        body: legalBody("New."),
        legalRevisionId: published.revisionId,
      }),
    ]);
  });

  it("audits the consent document it publishes", async () => {
    const h = await createHarness();
    const { actor } = await contentManager(h);

    const published = await publish(h, actor, "legal_terms", legalBody("T."));

    const entries = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "consent_document.published"));
    expect(entries).toEqual([
      expect.objectContaining({
        actorRole: "super_admin",
        entityType: "consent_document",
        before: null,
        after: {
          documentId: entries[0]?.entityId,
          purpose: "terms",
          version: 1,
          legalRevisionId: published.revisionId,
        },
      }),
    ]);
  });

  it("publishes no consent document for the safeguarding and child protection pages", async () => {
    const h = await createHarness();
    const { actor } = await contentManager(h);

    const safeguarding = await publish(
      h,
      actor,
      "legal_safeguarding",
      legalBody("S.")
    );
    await publish(h, actor, "legal_child_protection", legalBody("C."));

    expect(safeguarding.tags).toEqual(["cms:legal_safeguarding"]);
    const [documents] = await h.db.select({ n: count() }).from(consentDocument);
    expect(documents?.n).toBe(0);
  });

  it("strips unsafe markup from a stored draft before it becomes the privacy notice", async () => {
    const h = await createHarness();
    const { actor } = await contentManager(h);
    const now = h.clock.now();
    // Written straight to the table, as a bad import or an old row would be.
    await h.db.insert(cmsDocument).values({
      id: "01938a00-0000-7000-8000-000000000d11",
      key: "legal_privacy",
      kind: "legal",
      createdAt: now,
    });
    await h.db.insert(cmsRevision).values({
      id: "01938a00-0000-7000-8000-000000000e11",
      documentId: "01938a00-0000-7000-8000-000000000d11",
      body: legalBody("Hello <script>alert(1)</script>world"),
      status: "draft",
      createdAt: now,
      updatedAt: now,
    });

    const published = await publishConfirmed(
      h,
      actor,
      "01938a00-0000-7000-8000-000000000e11",
      "legal_privacy"
    );

    expect(published.ok).toBe(true);
    const [notice] = await consentVersions(h, "privacy_notice");
    expect(notice?.legalRevisionId).toBe(
      "01938a00-0000-7000-8000-000000000e11"
    );
    expect(JSON.stringify(notice?.body)).not.toMatch(/<script|<\/script/);
    expect(JSON.stringify(notice?.body)).toMatch(/Hello/);
  });

  it("has no current version before the first publish", async () => {
    const h = await createHarness();

    expect(
      await h.as(h.visitor()).currentLegalVersion({ key: "legal_terms" })
    ).toBeNull();
  });
});

describe("the privacy notice and the terms consent documents", () => {
  it("are published only by publishing their page: staff and super admins are refused, and nothing is written", async () => {
    const h = await createHarness();
    const { actor: manager } = await contentManager(h);
    const privacy = await publish(h, manager, "legal_privacy", legalBody("P."));
    const admin = await h.seed.member({ name: "Sunita Staff" });
    await h.seed.grant(admin, { role: "staff_admin", scope: global });
    const staff = await h.signIn(admin);
    const superAdmin = await h.signIn(await h.seed.superAdmin());
    const auditBefore = await h.db.select().from(auditLog);
    const otherText = "## Something else\n\nText that is not the privacy page.";

    for (const actor of [staff, superAdmin]) {
      for (const purpose of ["privacy_notice", "terms"] as const) {
        expect(
          await h.as(actor).publishConsentDocument({
            purpose,
            title: "Privacy policy",
            source: otherText,
          }),
          purpose
        ).toEqual({ ok: false, error: "published_by_cms" });
        expect(
          await h.as(actor).previewConsentDocument({
            purpose,
            source: otherText,
          }),
          purpose
        ).toEqual({ ok: false, error: "published_by_cms" });
      }
    }

    // The privacy notice is still the page's text, linked to its revision.
    expect(await consentVersions(h, "privacy_notice")).toEqual([
      expect.objectContaining({
        version: 1,
        body: legalBody("P."),
        legalRevisionId: privacy.revisionId,
      }),
    ]);
    expect(await consentVersions(h, "terms")).toEqual([]);
    expect(await h.db.select().from(auditLog)).toEqual(auditBefore);
  });
});

describe("publishing the messages consent", () => {
  it("records the privacy page revision it rests on", async () => {
    const h = await createHarness();
    const { actor: manager } = await contentManager(h);
    const privacy = await publish(h, manager, "legal_privacy", legalBody("P."));
    const admin = await h.seed.member({ name: "Sunita Staff" });
    await h.seed.grant(admin, { role: "staff_admin", scope: global });
    const staff = await h.signIn(admin);

    const published = await h.as(staff).publishConsentDocument({
      purpose: "messages",
      title: "Messages from Friends of Animals",
      source: "## Messages\n\nWe send news about competitions.",
    });

    expect(published).toMatchObject({ ok: true, version: 1 });
    expect(await consentVersions(h, "messages")).toEqual([
      expect.objectContaining({ legalRevisionId: privacy.revisionId }),
    ]);
  });

  it("records no revision while the privacy page has none", async () => {
    const h = await createHarness();
    const admin = await h.seed.member();
    await h.seed.grant(admin, { role: "staff_admin", scope: global });
    const staff = await h.signIn(admin);

    await h.as(staff).publishConsentDocument({
      purpose: "messages",
      title: "Messages",
      source: "## Messages\n\nWe send news.",
    });

    expect(await consentVersions(h, "messages")).toEqual([
      expect.objectContaining({ legalRevisionId: null }),
    ]);
  });
});

describe("publishing a competition's terms", () => {
  it("records no page revision: they rest on no policy page, not even the terms of use", async () => {
    const h = await createHarness();
    const { actor: manager } = await contentManager(h);
    await publish(h, manager, "legal_terms", legalBody("T."));
    await publish(h, manager, "legal_privacy", legalBody("P."));
    const admin = await h.seed.member({ name: "Sunita Staff" });
    await h.seed.grant(admin, { role: "staff_admin", scope: global });
    const staff = await h.signIn(admin);

    const published = await h.as(staff).publishConsentDocument({
      purpose: "competition_terms",
      title: "Competition terms",
      source: "## Entering\n\nOne artwork per child.",
    });

    expect(published).toMatchObject({ ok: true, version: 1 });
    expect(await consentVersions(h, "competition_terms")).toEqual([
      expect.objectContaining({
        version: 1,
        title: "Competition terms",
        legalRevisionId: null,
      }),
    ]);
  });
});

describe("the preview seed", () => {
  it("publishes the repo's text as version 1 of each legal page, once, as #64 publishes it", async () => {
    const h = await createHarness();

    await h.seed.preview();
    await h.seed.preview();

    const documents = await h.db
      .select({ key: cmsDocument.key, kind: cmsDocument.kind })
      .from(cmsDocument)
      .orderBy(asc(cmsDocument.key));
    expect(documents).toEqual([
      { key: "about", kind: "page" },
      { key: "home", kind: "home" },
      { key: "impact", kind: "impact" },
      { key: "legal_child_protection", kind: "legal" },
      { key: "legal_privacy", kind: "legal" },
      { key: "legal_safeguarding", kind: "legal" },
      { key: "legal_terms", kind: "legal" },
      { key: "site_facts", kind: "facts" },
    ]);
    const repoText = {
      legal_privacy: LEGAL_DOCS.privacy,
      legal_terms: LEGAL_DOCS.terms,
      legal_safeguarding: LEGAL_DOCS.safeguarding,
      legal_child_protection: LEGAL_DOCS.childProtection,
    };
    for (const [key, doc] of Object.entries(repoText)) {
      const revisions = await h.db
        .select({
          status: cmsRevision.status,
          version: cmsRevision.version,
          body: cmsRevision.body,
        })
        .from(cmsRevision)
        .innerJoin(cmsDocument, eq(cmsDocument.id, cmsRevision.documentId))
        .where(and(eq(cmsDocument.key, key)));
      expect(revisions, key).toEqual([
        {
          status: "published",
          version: 1,
          // Every clause keeps its words and facts, as in #64's seeded
          // privacy notice and terms: a revision holds no clauses.
          body: toConsentDocumentBody(doc),
        },
      ]);
    }
  });
});
