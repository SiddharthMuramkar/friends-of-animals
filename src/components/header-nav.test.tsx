import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  currentDestination,
  DesktopNavView,
  MenuLinksView,
} from "./header-nav";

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
});
