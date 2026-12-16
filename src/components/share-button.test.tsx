import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { describe, expect, it, vi } from "vitest";

import ResultsPage, {
  generateMetadata as generateResultsMetadata,
} from "@/app/(public)/competitions/[slug]/results/page";
import { generateMetadata as generateGalleryItemMetadata } from "@/app/(public)/gallery/[itemId]/page";
import GalleryPage, {
  generateMetadata as generateGalleryMetadata,
} from "@/app/(public)/gallery/page";
import {
  DEFAULT_SOCIAL_IMAGE,
  DESCRIPTION_MAX,
  renderedTitle,
  TITLE_MAX,
} from "@/lib/seo";

import { resolveShareUrl, ShareButton, shareLink } from "./share-button";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/server", () => ({
  connection: () => new Promise<void>(() => {}),
}));

const LABELS = {
  share: "Share",
  copyLink: "Copy link",
  copied: "Link copied",
  failed: "Could not copy link",
};

const graphemes = new Intl.Segmenter("en-IN", { granularity: "grapheme" });
const chars = (s: string) => [...graphemes.segment(s)].length;

describe("ShareButton", () => {
  it("renders an accessible copy-link button with a polite status region", () => {
    const html = renderToStaticMarkup(
      <ShareButton
        title="The gallery"
        text="Art celebrating compassion for animals."
        labels={LABELS}
      />
    );

    expect(html).toMatch(/<button[^>]*type="button"/);
    expect(html).toContain("Copy link");
    expect(html).toContain('<output aria-live="polite"');
    expect(html).toContain("<svg");
  });

  it("uses navigator.share when available and returns shared", async () => {
    const share = vi.fn<(_data: ShareData) => Promise<void>>(async () => {});
    const writeText = vi.fn<(_text: string) => Promise<void>>(async () => {});

    const outcome = await shareLink(
      {
        title: "Competition results",
        text: "Published competition results from Friends of Animals.",
      },
      {
        share,
        writeText,
        currentUrl:
          "https://friendsofanimals.example/competitions/paws-27/results",
      }
    );

    expect(outcome).toBe("shared");
    expect(share).toHaveBeenCalledWith({
      title: "Competition results",
      text: "Published competition results from Friends of Animals.",
      url: "https://friendsofanimals.example/competitions/paws-27/results",
    });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("returns cancelled without touching the clipboard when the user dismisses Web Share", async () => {
    const abort = Object.assign(new Error("User cancelled"), {
      name: "AbortError",
    });
    const share = vi.fn<(_data: ShareData) => Promise<void>>(async () => {
      throw abort;
    });
    const writeText = vi.fn<(_text: string) => Promise<void>>(async () => {});

    const outcome = await shareLink(
      { title: "The gallery" },
      {
        share,
        writeText,
        currentUrl: "https://friendsofanimals.example/gallery",
      }
    );

    expect(outcome).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to copying the link when Web Share is unavailable", async () => {
    const writeText = vi.fn<(_text: string) => Promise<void>>(async () => {});

    const outcome = await shareLink(
      { title: "The gallery" },
      {
        share: undefined,
        writeText,
        currentUrl: "https://friendsofanimals.example/gallery",
      }
    );

    expect(outcome).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(
      "https://friendsofanimals.example/gallery"
    );
  });

  it("falls back to copying the link when Web Share fails with a non-abort error", async () => {
    const share = vi.fn<(_data: ShareData) => Promise<void>>(async () => {
      throw new Error("NotAllowedError");
    });
    const writeText = vi.fn<(_text: string) => Promise<void>>(async () => {});

    const outcome = await shareLink(
      {
        title: "Artist stories",
        url: "/gallery/01938a00-0000-7000-8000-000000000001",
      },
      {
        share,
        writeText,
        currentUrl: "https://friendsofanimals.example/gallery",
      }
    );

    expect(outcome).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(
      "https://friendsofanimals.example/gallery/01938a00-0000-7000-8000-000000000001"
    );
  });

  it("returns failed when neither Web Share nor clipboard is available or clipboard rejects", async () => {
    const missing = await shareLink(
      { title: "The gallery" },
      {
        share: undefined,
        writeText: undefined,
        currentUrl: "https://friendsofanimals.example/gallery",
      }
    );
    expect(missing).toBe("failed");

    const rejected = await shareLink(
      { title: "The gallery" },
      {
        share: undefined,
        writeText: async () => {
          throw new Error("Permission denied");
        },
        currentUrl: "https://friendsofanimals.example/gallery",
      }
    );
    expect(rejected).toBe("failed");
  });

  it("resolves relative paths against the current URL", () => {
    expect(
      resolveShareUrl("/gallery", "https://friendsofanimals.example/about")
    ).toBe("https://friendsofanimals.example/gallery");
    expect(
      resolveShareUrl(undefined, "https://friendsofanimals.example/gallery")
    ).toBe("https://friendsofanimals.example/gallery");
  });
});

describe("results and gallery link preview metadata (D18)", () => {
  it("gives /competitions/[slug]/results OpenGraph and Twitter previews, keeps noindex, and exposes no kid PII", async () => {
    const meta = await generateResultsMetadata({
      params: Promise.resolve({ slug: "kinder-skies" }),
      searchParams: Promise.resolve({}),
    });

    expect(meta.robots).toEqual({ index: false, follow: false });
    if (
      typeof meta.title !== "string" ||
      typeof meta.description !== "string"
    ) {
      throw new Error("Expected string title and description");
    }
    expect(chars(renderedTitle(meta.title))).toBeLessThanOrEqual(TITLE_MAX);
    expect(chars(meta.description)).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(meta.alternates?.canonical).toBe(
      "/competitions/kinder-skies/results"
    );
    expect(meta.openGraph).toMatchObject({
      type: "website",
      title: meta.title,
      description: meta.description,
      url: "/competitions/kinder-skies/results",
      images: [DEFAULT_SOCIAL_IMAGE],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
      images: [DEFAULT_SOCIAL_IMAGE],
    });
    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain("/media/gallery/");
    expect(serialized).not.toContain("Rohan");
    expect(serialized).not.toContain("Asha");
  });

  it("gives /gallery OpenGraph and Twitter previews, keeps noindex, and uses the generic social image", async () => {
    const meta = await generateGalleryMetadata();

    expect(meta.robots).toEqual({ index: false, follow: false });
    if (
      typeof meta.title !== "string" ||
      typeof meta.description !== "string"
    ) {
      throw new Error("Expected string title and description");
    }
    expect(chars(renderedTitle(meta.title))).toBeLessThanOrEqual(TITLE_MAX);
    expect(chars(meta.description)).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(meta.alternates?.canonical).toBe("/gallery");
    expect(meta.openGraph).toMatchObject({
      type: "website",
      title: meta.title,
      description: meta.description,
      url: "/gallery",
      images: [DEFAULT_SOCIAL_IMAGE],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
      images: [DEFAULT_SOCIAL_IMAGE],
    });
    expect(JSON.stringify(meta)).not.toContain("/media/gallery/");
  });

  it("gives /gallery/[itemId] OpenGraph and Twitter previews, keeps noindex, and exposes no kid PII or artwork URL", async () => {
    const itemId = "01938a00-0000-7000-8000-000000000001";
    const meta = await generateGalleryItemMetadata({
      params: Promise.resolve({ itemId }),
      searchParams: Promise.resolve({}),
    });

    expect(meta.robots).toEqual({ index: false, follow: false });
    if (
      typeof meta.title !== "string" ||
      typeof meta.description !== "string"
    ) {
      throw new Error("Expected string title and description");
    }
    expect(chars(renderedTitle(meta.title))).toBeLessThanOrEqual(TITLE_MAX);
    expect(chars(meta.description)).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(meta.alternates?.canonical).toBe(`/gallery/${itemId}`);
    expect(meta.openGraph).toMatchObject({
      type: "website",
      title: meta.title,
      description: meta.description,
      url: `/gallery/${itemId}`,
      images: [DEFAULT_SOCIAL_IMAGE],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
      images: [DEFAULT_SOCIAL_IMAGE],
    });
    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain("/media/gallery/");
    expect(serialized).not.toContain("Isha");
    expect(serialized).not.toContain("Sample Green School");
    expect(serialized).not.toContain("Mumbai");
  });

  it("mounts ShareButton in the static shells of results and gallery pages", async () => {
    async function renderShell(node: ReactNode) {
      const controller = new AbortController();
      const rendering = prerender(node, {
        signal: controller.signal,
        onError: () => {},
      });
      setTimeout(() => controller.abort());
      return new Response((await rendering).prelude).text();
    }

    const resultsHtml = await renderShell(
      <ResultsPage
        params={Promise.resolve({ slug: "kinder-skies" })}
        searchParams={Promise.resolve({})}
      />
    );
    expect(resultsHtml).toContain("Copy link");
    expect(resultsHtml).toContain('<output aria-live="polite"');

    const galleryHtml = await renderShell(
      <GalleryPage
        params={Promise.resolve({})}
        searchParams={Promise.resolve({})}
      />
    );
    expect(galleryHtml).toContain("Copy link");
    expect(galleryHtml).toContain('<output aria-live="polite"');
  });
});
