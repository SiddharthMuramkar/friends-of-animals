import { afterEach, describe, expect, it, vi } from "vitest";

import { ContactFormSection } from "@/app/(public)/contact/_components/contact-form-section";
import ContactPage from "@/app/(public)/contact/page";
import { messages } from "@/i18n/messages";
import { renderHtml } from "@/test/render";

import { inlineHandlers } from "../../../../scripts/csp-output";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  draftMode: async () => ({ isEnabled: true }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

const { closed, title: formTitle } = messages.contactForm;

describe("the prerendered contact page", () => {
  it("has the form by default outside production, with no inline handler or javascript: URL for the CSP to block", async () => {
    const html = await renderHtml(<ContactPage />);

    expect(html).toContain("<form");
    expect(html).not.toContain(closed.title);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("falls back to the closed notice in production before the runtime setting opens it", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("APP_URL", "https://friendsofanimals.example");

    const html = await renderHtml(<ContactPage />);

    expect(html).not.toContain("<form");
    expect(html).toContain(closed.title);
    expect(html).toContain(closed.body);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("renders the contact form in production when contact.formEnabled is true", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("APP_URL", "https://friendsofanimals.example");

    const html = await renderHtml(<ContactFormSection open />);

    expect(html).toContain("<form");
    expect(html).toContain(formTitle);
    expect(html).not.toContain(closed.title);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("renders the closed notice outside production when contact.formEnabled is false", async () => {
    const html = await renderHtml(<ContactFormSection open={false} />);

    expect(html).not.toContain("<form");
    expect(html).toContain(closed.title);
    expect(html).toContain(closed.body);
    expect(inlineHandlers(html)).toEqual([]);
  });
});
