import { describe, expect, it } from "vitest";

import { createHarness } from "@/test/harness";
import { consentCompetition } from "@/server/modules/consent/testing";
import {
  confirmedChild,
  ESSAY_PDF_UPLOAD,
  submittedImage,
  typedEssay,
  VIDEO_UPLOAD,
} from "@/server/modules/entries/testing";
import { signedInWith } from "@/server/modules/judging/testing";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "@/server/modules/verification/testing";

import { galleryMediaResponse } from "./media-response";

async function publishMultiMediumFixture() {
  const h = await createHarness();
  const competition = await consentCompetition(h, {
    fee: 0n,
    disciplines: ["photography", "videography", "essay"],
  });
  const videoFamily = await confirmedChild(h, {
    competition,
    name: "Vidya Rao",
  });
  const pdfFamily = await confirmedChild(h, {
    competition,
    name: "Nikhil Sen",
  });
  const textFamily = await confirmedChild(h, {
    competition,
    name: "Ananya Das",
  });

  const videoCode = await submittedImage(h, videoFamily, VIDEO_UPLOAD);
  const pdfCode = await submittedImage(h, pdfFamily, ESSAY_PDF_UPLOAD);
  const textCode = await typedEssay(
    h,
    textFamily,
    "Water bowls in summer.\n\nKindness begins at our doorstep."
  );
  await h.drain();

  const videoEntryId = await entryIdOf(h, videoCode);
  const pdfEntryId = await entryIdOf(h, pdfCode);
  const textEntryId = await entryIdOf(h, textCode);
  await closeSubmissions(h);
  const verifier = await signedInVerifier(h);
  for (const entryId of [videoEntryId, pdfEntryId, textEntryId]) {
    expect(await h.as(verifier).verifyEntry({ entryId })).toMatchObject({
      ok: true,
    });
  }
  for (const fam of [videoFamily, pdfFamily, textFamily]) {
    expect(
      await h.as(fam.actor).giveChildConsent({
        childId: fam.childId,
        competitionId: competition.id,
        purpose: "public_display",
        documentId: competition.guardianDocuments.public_display!,
      })
    ).toMatchObject({ ok: true });
  }

  const curator = h.as(
    await signedInWith(h, {
      role: "content_manager",
      scope: { type: "global" },
    })
  );
  const publish = async (entryId: string, title: string) => {
    const picked = await curator.pickGalleryEntry({ entryId });
    if (!picked.ok) throw new Error(picked.error);
    expect(
      await curator.editGalleryItem({
        itemId: picked.itemId,
        title,
        story: "Shared with permission.",
        featured: false,
      })
    ).toMatchObject({ ok: true });
    expect(
      await curator.publishGalleryItem({ itemId: picked.itemId })
    ).toMatchObject({ ok: true });
    return picked.itemId;
  };

  return {
    h,
    competition,
    visitor: h.as(h.visitor()),
    videoFamily,
    videoItemId: await publish(videoEntryId, "Sparrow film"),
    pdfItemId: await publish(pdfEntryId, "Street dogs essay"),
    textItemId: await publish(textEntryId, "Summer water"),
  };
}

describe("galleryMediaResponse (/media/gallery/[itemId])", () => {
  it("serves video poster, 302 presigned video stream, PDF preview pages, privacy headers, and 404 on invalid or withdrawn requests", async () => {
    const {
      h,
      competition,
      visitor,
      videoFamily,
      videoItemId,
      pdfItemId,
      textItemId,
    } = await publishMultiMediumFixture();

    const checkPrivacyHeaders = (res: Response) => {
      expect(res.headers.get("Cache-Control")).toBe(
        "private, no-store, max-age=0"
      );
      expect(res.headers.get("CDN-Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    };

    // Video poster stream
    const posterRes = await galleryMediaResponse(
      visitor,
      videoItemId,
      new Request(`http://localhost/media/gallery/${videoItemId}?asset=poster`)
    );
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers.get("Content-Type")).toBe("image/jpeg");
    checkPrivacyHeaders(posterRes);

    // Video playback 302 redirect to short-lived inline presigned URL
    const videoRes = await galleryMediaResponse(
      visitor,
      videoItemId,
      new Request(`http://localhost/media/gallery/${videoItemId}?asset=video`)
    );
    expect(videoRes.status).toBe(302);
    checkPrivacyHeaders(videoRes);
    expect(videoRes.headers.get("Referrer-Policy")).toBe("no-referrer");
    const location = videoRes.headers.get("Location");
    expect(location).toBeTruthy();
    expect(await h.storage.get(location!)).toMatchObject({
      ok: true,
      contentType: "video/mp4",
      contentDisposition: `inline; filename="foa-gallery-${videoItemId}.mp4"`,
      cacheControl: "private, no-store",
    });

    // Essay PDF page 1 and page 2 previews; page 3 returns 404
    for (const page of [1, 2]) {
      const pageRes = await galleryMediaResponse(
        visitor,
        pdfItemId,
        new Request(`http://localhost/media/gallery/${pdfItemId}?page=${page}`)
      );
      expect(pageRes.status).toBe(200);
      expect(pageRes.headers.get("Content-Type")).toBe("image/jpeg");
      checkPrivacyHeaders(pageRes);
    }
    const missingPage = await galleryMediaResponse(
      visitor,
      pdfItemId,
      new Request(`http://localhost/media/gallery/${pdfItemId}?page=3`)
    );
    expect(missingPage.status).toBe(404);
    checkPrivacyHeaders(missingPage);

    // Invalid / conflicting query params & typed essay media URL return 404
    for (const url of [
      `http://localhost/media/gallery/${videoItemId}?asset=video&size=thumb`,
      `http://localhost/media/gallery/${videoItemId}?asset=other`,
      `http://localhost/media/gallery/${pdfItemId}?page=0`,
      `http://localhost/media/gallery/${pdfItemId}?page=abc`,
      `http://localhost/media/gallery/${textItemId}`,
      `http://localhost/media/gallery/${textItemId}?page=1`,
    ]) {
      const bad = await galleryMediaResponse(
        visitor,
        url.includes(pdfItemId)
          ? pdfItemId
          : url.includes(textItemId)
            ? textItemId
            : videoItemId,
        new Request(url)
      );
      expect(bad.status).toBe(404);
      checkPrivacyHeaders(bad);
    }

    // Immediate 404 after consent withdrawal (before worker drain)
    expect(
      await h.as(videoFamily.actor).withdrawChildConsent({
        childId: videoFamily.childId,
        competitionId: competition.id,
        purpose: "public_display",
      })
    ).toMatchObject({ ok: true });
    const afterWithdraw = await galleryMediaResponse(
      visitor,
      videoItemId,
      new Request(`http://localhost/media/gallery/${videoItemId}?asset=video`)
    );
    expect(afterWithdraw.status).toBe(404);
    checkPrivacyHeaders(afterWithdraw);
  });
});
