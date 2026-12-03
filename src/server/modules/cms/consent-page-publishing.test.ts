import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Role } from "@/server/access/domain/roles";
import { auditLog, consentDocument } from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

// #370 (was #372): publishing the privacy notice or the terms also
// publishes a Consent document Version that can never change, so only a
// super admin who has just passed Step-up publishes them, and only after
// confirming the Version it creates. Content managers still write the
// Drafts, and still publish every other Content document.

const global = { type: "global" } as const;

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

async function superAdmin(h: Harness) {
  return h.signIn(await h.seed.superAdmin());
}

/** A content manager's saved Draft of `key`. */
async function draftOf(
  h: Harness,
  key: "legal_privacy" | "legal_terms" | "legal_safeguarding",
  body: unknown = legalBody("Draft words.")
) {
  const writer = await holding(h, "content_manager");
  const saved = await h.as(writer).saveDraft({ key, body });
  if (!saved.ok) throw new Error(`Could not save: ${JSON.stringify(saved)}`);
  h.cookies.clear();
  return saved.revisionId;
}

async function consentVersions(
  h: Harness,
  purpose: "privacy_notice" | "terms"
) {
  return h.db
    .select({ version: consentDocument.version })
    .from(consentDocument)
    .where(eq(consentDocument.purpose, purpose));
}

async function auditOf(h: Harness, action: string) {
  return h.db.select().from(auditLog).where(eq(auditLog.action, action));
}

describe.each([
  ["legal_privacy", "privacy_notice"],
  ["legal_terms", "terms"],
] as const)("publishing %s", (key, purpose) => {
  it("is allowed for a super admin with a fresh Step-up who confirms the Version, and publishes the Consent document", async () => {
    const h = await createHarness();
    const revisionId = await draftOf(h, key);
    const admin = await superAdmin(h);

    const result = await h
      .as(admin)
      .publishRevision({ revisionId, confirmVersion: 1 });

    expect(result).toMatchObject({ ok: true, version: 1 });
    expect(await consentVersions(h, purpose)).toEqual([{ version: 1 }]);
    const [revisionAudit] = await auditOf(h, "cms_revision.published");
    expect(revisionAudit).toMatchObject({
      actorRole: "super_admin",
      after: { documentKey: key, version: 1 },
    });
    const [documentAudit] = await auditOf(h, "consent_document.published");
    expect(documentAudit).toMatchObject({
      actorRole: "super_admin",
      after: { purpose, version: 1, legalRevisionId: revisionId },
    });
  });

  it("refuses a content manager, and publishes nothing", async () => {
    const h = await createHarness();
    const revisionId = await draftOf(h, key);
    const writer = await holding(h, "content_manager");

    await expect(
      h.as(writer).publishRevision({ revisionId, confirmVersion: 1 })
    ).rejects.toMatchObject({ code: "forbidden" });

    expect(await consentVersions(h, purpose)).toEqual([]);
    expect(await auditOf(h, "cms_revision.published")).toEqual([]);
  });

  it("refuses a super admin whose Step-up is stale, and publishes nothing", async () => {
    const h = await createHarness();
    const revisionId = await draftOf(h, key);
    const admin = await superAdmin(h);
    h.clock.advance({ minutes: 11 });

    await expect(
      h.as(admin).publishRevision({ revisionId, confirmVersion: 1 })
    ).rejects.toMatchObject({ code: "step_up_required" });

    expect(await consentVersions(h, purpose)).toEqual([]);
  });

  it.each([
    ["no confirmation", undefined],
    ["a confirmation of another Version", 2],
  ])(
    "refuses %s, naming the Version it would create",
    async (_case, confirmVersion) => {
      const h = await createHarness();
      const revisionId = await draftOf(h, key);
      const admin = await superAdmin(h);

      const result = await h
        .as(admin)
        .publishRevision({ revisionId, confirmVersion });

      expect(result).toEqual({
        ok: false,
        error: "confirmation_required",
        version: 1,
      });
      expect(await consentVersions(h, purpose)).toEqual([]);
      expect(await auditOf(h, "cms_revision.published")).toEqual([]);
    }
  );
});

describe("other Content documents", () => {
  it.each(["legal_safeguarding", "legal_child_protection"] as const)(
    "%s still publishes by a content manager, with no confirmation",
    async (key) => {
      const h = await createHarness();
      const writer = await holding(h, "content_manager");
      const saved = await h
        .as(writer)
        .saveDraft({ key, body: legalBody("Safeguarding words.") });
      if (!saved.ok) throw new Error(JSON.stringify(saved));

      const result = await h
        .as(writer)
        .publishRevision({ revisionId: saved.revisionId });

      expect(result).toMatchObject({ ok: true, version: 1 });
    }
  );

  it("a super admin can read the privacy Draft, but can't save one", async () => {
    const h = await createHarness();
    await draftOf(h, "legal_privacy", legalBody("Words to review."));
    const admin = await superAdmin(h);

    const draft = await h
      .as(admin)
      .getDraftForPreview({ key: "legal_privacy" });

    expect(draft?.body).toEqual(legalBody("Words to review."));
    await expect(
      h.as(admin).saveDraft({ key: "legal_privacy", body: legalBody("x") })
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a super admin can't publish a Content document that isn't the privacy notice or terms", async () => {
    const h = await createHarness();
    const revisionId = await draftOf(h, "legal_safeguarding");
    const admin = await superAdmin(h);

    await expect(
      h.as(admin).publishRevision({ revisionId })
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(await auditOf(h, "cms_revision.published")).toEqual([]);
  });
});
