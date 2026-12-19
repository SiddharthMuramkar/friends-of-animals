import { afterEach, describe, expect, it, vi } from "vitest";

import ContactPage from "@/app/(public)/contact/page";
import { messages } from "@/i18n/messages";
import { runWithApp } from "@/server/app";
import { createHarness } from "@/test/harness";
import { renderHtml } from "@/test/render";

import { inlineHandlers } from "../../../../scripts/csp-output";

let draftModeEnabled = true;

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  draftMode: async () => ({ isEnabled: draftModeEnabled }),
}));

afterEach(() => {
  draftModeEnabled = true;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const { closed, title: formTitle } = messages.contactForm;

function stubProductionEnv() {
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("APP_URL", "https://friendsofanimals.example");
}

describe("the contact page", () => {
  it("prerenders the form by default outside production, with no inline handler or javascript: URL for the CSP to block", async () => {
    const html = await renderHtml(<ContactPage />);

    expect(html).toContain("<form");
    expect(html).not.toContain(closed.title);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("prerenders the closed notice in production before the runtime setting opens it", async () => {
    stubProductionEnv();

    const html = await renderHtml(<ContactPage />);

    expect(html).not.toContain("<form");
    expect(html).toContain(closed.title);
    expect(html).toContain(closed.body);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("reads contact.formEnabled in production, rendering the closed notice by default and the form once flipped on", async () => {
    draftModeEnabled = false;
    stubProductionEnv();
    const h = await createHarness({ appEnv: "production" });

    const closedHtml = await runWithApp(h, () => renderHtml(<ContactPage />));
    expect(closedHtml).not.toContain("<form");
    expect(closedHtml).toContain(closed.title);
    expect(closedHtml).toContain(closed.body);
    expect(inlineHandlers(closedHtml)).toEqual([]);

    const admin = await h.signIn(await h.seed.superAdmin());
    expect(
      await h
        .as(admin)
        .changeSetting({ key: "contact.formEnabled", value: true })
    ).toMatchObject({ ok: true, changed: true });

    const openHtml = await runWithApp(h, () => renderHtml(<ContactPage />));
    expect(openHtml).toContain("<form");
    expect(openHtml).toContain(formTitle);
    expect(openHtml).not.toContain(closed.title);
    expect(inlineHandlers(openHtml)).toEqual([]);

    expect(
      await h
        .as(admin)
        .changeSetting({ key: "contact.formEnabled", value: false })
    ).toMatchObject({ ok: true, changed: true });

    const closedAgainHtml = await runWithApp(h, () =>
      renderHtml(<ContactPage />)
    );
    expect(closedAgainHtml).not.toContain("<form");
    expect(closedAgainHtml).toContain(closed.title);
    expect(closedAgainHtml).toContain(closed.body);
    expect(inlineHandlers(closedAgainHtml)).toEqual([]);
  });

  it("renders the closed notice outside production when contact.formEnabled is turned off", async () => {
    draftModeEnabled = false;
    const h = await createHarness({ appEnv: "local" });
    await h.settings.set("contact.formEnabled", false);

    const html = await runWithApp(h, () => renderHtml(<ContactPage />));

    expect(html).not.toContain("<form");
    expect(html).toContain(closed.title);
    expect(html).toContain(closed.body);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("fails closed to the closed notice in production when reading contact.formEnabled fails", async () => {
    draftModeEnabled = false;
    stubProductionEnv();
    const h = await createHarness({ appEnv: "production" });
    vi.spyOn(h.deps.settings, "get").mockRejectedValueOnce(
      new Error("database unavailable")
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const html = await runWithApp(h, () => renderHtml(<ContactPage />));

    expect(html).not.toContain("<form");
    expect(html).toContain(closed.title);
    expect(html).toContain(closed.body);
    expect(inlineHandlers(html)).toEqual([]);
    const contactLogs = logged.mock.calls.filter(
      ([message]) =>
        typeof message === "string" && message.startsWith("Contact page:")
    );
    expect(contactLogs).toHaveLength(1);
    expect(contactLogs[0]?.[0]).toContain(
      "the static shell could not read contact.formEnabled"
    );
  });
});
