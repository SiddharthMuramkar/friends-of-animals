import { describe, expect, it, vi } from "vitest";

import { renderHtml, visibleText } from "@/test/render";

import { Callout } from "./callout";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("Callout", () => {
  it("shows an icon and tone word without a trailing separator when untitled", async () => {
    const html = await renderHtml(
      <Callout tone="info">
        <p>Body text.</p>
      </Callout>
    );

    expect(html).toMatch(/<aside[^>]*>\s*<p[^>]*><svg[^>]*aria-hidden="true"/);
    expect(html).toContain("<span>Note</span>");
    expect(html).not.toContain("·");
    expect(visibleText(html)).toContain("Body text.");
  });

  it("attaches punctuation to the tone label instead of rendering a standalone middot child", async () => {
    const html = await renderHtml(
      <Callout tone="warning" title="If an animal bites or scratches you">
        <p>Tell a grown-up straight away.</p>
      </Callout>
    );

    expect(html).toMatch(/<aside[^>]*>\s*<p[^>]*><svg[^>]*aria-hidden="true"/);
    expect(html).toContain("<span>Careful:</span>");
    expect(html).not.toContain("·");
    expect(visibleText(html)).toContain(
      "Careful: If an animal bites or scratches you"
    );
  });
});
