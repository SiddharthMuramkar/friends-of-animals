import { describe, expect, it, vi } from "vitest";

import { renderHtml } from "@/test/render";

import { EssayPdfPages } from "./essay-pdf-pages";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const itemId = "01938a00-0000-7000-8000-000000099011";

describe("EssayPdfPages", () => {
  it("shows the reviewer every page that publishing would show", async () => {
    const html = await renderHtml(
      await EssayPdfPages({ itemId, title: "Kindness", pageCount: 3 })
    );
    for (const page of [1, 2, 3]) {
      expect(html).toContain(`/api/admin/gallery/${itemId}/image?page=${page}`);
      expect(html).toContain(`Page ${page} of 3 of essay: Kindness`);
    }
    expect(html).not.toContain("image?page=4");
    expect(html).toContain("3 pages");
  });

  it("shows nothing when no page is ready", async () => {
    expect(
      await EssayPdfPages({ itemId, title: "Kindness", pageCount: 0 })
    ).toBe(null);
  });
});
