import { describe, expect, it, vi } from "vitest";

import SchoolsPage from "@/app/(public)/schools/page";
import { APP_ROUTES } from "@/lib/app-routes";
import { renderHtml, visibleText } from "@/test/render";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  draftMode: async () => ({ isEnabled: true }),
}));

describe("the /schools page", () => {
  it("points its Register your school CTA to the current school sign-up route", async () => {
    const html = await renderHtml(<SchoolsPage />);
    const text = visibleText(html);

    expect(html).toMatch(
      new RegExp(
        `<a\\b[^>]*href="${APP_ROUTES.institutionRegister}"[^>]*>[\\s\\S]*?Register your school[\\s\\S]*?</a>`
      )
    );
    expect(text).not.toContain(
      "School registration opens with our first competition"
    );
    expect(text).not.toContain(
      "When the first competition is announced, this is where your school signs up."
    );
  });
});
