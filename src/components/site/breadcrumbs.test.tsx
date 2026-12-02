import { describe, expect, it, vi } from "vitest";

import { renderHtml, visibleText } from "@/test/render";

import { Breadcrumbs } from "./breadcrumbs";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("Breadcrumbs", () => {
  const ancestors = [
    { href: "/", label: "Home" },
    { href: "/events", label: "All events" },
  ];

  it("exposes ancestor destinations and exactly one current page in an ordered landmark", async () => {
    const html = await renderHtml(
      <Breadcrumbs
        ancestors={ancestors}
        current={{
          href: "/events/compassion-workshop",
          label:
            "A very long event title that should wrap rather than disappear",
        }}
      />
    );
    expect(html).toContain('<nav aria-label="Breadcrumb">');
    expect(html).toContain("<ol");
    expect(html.match(/<li\b/g)).toHaveLength(3);
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/events"');
    expect(html).toMatch(
      /<a[^>]*aria-current="page"[^>]*href="\/events\/compassion-workshop"/
    );
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(2);
    expect(visibleText(html)).toContain(
      "A very long event title that should wrap rather than disappear"
    );
    expect(html).toContain("flex-wrap");
    expect(html).toContain("wrap-anywhere");
  });

  it("keeps parent links while the requested item loads, without falsely marking one as current", async () => {
    const html = await renderHtml(
      <Breadcrumbs ancestors={ancestors} label="Location" />
    );
    expect(html).toContain('aria-label="Location"');
    expect(html).toContain('href="/events"');
    expect(html).not.toContain("aria-current");
  });
});
