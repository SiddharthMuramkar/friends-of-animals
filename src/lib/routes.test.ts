import { describe, expect, it } from "vitest";

import footer from "../../messages/en-IN/footer.json";
import nav from "../../messages/en-IN/nav.json";
import {
  FOOTER_COLUMNS,
  FOOTER_GROUPS,
  FOOTER_UTILITY_GROUPS,
  footerRoutes,
  PRIMARY_NAV,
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

  it("never links modules that are not built yet or retired", () => {
    const excluded = ["/login", "/volunteer", "/participate"];
    for (const route of all) {
      expect(excluded).not.toContain(route.path);
    }
  });
});

describe("primary navigation and footer", () => {
  it("exposes six flat top-level visitor destinations", () => {
    expect(PRIMARY_NAV.map((item) => [item.id, item.route.path])).toEqual([
      ["takePart", "/competitions"],
      ["adopt", "/adopt"],
      ["animalHelp", "/ngos"],
      ["gallery", "/gallery"],
      ["stories", "/blog"],
      ["about", "/about"],
    ]);
    const paths = PRIMARY_NAV.map((item) => item.route.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const item of PRIMARY_NAV) {
      expect(nav.nav.primary).toHaveProperty(item.id);
    }
  });

  it("organises the footer into four secondary-index columns plus utility rows with no orphaned nav pages", () => {
    expect(FOOTER_COLUMNS).toEqual([
      "takePart",
      "animals",
      "organisation",
      "more",
    ]);
    expect(FOOTER_UTILITY_GROUPS).toEqual(["support", "policies"]);
    for (const group of FOOTER_GROUPS) {
      expect(footer.footer.groups).toHaveProperty(group);
    }

    const columns = Object.fromEntries(
      FOOTER_COLUMNS.map((group) => [
        group,
        footerRoutes(group).map((route) => route.path),
      ])
    );
    expect(columns).toEqual({
      takePart: [
        "/competitions",
        "/schools",
        "/schools/class-pack",
        "/gallery",
        "/blog",
      ],
      animals: [
        "/hurt-animal",
        "/adopt",
        "/adopt/stories",
        "/ngos",
        "/awareness",
      ],
      organisation: ["/about", "/impact", "/transparency"],
      more: ["/events", "/auctions", "/help", "/contact", "/safeguarding"],
    });

    const linked = FOOTER_GROUPS.flatMap((g) => footerRoutes(g)).map(
      (r) => r.path
    );
    for (const displaced of [
      "/schools",
      "/events",
      "/awareness",
      "/auctions",
      "/adopt/stories",
      "/impact",
      "/transparency",
      "/contact",
    ]) {
      expect(linked).toContain(displaced);
    }
  });

  it("exposes public support tools without adding them to search results", () => {
    expect(footerRoutes("support").map((r) => r.path)).toEqual(
      expect.arrayContaining(["/verify", "/receipts/request", "/sign-in"])
    );
    const paths = sitemapRoutes().map((r) => r.path);
    expect(paths).not.toContain("/verify");
    expect(paths).not.toContain("/receipts/request");
    expect(paths).not.toContain("/participate");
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
