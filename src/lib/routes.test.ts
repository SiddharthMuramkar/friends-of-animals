import { describe, expect, it } from "vitest";

import nav from "../../messages/en-IN/nav.json";
import {
  FOOTER_GROUPS,
  footerRoutes,
  NAV_GROUPS,
  ROUTES,
  sitemapRoutes,
} from "./routes";

const all = Object.values(ROUTES);

describe("ROUTES", () => {
  it("has unique paths", () => {
    const paths = all.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("gives every route a nav label in messages", () => {
    for (const route of all) {
      expect(nav.nav.links, route.id).toHaveProperty(route.id);
    }
  });

  it("never links modules that are not built yet", () => {
    const unbuilt = ["/login", "/volunteer"];
    for (const route of all) {
      expect(unbuilt).not.toContain(route.path);
    }
  });
});

describe("navigation groups", () => {
  it("organises the main destinations into four unique visitor journeys", () => {
    const grouped = Object.fromEntries(
      NAV_GROUPS.map((group) => [
        group.id,
        group.routes.map((route) => route.path),
      ])
    );
    expect(grouped).toEqual({
      takePart: ["/competitions", "/participate", "/schools", "/events"],
      explore: ["/awareness", "/blog", "/gallery", "/auctions"],
      animalHelp: ["/ngos", "/adopt", "/adopt/stories"],
      organisation: ["/about", "/impact", "/transparency", "/contact"],
    });
    const paths = Object.values(grouped).flat();
    expect(new Set(paths).size).toBe(paths.length);
    for (const group of NAV_GROUPS)
      expect(nav.nav.groups).toHaveProperty(group.id);
  });

  it("exposes public support tools without adding them to search results", () => {
    expect(footerRoutes("support").map((r) => r.path)).toEqual(
      expect.arrayContaining(["/verify", "/receipts/request", "/sign-in"])
    );
    const paths = sitemapRoutes().map((r) => r.path);
    expect(paths).not.toContain("/verify");
    expect(paths).not.toContain("/receipts/request");
    expect(paths).toContain("/transparency");
    expect(paths).toContain("/adopt/stories");
  });

  it("links what Razorpay requires from the footer", () => {
    const linked = FOOTER_GROUPS.flatMap((g) => footerRoutes(g)).map(
      (r) => r.path
    );
    for (const path of [
      "/about",
      "/contact",
      "/pricing",
      "/terms",
      "/privacy",
      "/refunds",
    ]) {
      expect(linked).toContain(path);
    }
  });

  it("keeps dynamic and test-only routes out of the footer", () => {
    const linked = FOOTER_GROUPS.flatMap((g) => footerRoutes(g)).map(
      (r) => r.path
    );
    expect(linked.some((p) => p.includes("["))).toBe(false);
    expect(linked).not.toContain("/styleguide");
  });
});

describe("sitemapRoutes()", () => {
  it("lists static public pages with fixed dates", () => {
    const routes = sitemapRoutes();
    expect(routes.map((r) => r.path)).toContain("/");
    expect(routes.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.updated))).toBe(
      true
    );
  });

  it("leaves out dynamic patterns and the style guide", () => {
    const paths = sitemapRoutes().map((r) => r.path);
    expect(paths.some((p) => p.includes("["))).toBe(false);
    expect(paths).not.toContain("/styleguide");
  });
});
