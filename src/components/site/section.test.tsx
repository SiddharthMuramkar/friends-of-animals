import { describe, expect, it } from "vitest";

import type { SectionHue } from "@/lib/routes";
import { renderHtml } from "@/test/render";

import { Section } from "./section";

const EXPECTED_BAND_TOKEN: Record<SectionHue, string> = {
  multi: "--surface-muted",
  neutral: "--surface-muted",
  red: "--section-red",
  green: "--section-green",
  blue: "--section-blue",
  yellow: "--section-yellow",
  teal: "--section-teal",
  pink: "--section-pink",
};

describe("Section", () => {
  it("applies the blended section-band class and matching token for every tinted hue", async () => {
    for (const [hue, token] of Object.entries(EXPECTED_BAND_TOKEN) as [
      SectionHue,
      string,
    ][]) {
      const html = await renderHtml(
        <Section hue={hue} tone="tint">
          <p>Band content</p>
        </Section>
      );
      expect(html).toContain("section-band");
      expect(html).toContain(`[--band-colour:var(${token})]`);
      expect(html).not.toMatch(/\bbg-(?:surface-muted|section-)/);
    }
  });

  it("omits section-band and band colour on plain sections", async () => {
    const html = await renderHtml(
      <Section hue="teal" tone="plain">
        <p>Plain content</p>
      </Section>
    );
    expect(html).not.toContain("section-band");
    expect(html).not.toContain("--band-colour");
    expect(html).toContain("[--section-heading:var(--section-teal-heading)]");
  });
});
