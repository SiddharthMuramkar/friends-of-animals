import { describe, expect, it, vi } from "vitest";

import type { AdoptableAnimalCard } from "@/server/modules/adoption";
import { renderHtml, visibleText } from "@/test/render";

import { AdoptBrowseView } from "./browse-view";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));

const SAMPLE_ANIMAL: AdoptableAnimalCard = {
  slug: "seed-bruno-dog-pune",
  name: "Seed Bruno",
  species: "dog",
  sex: "male",
  size: "medium",
  age: { years: 2, months: 3 },
  ageBand: "adult",
  sterilised: true,
  city: "Pune",
  state: "maharashtra",
  organisation: { slug: "seed-paws-trust", name: "Seed Paws Trust" },
  cover: null,
  status: "published",
};

describe("AdoptBrowseView", () => {
  it("shows a compact illustrated message and next step without filters when no animals are listed yet", async () => {
    const html = await renderHtml(
      <AdoptBrowseView
        page={{ animals: [], nextCursor: null }}
        filters={{}}
        query=""
        after={null}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("No animals are listed for adoption yet");
    expect(text).toContain("Find animal help");
    expect(html).toContain('href="/ngos"');
    expect(html).toContain("<img");
    expect(html).not.toContain("<form");
    expect(text).not.toContain("Filter animals");
    expect(text).not.toContain("No animal matches these filters");

    const staleCursorHtml = await renderHtml(
      <AdoptBrowseView
        page={{ animals: [], nextCursor: null }}
        filters={{}}
        query=""
        after="stale-cursor"
        hasListings={false}
      />
    );
    expect(visibleText(staleCursorHtml)).toContain(
      "No animals are listed for adoption yet"
    );
    expect(staleCursorHtml).not.toContain("<form");
    expect(visibleText(staleCursorHtml)).not.toContain("Back to the newest");
  });

  it("brings back the filter form and animal cards when listings exist", async () => {
    const html = await renderHtml(
      <AdoptBrowseView
        page={{ animals: [SAMPLE_ANIMAL], nextCursor: "cursor-2" }}
        filters={{}}
        query=""
        after={null}
      />
    );
    const text = visibleText(html);

    expect(html).toContain("<form");
    expect(html).toContain(
      "grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]"
    );
    expect(text).toContain("Filter animals");
    expect(text).toContain("Animals for adoption");
    expect(text).toContain("1 animal on this page");
    expect(text).toContain("Seed Bruno");
    expect(text).toContain("More animals");
    expect(html).toContain('href="/adopt/seed-bruno-dog-pune"');
  });

  it("shows pagination copy instead of blaming filters for a stale unfiltered cursor on a populated catalogue", async () => {
    const html = await renderHtml(
      <AdoptBrowseView
        page={{ animals: [], nextCursor: null }}
        filters={{}}
        query=""
        after="valid-stale-cursor"
        hasListings
      />
    );
    const text = visibleText(html);

    expect(html).toContain("<form");
    expect(text).toContain("There are no more animals past this page.");
    expect(text).toContain("Back to the newest");
    expect(text).not.toContain("No animal matches these filters");
    expect(text).not.toContain("No animals match");
    expect(text).not.toContain("No animals are listed for adoption yet");
  });

  it("keeps filters visible with filter-specific empty copy when active filters match nothing", async () => {
    const html = await renderHtml(
      <AdoptBrowseView
        page={{ animals: [], nextCursor: null }}
        filters={{ species: "rabbit" }}
        query="species=rabbit"
        after={null}
      />
    );
    const text = visibleText(html);

    expect(html).toContain("<form");
    expect(text).toContain("Filter animals");
    expect(text).toContain("No animals match");
    expect(text).toContain(
      "No animal matches these filters right now. Try fewer filters, or come back soon."
    );
    expect(text).not.toContain("No animals are listed for adoption yet");
  });
});
