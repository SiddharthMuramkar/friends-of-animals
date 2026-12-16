import { describe, expect, it, vi } from "vitest";

import { renderHtml, visibleText } from "@/test/render";

import { SiteFooter } from "./site-footer";

vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("SiteFooter", () => {
  it("links to Keeping children safe and Child protection policy without an emergency panel", async () => {
    const html = await renderHtml(<SiteFooter />);
    const text = visibleText(html);

    expect(html).toMatch(
      /<a[^>]*href="\/safeguarding"[^>]*>Keeping children safe<\/a>/
    );
    expect(html).toMatch(
      /<a[^>]*href="\/child-protection-policy"[^>]*>Child protection policy<\/a>/
    );

    expect(html).not.toContain("footer-helplines");
    expect(html).not.toContain("tel:112");
    expect(html).not.toContain("tel:1098");
    expect(html).not.toContain("tel:1930");
    expect(html).not.toContain("cybercrime.gov.in");
    expect(text).not.toContain("If a child is in danger");
    expect(text).not.toContain("How we keep children safe");
    expect(text).not.toContain("Childline");
  });
});
