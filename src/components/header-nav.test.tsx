import { Suspense, use } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { describe, expect, it, vi } from "vitest";

import {
  currentDestination,
  DesktopNav,
  DesktopNavView,
  MenuLinksView,
} from "./header-nav";

// The URL is unknown while a page's static shell is prerendered, and on a
// route with a fallback param it stays unknown until the request.
vi.mock("next/navigation", () => {
  const unknownUntilRequest = new Promise<string>(() => {});
  return { usePathname: () => use(unknownUntilRequest) };
});

const groups = [
  {
    id: "organisation",
    label: "About FOA",
    items: [{ href: "/about", label: "About" }],
  },
  {
    id: "animalHelp",
    label: "Animal help",
    items: [
      { href: "/adopt", label: "Adopt an animal" },
      { href: "/adopt/stories", label: "Adoption stories" },
    ],
  },
];

const desktop = (pathname: string | null) =>
  renderToStaticMarkup(
    <DesktopNavView groups={groups} label="Main" pathname={pathname} />
  );
const menu = (pathname: string | null) =>
  renderToStaticMarkup(
    <MenuLinksView
      groups={groups}
      donateHref="/donate"
      pathname={pathname}
      close={() => {}}
    />
  );

describe("grouped header navigation", () => {
  it("renders the same public destinations in desktop and mobile navigation", () => {
    for (const item of groups.flatMap((group) => group.items)) {
      expect(desktop(null)).toContain(`href="${item.href}"`);
      expect(menu(null)).toContain(`href="${item.href}"`);
    }
  });

  it("marks the most specific matching destination, including descendants", () => {
    const items = groups.flatMap((group) => group.items);
    expect(currentDestination(items, "/adopt/stories")).toBe("/adopt/stories");
    expect(currentDestination(items, "/adopt/some-animal")).toBe("/adopt");
    expect(currentDestination(items, "/adoption")).toBeUndefined();
    for (const markup of [desktop("/adopt/stories"), menu("/adopt/stories")]) {
      expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    }
  });

  it("identifies the owning desktop disclosure without treating the button as a page", () => {
    const markup = desktop("/about");
    expect(markup).toMatch(/<button[^>]*data-active="true"[^>]*>About FOA/);
    expect(markup).not.toMatch(/<button[^>]*aria-current/);
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("aria-controls=");
  });

  it("keeps the desktop disclosures in the static shell while the URL is unknown", async () => {
    // A disclosure that waits for the URL is first painted as an inert
    // placeholder and swapped in later: a key press in between is lost and
    // focus drops to the page (#315 sync, CI run 46870286566).
    const controller = new AbortController();
    const rendering = prerender(
      <header>
        <Suspense fallback={<p>Waiting for the URL</p>}>
          <DesktopNav groups={groups} label="Main" />
        </Suspense>
      </header>,
      { signal: controller.signal }
    );
    setTimeout(() => controller.abort());
    const shell = await new Response((await rendering).prelude).text();
    expect(shell).not.toContain("Waiting for the URL");
    expect(shell).toMatch(/<button[^>]*aria-expanded="false"[^>]*>About FOA/);
    expect(shell).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Animal help/);
  });
});
