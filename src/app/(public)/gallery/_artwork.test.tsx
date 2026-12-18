import { describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/messages";
import { DISCIPLINES } from "@/server/modules/competitions/domain/vocabulary";
import type { PublicGalleryItem } from "@/server/modules/gallery";
import { renderHtml, visibleText } from "@/test/render";

import { ArtworkCards, ArtworkDetails } from "./_artwork";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

function sampleItem(
  overrides: Partial<PublicGalleryItem> = {}
): PublicGalleryItem {
  return {
    itemId: "01938a00-0000-7000-8000-000000099001",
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

  it("renders translated discipline and credit on gallery cards", async () => {
    const html = await renderHtml(
      <ArtworkCards
        items={[
          sampleItem({
            discipline: "drawing",
            credit: { name: "Isha D.", city: "Pune", country: "IN" },
          }),
        ]}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Drawing");
    expect(text).toContain("Pune, India");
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

  it("provides a gallery translation label for every competition discipline", () => {
    for (const discipline of DISCIPLINES) {
      expect(messages.gallery.disciplines[discipline]).toBeTruthy();
      expect(messages.gallery.disciplines[discipline]).not.toBe(discipline);
    }
  });
});
