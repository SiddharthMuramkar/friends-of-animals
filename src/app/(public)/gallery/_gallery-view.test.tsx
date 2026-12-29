import { describe, expect, it, vi } from "vitest";

import type { PublicGalleryItem } from "@/server/modules/gallery";
import { renderHtml, visibleText } from "@/test/render";

import { GalleryView, type GalleryPageData } from "./_gallery-view";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));

const EMPTY_FACETS: GalleryPageData["facets"] = {
  competition: [],
  discipline: [],
  category: [],
  recognition: [],
  mediaKind: [],
};

const SAMPLE_ITEM: PublicGalleryItem = {
  itemId: "01938a00-0000-7000-8000-000000099001",
  mediaKind: "image",
  title: "A refuge for birds",
  story: "Clean water and shade for every bird.",
  competition: { name: "Art for kindness", slug: "art-for-kindness" },
  category: "13–17",
  discipline: "painting",
  recognition: { kind: "outcome", value: "winner" },
  credit: { name: "Asha K." },
  image: {
    url: "/media/gallery/01938a00-0000-7000-8000-000000099001",
    thumbnailUrl:
      "/media/gallery/01938a00-0000-7000-8000-000000099001?size=thumb",
    width: 1200,
    height: 900,
    sampleIllustration: false,
  },
};

describe("GalleryView", () => {
  it("shows a compact illustrated message and next step without filters when the gallery has no content yet", async () => {
    const html = await renderHtml(
      <GalleryView
        page={{ items: [], nextCursor: null, facets: EMPTY_FACETS }}
        filters={{}}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("The gallery opens after our first competition");
    expect(text).toContain(
      "There are no artworks to show here yet. Visit again after the next competition."
    );
    expect(text).toContain("See the competitions");
    expect(html).toContain('href="/competitions"');
    expect(html).toContain("<img");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<details");
    expect(text).not.toContain("Filter artworks");

    const staleCursorHtml = await renderHtml(
      <GalleryView
        page={{ items: [], nextCursor: null, facets: EMPTY_FACETS }}
        filters={{ cursor: "01938a00-0000-7000-8000-000000000001" }}
      />
    );
    expect(visibleText(staleCursorHtml)).toContain(
      "The gallery opens after our first competition"
    );
    expect(staleCursorHtml).not.toContain("<form");
  });

  it("brings back the filters and cards when published artworks exist", async () => {
    const html = await renderHtml(
      <GalleryView
        page={{
          items: [SAMPLE_ITEM],
          nextCursor: "01938a00-0000-7000-8000-000000099001",
          facets: {
            competition: [
              { slug: "art-for-kindness", name: "Art for kindness" },
            ],
            discipline: ["painting"],
            category: ["13–17"],
            recognition: ["winner"],
            mediaKind: ["image"],
          },
        }}
        filters={{}}
      />
    );
    const text = visibleText(html);

    expect(html).toContain("<details");
    expect(html).toContain("<form");
    expect(html).toContain(
      "grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))]"
    );
    expect(text).toContain("Artist stories");
    expect(text).toContain("Filter artworks");
    expect(text).toContain("A refuge for birds");
    expect(text).toContain("View A refuge for birds");
    expect(text).toContain("More artwork");
    expect(html).toContain(
      'href="/gallery?cursor=01938a00-0000-7000-8000-000000099001"'
    );
  });

  it("shows pagination copy instead of blaming filters for a stale unfiltered cursor on a populated gallery", async () => {
    const html = await renderHtml(
      <GalleryView
        page={{
          items: [],
          nextCursor: null,
          facets: {
            competition: [
              { slug: "art-for-kindness", name: "Art for kindness" },
            ],
            discipline: ["painting"],
            category: ["13–17"],
            recognition: ["winner"],
            mediaKind: ["image"],
          },
        }}
        filters={{ cursor: "01938a00-0000-7000-8000-000000000001" }}
      />
    );
    const text = visibleText(html);

    expect(html).toContain("<form");
    expect(html).not.toMatch(/<details[^>]*open=""/);
    expect(text).toContain("There are no more artworks past this page.");
    expect(text).toContain("Back to the gallery");
    expect(text).not.toContain("No artworks match these filters right now.");
  });

  it("keeps filters visible with a clear-filters link when active filters match nothing", async () => {
    const html = await renderHtml(
      <GalleryView
        page={{
          items: [],
          nextCursor: null,
          facets: {
            competition: [
              { slug: "art-for-kindness", name: "Art for kindness" },
            ],
            discipline: ["painting"],
            category: ["13–17"],
            recognition: ["winner"],
            mediaKind: ["image"],
          },
        }}
        filters={{ discipline: "essay" }}
      />
    );
    const text = visibleText(html);

    expect(html).toContain("<form");
    expect(html).toMatch(/<details[^>]*open=""/);
    expect(text).toContain("No artworks match these filters right now.");
    expect(text).toContain("Clear filters");
    expect(html).toContain('href="/gallery"');
    expect(text).not.toContain("The gallery opens after our first competition");
  });
});
