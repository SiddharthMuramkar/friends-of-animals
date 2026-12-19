import { describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/messages";
import { GALLERY_MEDIA_KINDS } from "@/server/db/schema";
import { DISCIPLINES } from "@/server/modules/competitions/domain/vocabulary";
import type { PublicGalleryItem } from "@/server/modules/gallery";
import { renderHtml, visibleText } from "@/test/render";

import { ArtworkCards, ArtworkDetails } from "./_artwork";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

type ImageGalleryItem = Extract<PublicGalleryItem, { mediaKind: "image" }>;

function sampleItem(
  overrides: Partial<ImageGalleryItem> = {}
): ImageGalleryItem {
  return {
    itemId: "01938a00-0000-7000-8000-000000099001",
    mediaKind: "image",
    title: "A refuge for birds",
    story: "Clean water and shade for every bird.",
    competition: {
      name: "Art for kindness",
      slug: "art-for-kindness",
    },
    category: "13–17",
    discipline: "painting",
    recognition: null,
    credit: {
      name: "Asha K.",
    },
    image: {
      url: "/media/gallery/01938a00-0000-7000-8000-000000099001",
      thumbnailUrl:
        "/media/gallery/01938a00-0000-7000-8000-000000099001?size=thumb",
      width: 1200,
      height: 900,
      sampleIllustration: false,
    },
    ...overrides,
  };
}

function sampleVideoItem(): Extract<PublicGalleryItem, { mediaKind: "video" }> {
  return {
    itemId: "01938a00-0000-7000-8000-000000099010",
    mediaKind: "video",
    title: "Morning sparrows",
    story: "A short film from our balcony.",
    competition: { name: "Art for kindness", slug: "art-for-kindness" },
    category: "13–17",
    discipline: "videography",
    recognition: { kind: "outcome", value: "winner" },
    credit: { name: "Isha D.", city: "Pune", country: "IN" },
    video: {
      url: "/media/gallery/01938a00-0000-7000-8000-000000099010?asset=video",
      posterUrl:
        "/media/gallery/01938a00-0000-7000-8000-000000099010?asset=poster",
      width: 1280,
      height: 720,
      posterWidth: 640,
      posterHeight: 360,
      durationMs: 40_000,
    },
  };
}

function sampleEssayPdfItem(): Extract<
  PublicGalleryItem,
  { mediaKind: "essay_pdf" }
> {
  return {
    itemId: "01938a00-0000-7000-8000-000000099011",
    mediaKind: "essay_pdf",
    title: "Care for street puppies",
    story: "Written with my classmates.",
    competition: { name: "Art for kindness", slug: "art-for-kindness" },
    category: "13–17",
    discipline: "essay",
    recognition: null,
    credit: { name: "Rohan D." },
    essayPdf: {
      pageCount: 2,
      pages: [
        {
          page: 1,
          url: "/media/gallery/01938a00-0000-7000-8000-000000099011?page=1",
          width: 1000,
          height: 1400,
        },
        {
          page: 2,
          url: "/media/gallery/01938a00-0000-7000-8000-000000099011?page=2",
          width: 1000,
          height: 1400,
        },
      ],
    },
  };
}

function sampleTypedEssayItem(): Extract<
  PublicGalleryItem,
  { mediaKind: "typed_essay" }
> {
  return {
    itemId: "01938a00-0000-7000-8000-000000099012",
    mediaKind: "typed_essay",
    title: "Bowls in summer",
    story: "How our lane fills water bowls.",
    competition: { name: "Art for kindness", slug: "art-for-kindness" },
    category: "13–17",
    discipline: "essay",
    recognition: null,
    credit: { name: "Isha D.", school: "Green School" },
    typedEssay: {
      body: {
        paragraphs: [
          ["<script>alert('xss')</script> We leave earthen bowls outside."],
          ["Every morning a stray dog named <Bruno> drinks here.", "Line two."],
        ],
      },
      excerpt: "<script>alert('xss')</script> We leave earthen bowls outside.",
    },
  };
}

describe("ArtworkDetails and ArtworkCards", () => {
  it("renders the translated discipline alongside competition and age category", async () => {
    const html = await renderHtml(
      <ArtworkDetails item={sampleItem({ discipline: "photography" })} />
    );
    const text = visibleText(html);

    expect(text).toContain("Art for kindness");
    expect(text).toContain("Photography");
    expect(text).not.toContain("photography");
    expect(text).toContain("Age category: 13–17");
  });

  it("renders formatted country with city and school when present, and omits unconsented fields", async () => {
    const withAll = visibleText(
      await renderHtml(
        <ArtworkDetails
          item={sampleItem({
            credit: {
              name: "Meera Nair",
              school: "City Art College",
              city: "London",
              country: "GB",
            },
          })}
        />
      )
    );
    expect(withAll).toContain("By Meera Nair");
    expect(withAll).toContain("City Art College · London, United Kingdom");

    const countryOnly = visibleText(
      await renderHtml(
        <ArtworkDetails
          item={sampleItem({
            credit: {
              name: "Isha D.",
              country: "IN",
            },
          })}
        />
      )
    );
    expect(countryOnly).toContain("By Isha D.");
    expect(countryOnly).toContain("India");

    const nameOnly = visibleText(
      await renderHtml(
        <ArtworkDetails
          item={sampleItem({
            credit: {
              name: "Rohan D.",
            },
          })}
        />
      )
    );
    expect(nameOnly).toContain("By Rohan D.");
    expect(nameOnly).not.toContain("India");
  });

  it("renders native HTML5 video with poster, controls, preload=metadata, duration, and child-safe credit", async () => {
    const html = await renderHtml(
      <ArtworkDetails item={sampleVideoItem()} mode="detail" />
    );
    const text = visibleText(html);

    expect(html).toContain("<video");
    expect(html).toContain("controls");
    expect(html).toContain('preload="metadata"');
    expect(html).toContain(
      'poster="/media/gallery/01938a00-0000-7000-8000-000000099010?asset=poster"'
    );
    expect(html).toContain(
      'src="/media/gallery/01938a00-0000-7000-8000-000000099010?asset=video"'
    );
    expect(html).toContain('type="video/mp4"');
    expect(html).toContain('aria-label="Video: Morning sparrows"');
    expect(text).toContain("By Isha D.");
    expect(text).toContain("Pune, India");
    expect(text).toContain("Duration: 0:40");
  });

  it("renders essay PDF first page preview on cards and all rendered pages on detail without iframe/object", async () => {
    const cardHtml = await renderHtml(
      <ArtworkDetails item={sampleEssayPdfItem()} mode="card" />
    );
    expect(cardHtml).toContain("?page=1");
    expect(cardHtml).not.toContain("?page=2");
    expect(cardHtml).not.toContain("<iframe");
    expect(cardHtml).not.toContain("<object");
    expect(visibleText(cardHtml)).toContain("2 pages");
    expect(visibleText(cardHtml)).toContain("By Rohan D.");

    const detailHtml = await renderHtml(
      <ArtworkDetails item={sampleEssayPdfItem()} mode="detail" />
    );
    expect(detailHtml).toContain("?page=1");
    expect(detailHtml).toContain("?page=2");
    expect(detailHtml).not.toContain("<iframe");
    expect(detailHtml).not.toContain("<object");
    expect(visibleText(detailHtml)).toContain("Page 1 of 2");
    expect(visibleText(detailHtml)).toContain("Page 2 of 2");
  });

  it("renders typed essays with strictly escaped text nodes and zero raw HTML injection", async () => {
    const cardHtml = await renderHtml(
      <ArtworkDetails item={sampleTypedEssayItem()} mode="card" />
    );
    expect(cardHtml).not.toContain("<script>");
    expect(cardHtml).toContain(
      "&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;"
    );
    expect(visibleText(cardHtml)).toContain("By Isha D.");
    expect(visibleText(cardHtml)).toContain("Green School");

    const detailHtml = await renderHtml(
      <ArtworkDetails item={sampleTypedEssayItem()} mode="detail" />
    );
    expect(detailHtml).not.toContain("<script>");
    expect(detailHtml).toContain("&lt;Bruno&gt;");
    expect(detailHtml).toContain("<br/>");
    expect(visibleText(detailHtml)).toContain("Line two.");
  });

  it("renders translated discipline and credit on gallery cards across mixed media types", async () => {
    const html = await renderHtml(
      <ArtworkCards
        items={[
          sampleItem({
            discipline: "drawing",
            credit: { name: "Isha D.", city: "Pune", country: "IN" },
          }),
          sampleVideoItem(),
          sampleEssayPdfItem(),
          sampleTypedEssayItem(),
        ]}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Drawing");
    expect(text).toContain("Pune, India");
    expect(text).toContain("Morning sparrows");
    expect(text).toContain("Care for street puppies");
    expect(text).toContain("Bowls in summer");
    expect(html).not.toContain("max-sm:snap-x");
  });

  it("uses a mobile horizontal snap-scroll strip when railOnMobile is set without changing sm+ grids", async () => {
    const html = await renderHtml(
      <ArtworkCards
        railOnMobile
        items={[
          sampleItem({ title: "A refuge for birds" }),
          sampleItem({
            itemId: "01938a00-0000-7000-8000-000000099002",
            title: "A kinder street",
          }),
        ]}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("A refuge for birds");
    expect(text).toContain("A kinder street");
    expect(html).toContain("max-sm:overflow-x-auto");
    expect(html).toContain("max-sm:snap-x");
    expect(html).toContain("sm:grid-cols-2");
    expect(html).toContain("lg:grid-cols-3");
  });

  it("provides a gallery translation label for every competition discipline and gallery media kind", () => {
    for (const discipline of DISCIPLINES) {
      expect(messages.gallery.disciplines[discipline]).toBeTruthy();
      expect(messages.gallery.disciplines[discipline]).not.toBe(discipline);
    }
    for (const mediaKind of GALLERY_MEDIA_KINDS) {
      expect(messages.gallery.mediaKinds[mediaKind]).toBeTruthy();
      expect(messages.gallery.mediaKinds[mediaKind]).not.toBe(mediaKind);
    }
  });
});
