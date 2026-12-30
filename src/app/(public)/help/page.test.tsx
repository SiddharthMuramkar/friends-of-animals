import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { afterEach, describe, expect, it, vi } from "vitest";

import HelpPage from "@/app/(public)/help/page";
import { HELP_GROUPS, HELP_GUIDE } from "@/content/help/guide";
import { linesNow } from "@/content/help/types";
import { messages } from "@/i18n/messages";
import { runWithApp } from "@/server/app";
import {
  CAPABILITY_SETTINGS,
  SITE_CAPABILITIES_TAG,
} from "@/server/modules/assistant/capabilities-tag";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
} from "@/server/modules/cms/cached";
import { isSettingKey } from "@/server/modules/settings";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { inlineHandlers } from "../../../../scripts/csp-output";
import {
  loadCapabilities,
  loadPublishedCapabilities,
} from "./_lib/capabilities";

const cacheLife = vi.fn();
const cacheTag = vi.fn();
let isDraft = false;

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next/cache", () => ({
  cacheLife: (...args: unknown[]) => cacheLife(...args),
  cacheTag: (...args: unknown[]) => cacheTag(...args),
}));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  draftMode: async () => ({ isEnabled: isDraft }),
}));

afterEach(() => {
  isDraft = false;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cacheLife.mockReset();
  cacheTag.mockReset();
});

const MAYBE = messages.help.maybeClosed.trim();
const clubs = HELP_GUIDE.find((s) => s.needs?.includes("clubs"))!;

/** What one section of the page says. */
function section(html: string, id: string): string {
  const start = html.indexOf(`<section id="${id}"`);
  return visibleText(html.slice(start, html.indexOf("</section>", start)));
}

describe("the /help page", () => {
  it("lists every section and shows each under its own anchor", async () => {
    const h = await createHarness({ appEnv: "production" });
    const html = await runWithApp(h, () => renderHtml(<HelpPage />));

    for (const { id, title } of HELP_GUIDE) {
      expect(html).toContain(`href="#${id}"`);
      expect(html).toContain(`id="${id}"`);
      expect(section(html, id)).toContain(title);
    }
    for (const { id } of HELP_GROUPS) expect(html).toContain(`id="${id}"`);
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("shows the site's own words for a button, and links a page's name", async () => {
    const h = await createHarness();
    const html = await runWithApp(h, () => renderHtml(<HelpPage />));

    expect(html).not.toMatch(/\[\[|\]\]/);
    expect(visibleText(html)).not.toContain("undefined");
    expect(html).toContain(`<strong>${messages.nav.menu}</strong>`);
    expect(html).toMatch(
      new RegExp(`href="/ngos"[^>]*>${messages.nav.links.ngos}<`)
    );
  });

  it("offers something else while a part is closed, and the steps once it opens", async () => {
    const h = await createHarness({ appEnv: "production" });
    const step = visibleText(
      linesNow(clubs.steps, null)[0]!.replaceAll(/\[\[.*/g, "")
    );

    const closed = await runWithApp(h, () => renderHtml(<HelpPage />));
    expect(section(closed, clubs.id)).not.toContain(step);
    expect(visibleText(closed)).not.toContain(MAYBE);

    await h.settings.set("clubs.enabled", true);
    const open = await runWithApp(h, () => renderHtml(<HelpPage />));
    expect(section(open, clubs.id)).toContain(step);
    expect(visibleText(open)).not.toContain(MAYBE);
  });

  it("gives the steps and a warning when it can't tell what is open", async () => {
    vi.stubEnv("NEXT_PHASE", PHASE_PRODUCTION_BUILD);
    const html = await renderHtml(<HelpPage />);

    for (const { id, needs } of HELP_GUIDE)
      expect(section(html, id).includes(MAYBE), id).toBe(Boolean(needs));
  });
});

describe("the page's reads of what is open", () => {
  it.each([
    ["loadCapabilities", loadCapabilities],
    ["loadPublishedCapabilities", loadPublishedCapabilities],
  ])("%s caches the answer, or null for a moment", async (_, load) => {
    const h = await createHarness({ appEnv: "production" });
    await expect(runWithApp(h, load)).resolves.toMatchObject({ clubs: false });
    expect(cacheTag.mock.lastCall).toContain(SITE_CAPABILITIES_TAG);
    expect(cacheLife).toHaveBeenLastCalledWith("hours");

    vi.spyOn(h.deps.settings, "get").mockRejectedValue(new Error("asleep"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runWithApp(h, load)).resolves.toBeNull();
    expect(cacheLife).toHaveBeenLastCalledWith(FAILED_READ_SHELL_LIFE);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("leaves the database alone in next build", async () => {
    const h = await createHarness({ appEnv: "production" });
    const get = vi.spyOn(h.deps.settings, "get");
    vi.stubEnv("NEXT_PHASE", PHASE_PRODUCTION_BUILD);

    await expect(runWithApp(h, loadPublishedCapabilities)).resolves.toBeNull();
    expect(cacheLife).toHaveBeenLastCalledWith(BUILD_SHELL_LIFE);
    expect(get).not.toHaveBeenCalled();
  });

  it("is refreshed by every setting it reads", async () => {
    const h = await createHarness({ appEnv: "production" });
    const get = vi.spyOn(h.deps.settings, "get");
    await runWithApp(h, loadCapabilities);

    for (const key of CAPABILITY_SETTINGS) expect(isSettingKey(key)).toBe(true);
    for (const [key] of get.mock.calls)
      expect(CAPABILITY_SETTINGS).toContain(key);
  });
});
