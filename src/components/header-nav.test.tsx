import { readFileSync } from "node:fs";
import path from "node:path";
import { Suspense, use } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { describe, expect, it, vi } from "vitest";

import {
  currentDestination,
  DesktopNav,
  DesktopNavView,
  MenuLinksView,
  MobileMenu,
  type NavItem,
} from "./header-nav";

// The URL is unknown while a page's static shell is prerendered, and on a
// route with a fallback param it stays unknown until the request.
vi.mock("next/navigation", () => {
  const unknownUntilRequest = new Promise<string>(() => {});
  return { usePathname: () => use(unknownUntilRequest) };
});

const items: readonly NavItem[] = [
  { href: "/competitions", label: "Take part" },
  { href: "/adopt", label: "Adopt" },
  { href: "/ngos", label: "Animal help" },
  { href: "/gallery", label: "Gallery" },
  { href: "/blog", label: "Stories" },
  { href: "/about", label: "About" },
];

const desktop = (pathname: string | null) =>
  renderToStaticMarkup(
    <DesktopNavView items={items} label="Main" pathname={pathname} />
  );
const menu = (pathname: string | null) =>
  renderToStaticMarkup(
    <MenuLinksView
      items={items}
      donateHref="/donate"
      pathname={pathname}
      close={() => {}}
    />
  );

describe("flat header navigation", () => {
  it("renders the same six flat links in desktop and mobile navigation with no dropdowns", () => {
    const desktopHtml = desktop(null);
    const menuHtml = menu(null);
    for (const item of items) {
      expect(desktopHtml).toContain(`href="${item.href}"`);
      expect(desktopHtml).toContain(item.label);
      expect(menuHtml).toContain(`href="${item.href}"`);
      expect(menuHtml).toContain(item.label);
    }
    for (const html of [desktopHtml, menuHtml]) {
      expect(html).not.toContain("<button");
      expect(html).not.toContain("aria-expanded");
      expect(html).not.toContain("aria-controls");
    }
  });

  it("marks the most specific matching destination, including descendants", () => {
    const nested = [...items, { href: "/adopt/stories", label: "Stories" }];
    expect(currentDestination(nested, "/adopt/stories")).toBe("/adopt/stories");
    expect(currentDestination(items, "/adopt/some-animal")).toBe("/adopt");
    expect(currentDestination(items, "/adoption")).toBeUndefined();
    for (const markup of [
      desktop("/adopt/some-animal"),
      menu("/adopt/some-animal"),
    ]) {
      expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
      expect(markup).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/adopt"/);
    }
  });

  it("keeps desktop links in the static shell while the URL is unknown", async () => {
    // Links that wait for the URL are first painted as placeholders and
    // swapped in later: a key press or focus in between is lost.
    const controller = new AbortController();
    const rendering = prerender(
      <header>
        <Suspense fallback={<p>Waiting for the URL</p>}>
          <DesktopNav items={items} label="Main" />
        </Suspense>
      </header>,
      { signal: controller.signal }
    );
    setTimeout(() => controller.abort());
    const shell = await new Response((await rendering).prelude).text();
    expect(shell).not.toContain("Waiting for the URL");
    for (const item of items) {
      expect(shell).toContain(`href="${item.href}"`);
      expect(shell).toContain(item.label);
    }
    expect(shell).not.toContain("<button");
  });

  it("applies liquid-glass-pill to desktop nav links while keeping flat anchors", () => {
    const desktopHtml = desktop(null);
    const anchors = desktopHtml.match(/<a\b[^>]*>/g) ?? [];
    expect(anchors).toHaveLength(items.length);
    for (const anchor of anchors) {
      expect(anchor).toMatch(/class="[^"]*\bliquid-glass-pill\b[^"]*"/);
    }
    expect(desktopHtml).not.toContain("<button");
    expect(desktopHtml).not.toContain("aria-expanded");
    expect(desktopHtml).not.toContain("aria-controls");
    expect(desktopHtml).not.toContain("aria-haspopup");
  });

  it("keeps the mobile drawer Donate label centered and avoids tailwind-merge in the client header", () => {
    const mobileHtml = renderToStaticMarkup(
      <MobileMenu
        items={items}
        donateHref="/donate"
        labels={{
          home: "Home",
          menu: "Menu",
          close: "Close menu",
          nav: "Main",
          donate: "Donate",
          theme: "Dark theme",
        }}
      />
    );
    expect(mobileHtml).toMatch(
      /<a[^>]*class="[^"]*\brelative\b[^"]*\bw-full\b[^"]*"[^>]*href="\/donate"[^>]*>Donate<span[^>]*class="[^"]*\babsolute\b/
    );
    expect(desktop(null)).toMatch(
      /<span[^>]*class="[^"]*\babsolute\b[^"]*\bend-0\.5\b[^"]*\bxl:end-1\b/
    );

    const source = readFileSync(
      path.join(import.meta.dirname, "header-nav.tsx"),
      "utf8"
    );
    expect(source).not.toContain("tailwind-merge");
    expect(source).not.toContain("@/lib/utils");
  });
});
