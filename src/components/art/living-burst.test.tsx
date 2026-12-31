import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { type SiteArt, siteArt } from "@/lib/art";

import { CardPeek } from "./card-peek";
import { LivingBurst, PoseStrip } from "./living-burst";
import { LivingIllustration } from "./living-illustration";
import styles from "./living.module.css";

/** A drawing as `pnpm art:build` would register it: ten frames, four to open. */
const drawn: SiteArt = {
  ...siteArt("living-cat"),
  plain: { src: "/drawn.webp", width: 1930, height: 228 },
  entry: { ...siteArt("living-cat").entry, frames: 10, repeatFrom: 4 },
};

describe("LivingBurst", () => {
  it("adds nothing to the page until the drawing exists", () => {
    expect(renderToStaticMarkup(<LivingBurst art={null} />)).toBe("");
  });

  it("shows the drawing as silent, late-loading decoration once it does", () => {
    const html = renderToStaticMarkup(<LivingBurst art={drawn} peek />);
    expect(html).toContain('src="/drawn.webp"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('alt=""');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('fetchPriority="low"');
    expect(html).toContain("--reel-frames:10");
    expect(html).toContain("--repeat-from:4");
    expect(html).toContain("aspect-ratio:193 / 228");
    expect(html).toContain(styles.peek);
  });
});

describe("the footer cat's encore", () => {
  const cat = (encore?: SiteArt | null) =>
    renderToStaticMarkup(
      <LivingIllustration id="living-cat" trigger="arrive" encore={encore} />
    );

  it("leaves today's cat exactly as she is while no lick is drawn", () => {
    expect(cat(null)).toBe(cat());
    expect(cat(null)).not.toContain(styles.stage);
  });

  it("puts the lick over today's cat, who stays first and unchanged", () => {
    const [today] = /<img[^>]*>/.exec(cat()) ?? [];
    const html = cat(drawn);
    const images = html.match(/<img[^>]*>/g) ?? [];
    expect(images).toHaveLength(2);
    expect(images[0]).toBe(today);
    expect(images[1]).toContain('src="/drawn.webp"');
    expect(html).toContain(styles.encore);
    // One picture to a screen reader, and that one is decoration.
    expect(html).toMatch(/^<span aria-hidden="true"/);
  });
});

describe("CardPeek", () => {
  it("adds nothing until the drawing exists, then a silent picture", () => {
    expect(renderToStaticMarkup(<CardPeek art={null} />)).toBe("");
    const html = renderToStaticMarkup(<CardPeek art={drawn} />);
    expect(html).toContain('alt=""');
    expect(html).toContain('loading="lazy"');
  });
});

describe("PoseStrip", () => {
  it("shows one frame of the strip, chosen by its surroundings", () => {
    const html = renderToStaticMarkup(<PoseStrip art={drawn} />);
    expect(html).toContain("--frames:10");
    expect(html).toContain(styles.pose);
    expect(html).toContain('aria-hidden="true"');
  });
});
