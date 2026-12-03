import type { Actor } from "@/server/actor";
import type { Harness } from "./harness";

/** Publish the two synthetic documents through the same approval steps as FOA. */
export async function publishSignupLegalPages(h: Harness, superAdmin: Actor) {
  const account = await h.seed.member();
  await h.seed.grant(account, {
    role: "content_manager",
    scope: { type: "global" },
  });
  const writer = h.as(await h.signIn(account));
  const publisher = h.as(superAdmin);

  for (const [page, key] of [
    ["privacy", "legal_privacy"],
    ["terms", "legal_terms"],
  ] as const) {
    const saved = await writer.saveDraft({
      key,
      body: {
        short: [["Synthetic notice."]],
        sections: [
          {
            id: "notice",
            title: "Notice",
            blocks: [{ p: ["Synthetic notice."] }],
          },
        ],
      },
    });
    if (!saved.ok) throw new Error(`Could not save synthetic ${page} draft`);
    const draft = (await publisher.listLegalReviews()).find(
      (entry) => entry.page === page
    )?.draft;
    if (!draft) throw new Error(`Could not find synthetic ${page} draft`);
    const review = await publisher.recordLegalReview({
      page,
      versionRef: draft.text.ref,
      reference: "Synthetic counsel approval",
    });
    if (!review.ok)
      throw new Error(`Could not record synthetic ${page} approval`);
    const confirmation = await publisher.publishRevision({
      revisionId: saved.revisionId,
    });
    if (confirmation.ok || confirmation.error !== "confirmation_required") {
      throw new Error(`Expected synthetic ${page} version confirmation`);
    }
    const published = await publisher.publishRevision({
      revisionId: saved.revisionId,
      confirmVersion: confirmation.version,
    });
    if (!published.ok)
      throw new Error(`Could not publish synthetic ${page} draft`);
  }
}
