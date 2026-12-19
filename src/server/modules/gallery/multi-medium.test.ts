import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import {
  auditLog,
  fileAsset,
  fileDerivative,
  galleryItem,
  galleryPurge,
  participantProfile,
} from "@/server/db/schema";
import { createHarness } from "@/test/harness";
import { consentCompetition } from "../consent/testing";
import {
  confirmedChild,
  ESSAY_PDF_UPLOAD,
  submittedImage,
  typedEssay,
  VIDEO_UPLOAD,
} from "../entries/testing";
import { signedInWith } from "../judging/testing";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "../verification/testing";

describe("multi-medium public /gallery (image, video, essay PDF, typed essay)", () => {
  it("curates, reviews, filters, serves, guards social-export, and purges all four media types consistently", async () => {
    const h = await createHarness();
    const competition = await consentCompetition(h, {
      fee: 0n,
      disciplines: ["photography", "videography", "essay"],
    });

    const imageFam = await confirmedChild(h, {
      competition,
      name: "Kavita Desai",
    });
    const videoFam = await confirmedChild(h, {
      competition,
      name: "Meera Nair",
    });
    const pdfFam = await confirmedChild(h, {
      competition,
      name: "Rohan Iyer",
    });
    const typedFam = await confirmedChild(h, {
      competition,
      name: "Priya Sen",
    });

    const imageCode = await submittedImage(h, imageFam);
    const videoCode = await submittedImage(h, videoFam, VIDEO_UPLOAD);
    const pdfCode = await submittedImage(h, pdfFam, ESSAY_PDF_UPLOAD);
    const typedCode = await typedEssay(
      h,
      typedFam,
      "<script>alert(1)</script> Water bowls on our street.\n\nMy phone is 9999999999 and we care for strays."
    );
    await h.drain();

    const imageEntryId = await entryIdOf(h, imageCode);
    const videoEntryId = await entryIdOf(h, videoCode);
    const pdfEntryId = await entryIdOf(h, pdfCode);
    const typedEntryId = await entryIdOf(h, typedCode);
    await closeSubmissions(h);

    const verifier = await signedInVerifier(h);
    for (const entryId of [
      imageEntryId,
      videoEntryId,
      pdfEntryId,
      typedEntryId,
    ]) {
      expect(await h.as(verifier).verifyEntry({ entryId })).toMatchObject({
        ok: true,
      });
    }

    const curator = h.as(
      await signedInWith(h, {
        role: "content_manager",
        scope: { type: "global" },
      })
    );
    const visitor = h.as(h.visitor());

    // Without public_display consent, none of the four media types can be picked.
    for (const entryId of [
      imageEntryId,
      videoEntryId,
      pdfEntryId,
      typedEntryId,
    ]) {
      expect(await curator.pickGalleryEntry({ entryId })).toEqual({
        ok: false,
        error: "no_public_display_consent",
      });
    }

    // Grant public_display + social_media on all four (social_media lets us verify non-image guard!).
    for (const fam of [imageFam, videoFam, pdfFam, typedFam]) {
      await h.db
        .update(participantProfile)
        .set({ schoolName: "Harmony School", city: "Pune" })
        .where(eq(participantProfile.id, fam.childId));
      for (const purpose of [
        "public_display",
        "social_media",
        "display_city",
      ] as const) {
        expect(
          await h.as(fam.actor).giveChildConsent({
            childId: fam.childId,
            competitionId: competition.id,
            purpose,
            documentId:
              purpose === "social_media"
                ? competition.guardianDocuments.social_media!
                : competition.guardianDocuments.public_display!,
          })
        ).toMatchObject({ ok: true });
      }
    }

    const candidates = await curator.listGalleryCandidates({
      competitionId: competition.id,
    });
    expect(candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entryId: imageEntryId,
          eligible: true,
          mediaKind: "image",
        }),
        expect.objectContaining({
          entryId: videoEntryId,
          eligible: true,
          mediaKind: "video",
        }),
        expect.objectContaining({
          entryId: pdfEntryId,
          eligible: true,
          mediaKind: "essay_pdf",
        }),
        expect.objectContaining({
          entryId: typedEntryId,
          eligible: true,
          mediaKind: "typed_essay",
        }),
      ])
    );

    const imagePick = await curator.pickGalleryEntry({ entryId: imageEntryId });
    const videoPick = await curator.pickGalleryEntry({ entryId: videoEntryId });
    const pdfPick = await curator.pickGalleryEntry({ entryId: pdfEntryId });
    const typedPick = await curator.pickGalleryEntry({ entryId: typedEntryId });
    if (!imagePick.ok || !videoPick.ok || !pdfPick.ok || !typedPick.ok) {
      throw new Error("Expected all 4 picks to succeed");
    }
    expect(imagePick.mediaKind).toBe("image");
    expect(videoPick.mediaKind).toBe("video");
    expect(videoPick.stamp).toBe("ready");
    expect(pdfPick.mediaKind).toBe("essay_pdf");
    expect(pdfPick.stamp).toBe("ready");
    expect(typedPick.mediaKind).toBe("typed_essay");
    expect(typedPick.stamp).toBe("ready");

    // Verify typed_essay row stores fileId=null and non-empty essayExcerpt.
    const [typedRow] = await h.db
      .select()
      .from(galleryItem)
      .where(eq(galleryItem.id, typedPick.itemId));
    expect(typedRow).toMatchObject({
      mediaKind: "typed_essay",
      fileId: null,
    });
    expect(typedRow?.essayExcerpt).toContain("Water bowls on our street.");

    // Staff redacts phone number during review of typed essay; blank excerpt is rejected.
    expect(
      await curator.editGalleryItem({
        itemId: typedPick.itemId,
        title: "Water bowls on our street",
        story: "A summer habit.",
        featured: true,
        essayExcerpt: "   ",
      })
    ).toEqual({ ok: false, error: "essay_excerpt_invalid" });

    expect(
      await curator.editGalleryItem({
        itemId: imagePick.itemId,
        title: "Tea stall dog",
        story: "Resting in shade.",
        featured: true,
      })
    ).toMatchObject({ ok: true });
    expect(
      await curator.editGalleryItem({
        itemId: videoPick.itemId,
        title: "Morning sparrows",
        story: "A short balcony film.",
        featured: true,
      })
    ).toMatchObject({ ok: true });
    expect(
      await curator.editGalleryItem({
        itemId: pdfPick.itemId,
        title: "Care for street dogs",
        story: "Two-page illustrated essay.",
        featured: false,
      })
    ).toMatchObject({ ok: true });
    expect(
      await curator.editGalleryItem({
        itemId: typedPick.itemId,
        title: "Water bowls on our street",
        story: "A summer habit.",
        featured: false,
        essayExcerpt:
          "<script>alert(1)</script> Water bowls on our street.\n\nWe care for strays every summer.",
      })
    ).toMatchObject({ ok: true });

    // Staff draft previews work for video & essay PDF before publication (never originals).
    expect(
      await curator.readGalleryDraftMedia({
        itemId: videoPick.itemId,
        asset: "poster",
      })
    ).toMatchObject({ ok: true, kind: "stream", contentType: "image/jpeg" });
    expect(
      await curator.readGalleryDraftMedia({
        itemId: videoPick.itemId,
        asset: "video",
      })
    ).toMatchObject({ ok: true, kind: "redirect", contentType: "video/mp4" });
    expect(
      await curator.readGalleryDraftMedia({
        itemId: pdfPick.itemId,
        page: 1,
      })
    ).toMatchObject({ ok: true, kind: "stream", contentType: "image/jpeg" });

    // Drain stamps for image item, then publish all four!
    await h.drain();
    for (const itemId of [
      imagePick.itemId,
      videoPick.itemId,
      pdfPick.itemId,
      typedPick.itemId,
    ]) {
      expect(await curator.publishGalleryItem({ itemId })).toMatchObject({
        ok: true,
      });
    }

    // Batched listPublicGallery matches single-item getPublicGalleryItem across all 4 types in O(1) queries.
    const querySpy = vi.spyOn(h.db.$client, "query");
    const listed = await visitor.listPublicGallery();
    const queryCount = querySpy.mock.calls.length;
    querySpy.mockRestore();

    expect(queryCount).toBeLessThanOrEqual(10);
    expect(listed.items).toHaveLength(4);
    expect(listed.facets.mediaKind).toEqual([
      "image",
      "video",
      "essay_pdf",
      "typed_essay",
    ]);
    for (const item of listed.items) {
      const single = await visitor.getPublicGalleryItem({
        itemId: item.itemId,
      });
      expect(item).toEqual(single);
      // Credit respects child-safety rules (first name + initial + opted-in city, no school).
      expect(item.credit).toEqual({
        name: "Isha D.",
        city: "Pune",
        country: "IN",
      });
    }

    // Media-kind filtering works cleanly for each kind.
    for (const mediaKind of [
      "image",
      "video",
      "essay_pdf",
      "typed_essay",
    ] as const) {
      const filtered = await visitor.listPublicGallery({ mediaKind });
      expect(filtered.items).toHaveLength(1);
      expect(filtered.items[0]?.mediaKind).toBe(mediaKind);
    }

    // Typed essay public read returns the redacted curated text (no phone number), never leaks storage keys.
    const publicTyped = await visitor.getPublicGalleryItem({
      itemId: typedPick.itemId,
    });
    expect(publicTyped?.mediaKind).toBe("typed_essay");
    if (publicTyped?.mediaKind === "typed_essay") {
      expect(publicTyped.typedEssay.body.paragraphs).toEqual([
        ["<script>alert(1)</script> Water bowls on our street."],
        ["We care for strays every summer."],
      ]);
      expect(JSON.stringify(publicTyped)).not.toContain("9999999999");
    }

    // Public JSON never leaks any private storage key.
    const allFiles = [
      ...(await h.db.select({ key: fileAsset.storageKey }).from(fileAsset)),
      ...(await h.db
        .select({ key: fileDerivative.storageKey })
        .from(fileDerivative)),
    ];
    const publicJson = JSON.stringify(listed);
    for (const file of allFiles) expect(publicJson).not.toContain(file.key);

    // Audit log never leaks raw essay text.
    const audits = await h.db.select().from(auditLog);
    expect(JSON.stringify(audits)).not.toContain("Water bowls on our street.");

    // CRITICAL: social-export MUST guard non-image gallery items as gallery_unavailable!
    expect(
      await curator.queueSocialExport({ itemId: videoPick.itemId })
    ).toEqual({ ok: false, error: "gallery_unavailable" });
    expect(await curator.queueSocialExport({ itemId: pdfPick.itemId })).toEqual(
      { ok: false, error: "gallery_unavailable" }
    );
    expect(
      await curator.queueSocialExport({ itemId: typedPick.itemId })
    ).toEqual({ ok: false, error: "gallery_unavailable" });
    // Image item still queues social export normally!
    expect(
      await curator.queueSocialExport({ itemId: imagePick.itemId })
    ).toMatchObject({ ok: true });
    expect(await curator.listSocialExportCandidates()).toEqual([]);

    // Guardian consent withdrawal removes/unpublishes video, essay PDF, and typed essay immediately + runs durable CDN purge!
    expect(
      await h.as(videoFam.actor).withdrawChildConsent({
        childId: videoFam.childId,
        competitionId: competition.id,
        purpose: "public_display",
      })
    ).toMatchObject({ ok: true });
    expect(
      await h.as(pdfFam.actor).withdrawChildConsent({
        childId: pdfFam.childId,
        competitionId: competition.id,
        purpose: "participation",
      })
    ).toMatchObject({ ok: true });
    expect(
      await h.as(typedFam.actor).withdrawChildConsent({
        childId: typedFam.childId,
        competitionId: competition.id,
        purpose: "public_display",
      })
    ).toMatchObject({ ok: true });

    // Immediate live exclusion BEFORE outbox drain!
    expect(
      await visitor.getPublicGalleryItem({ itemId: videoPick.itemId })
    ).toBeNull();
    expect(
      await visitor.readGalleryMedia({
        itemId: videoPick.itemId,
        asset: "video",
      })
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await visitor.readGalleryMedia({
        itemId: videoPick.itemId,
        asset: "poster",
      })
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await visitor.getPublicGalleryItem({ itemId: pdfPick.itemId })
    ).toBeNull();
    expect(
      await visitor.readGalleryMedia({ itemId: pdfPick.itemId, page: 1 })
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await visitor.getPublicGalleryItem({ itemId: typedPick.itemId })
    ).toBeNull();
    expect(
      (await visitor.listPublicGallery()).items.map((i) => i.itemId)
    ).toEqual([imagePick.itemId]);

    // After draining outbox: all 3 withdrawn items are unpublished with completed CDN purges.
    await h.drain();
    for (const itemId of [videoPick.itemId, pdfPick.itemId, typedPick.itemId]) {
      const [row] = await h.db
        .select()
        .from(galleryItem)
        .where(eq(galleryItem.id, itemId));
      expect(row).toMatchObject({
        status: "unpublished",
        reason: "consent_withdrawn",
      });
      const purges = await h.db
        .select()
        .from(galleryPurge)
        .where(eq(galleryPurge.itemId, itemId));
      expect(purges).toHaveLength(1);
      expect(purges[0]?.status).toBe("completed");
    }

    // Video purge covers video & poster URLs; PDF purge covers page 1 & page 2 URLs; typed essay covers detail page.
    expect(h.cdn.purges).toEqual(
      expect.arrayContaining([
        expect.arrayContaining([
          `/gallery/${videoPick.itemId}`,
          `/media/gallery/${videoPick.itemId}?asset=video`,
          `/media/gallery/${videoPick.itemId}?asset=poster`,
        ]),
        expect.arrayContaining([
          `/gallery/${pdfPick.itemId}`,
          `/media/gallery/${pdfPick.itemId}?page=1`,
          `/media/gallery/${pdfPick.itemId}?page=2`,
        ]),
        expect.arrayContaining([`/gallery/${typedPick.itemId}`]),
      ])
    );
  });
});
