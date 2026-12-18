import { describe, expect, it, vi } from "vitest";

import type { Impact } from "@/content/sample/model";
import { renderHtml, visibleText } from "@/test/render";

import { BadgeConstellation } from "./badge-constellation";
import { CertificatePreview } from "./certificate-preview";
import { HappyMosaic } from "./happy-mosaic";
import { ImpactCounters } from "./impact-counters";
import { JudgingPath } from "./judging-path";
import { SeasonalCard } from "./seasonal-card";
import { TwoDoors } from "./two-doors";

vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("Home showcase mobile compacting without content deletion", () => {
  it("TwoDoors keeps all steps and tucks unselected path steps on phones via CSS :has()", async () => {
    const html = await renderHtml(
      <TwoDoors id="home-doors" headingLevel={3} />
    );
    const text = visibleText(html);

    expect(text).toContain("Through your school");
    expect(text).toContain("On your own");
    expect(text).toContain("Your school signs up with Friends of Animals");
    expect(text).toContain("Your school’s judges choose up to five entries");
    expect(text).toContain(
      "A parent or guardian registers you on our website."
    );
    expect(text).toContain("You make your entry at home and send us a photo");
    expect(text).toContain("Both paths meet here");

    // Pure-CSS :has() hiding is strictly scoped below sm; desktop stays side-by-side.
    expect(html).toContain(
      "max-sm:group-has-[.door-self:checked]/doors:hidden"
    );
    expect(html).toContain(
      "max-sm:group-has-[.door-school:checked]/doors:hidden"
    );
    expect(html).toContain("sm:grid-cols-2");
  });

  it("JudgingPath renders a horizontal snap rail on phones while keeping sm:grid-cols-5 and showDefaultRubric", async () => {
    const compactHtml = await renderHtml(
      <JudgingPath compact headingLevel={3} />
    );
    const compactText = visibleText(compactHtml);

    for (const level of [
      "School",
      "City or district",
      "State",
      "National",
      "Global",
    ]) {
      expect(compactText).toContain(level);
    }
    expect(compactText).toContain(
      "Judges see the entry code, not your name, school or city."
    );
    expect(compactText).not.toContain("What judges look for");
    expect(compactHtml).toContain("max-sm:overflow-x-auto");
    expect(compactHtml).toContain("max-sm:snap-x");
    expect(compactHtml).toContain("sm:grid-cols-5");

    const withRubricHtml = await renderHtml(<JudgingPath />);
    expect(visibleText(withRubricHtml)).toContain("What judges look for");

    const hiddenRubricHtml = await renderHtml(
      <JudgingPath showDefaultRubric={false} />
    );
    expect(visibleText(hiddenRubricHtml)).not.toContain("What judges look for");
  });

  it("HappyMosaic around keeps all 6 photos without mobile col-span-2 or mt-10 stagger", async () => {
    const tiles = [
      {
        id: "kittens-basket-guwahati" as const,
        caption: "A basket of kittens",
      },
      { id: "dogs-lalbagh-play" as const, caption: "Mum, play with me" },
      { id: "kittens-play-lalakapa" as const, caption: "Play-fight time" },
      { id: "kitten-tree-peekaboo" as const, caption: "Peekaboo" },
      {
        id: "puppies-kerala-grass" as const,
        caption: "Four pups and a slipper",
      },
      { id: "puppy-white-running" as const, caption: "Here I come" },
    ];
    const html = await renderHtml(
      <HappyMosaic layout="around" tiles={tiles}>
        <h2>Look who lives next door</h2>
      </HappyMosaic>
    );
    const text = visibleText(html);

    expect(text).toContain("Look who lives next door");
    for (const tile of tiles) {
      expect(text).toContain(tile.caption);
    }
    // Wide spans and vertical stagger start at sm so phones get a compact 2x3 grid.
    expect(html).toContain("sm:col-span-2");
    expect(html).not.toContain("max-lg:col-span-2");
    expect(html).toContain("sm:mt-10");
    expect(html).not.toMatch(/(?:^|[\s"])mt-10\b/);
    expect(html).toContain(
      "lg:grid-cols-[minmax(0,3fr)_minmax(0,4fr)_minmax(0,3fr)]"
    );
  });

  it("CertificatePreview keeps all certificate details with compact mobile sizing and sm+ ratio", async () => {
    const html = await renderHtml(<CertificatePreview headingLevel={3} />);
    const text = visibleText(html);

    expect(text).toContain("A certificate for everyone");
    expect(text).toContain("Certificate of participation");
    expect(text).toContain("Certificate number");
    expect(text).toContain("Sample participation certificate");
    expect(html).toContain("sm:aspect-[1.414/1]");
    expect(html).toContain("flex-wrap");
  });

  it("SeasonalCard keeps all 12 months with 48px minimum tile height and grown-ups disclosure", async () => {
    const html = await renderHtml(
      <SeasonalCard id="test-seasonal" headingLevel={2} interactive={false} />
    );
    const text = visibleText(html);

    expect(text).toContain("Try this");
    expect(text).toContain("For grown-ups");
    expect(text).toContain("Jan");
    expect(text).toContain("Dec");
    expect(html).toContain("min-h-12");
    expect(html).toContain("sm:aspect-square");
  });

  it("BadgeConstellation and ImpactCounters keep all content and compact mobile grids", async () => {
    const badgesHtml = await renderHtml(
      <BadgeConstellation id="test-badges" headingLevel={2} />
    );
    const badgesText = visibleText(badgesHtml);
    expect(badgesText).toContain("How to earn");
    expect(badgesHtml).toContain("grid-cols-2");
    expect(badgesHtml).toContain("sm:grid-cols-3");

    const impact: Impact = {
      asOf: "2026-01-15",
      counters: [
        { key: "participants", value: 120 },
        { key: "institutions", value: 25 },
        { key: "statesReached", value: 14 },
        { key: "competitions", value: 10 },
      ],
    };
    const impactHtml = await renderHtml(
      <ImpactCounters impact={impact} headingLevel={3} />
    );
    const impactText = visibleText(impactHtml);
    expect(impactText).toContain("120");
    expect(impactText).toContain("children and young people took part");
    expect(impactHtml).toContain("min-[22rem]:grid-cols-2");
  });
});
