import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PhoneDisclosure } from "./phone-disclosure";

describe("PhoneDisclosure", () => {
  it("hides the toggle button at lg: and keeps the panel open on desktop from SSR", () => {
    const html = renderToStaticMarkup(
      <PhoneDisclosure summary="Account settings">
        <p>Setting body</p>
      </PhoneDisclosure>
    );

    expect(html).toContain('type="button"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("lg:hidden");
    expect(html).toContain("hidden lg:block");
    expect(html).toContain("min-h-11");
    expect(html).toContain("active:bg-black/10");
    expect(html).toContain("dark:active:bg-white/10");
    expect(html).not.toContain("active:bg-ink/");
    expect(html).toContain("focus-visible:outline-focus");

    const controls = html.match(/aria-controls="([^"]+)"/)?.[1];
    expect(controls).toBeTruthy();
    expect(html).toContain(`id="${controls}"`);
    expect(html).not.toContain('<div class="hidden lg:block">');
  });

  it("opens on phones when defaultOpen is true and renders desktopHeader only when given", () => {
    const html = renderToStaticMarkup(
      <PhoneDisclosure
        summary="Search the log"
        defaultOpen
        desktopHeader={<h2 id="audit-search">Search the log</h2>}
      >
        <p>Form fields</p>
      </PhoneDisclosure>
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("rotate-180");
    expect(html).toContain(
      '<div class="hidden lg:block"><h2 id="audit-search">'
    );
    expect(html).toContain('class="block"><p>Form fields</p>');
  });
});
