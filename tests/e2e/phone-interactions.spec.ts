import {
  type APIRequestContext,
  type Browser,
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import {
  generateTotpSecret,
  totpCode,
} from "../../src/server/modules/second-factor/domain/totp";
import {
  gotoSettled,
  trackPageRequests,
  waitForNetworkQuiet,
} from "./support/phone-nav";
import { type SeedAccount, test } from "./support/seed-account";
import { signInByCode } from "./support/sign-in";

const OPEN_COMPETITION = "/competitions/neighbours-on-my-street";
const BLOG_POST_WITH_TOC = "/blog/kinder-skies-in-kite-season";

async function waitForTwoFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
}

async function waitForPageReady(page: Page) {
  await expect(page.locator("html")).toHaveAttribute(
    "style",
    /--header-height:/
  );
  await expect(
    page.locator('template[id^="B:"], div[hidden][id^="S:"]')
  ).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await waitForTwoFrames(page);
}

async function openTouchContext(browser: Browser, testInfo: TestInfo) {
  const { baseURL, storageState } = testInfo.project.use;
  return browser.newContext({
    baseURL,
    storageState,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
}

async function openDesktopContext(browser: Browser, testInfo: TestInfo) {
  const { baseURL, storageState } = testInfo.project.use;
  return browser.newContext({
    baseURL,
    storageState,
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "reduce",
  });
}

async function signInFinance(
  page: Page,
  request: APIRequestContext,
  seedAccount: SeedAccount
) {
  trackPageRequests(page);
  const secret = generateTotpSecret();
  const email = await seedAccount({
    name: "Phone Interaction Finance",
    grants: [{ role: "finance", scope: { type: "global" } }],
    totpSecret: secret,
  });
  await signInByCode(page, request, email);
  await gotoSettled(page, "/admin/ledger");
  await expect(page).toHaveURL(/\/auth\/second-factor\?/);
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(totpCode(secret, new Date()));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/admin\/ledger$/);
  await waitForNetworkQuiet(page);
}

test("coarse pointer touch targets meet 44px minimums on public pages", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const context = await openTouchContext(browser, testInfo);
  try {
    const page = await context.newPage();

    // 1. Footer links on /
    const home = await gotoSettled(page, "/");
    expect(home?.ok()).toBe(true);
    await waitForPageReady(page);
    const isCoarse = await page.evaluate(
      () => window.matchMedia("(pointer: coarse)").matches
    );
    expect(isCoarse, "touch context reports pointer: coarse").toBe(true);

    const footerIssues = await page
      .getByRole("contentinfo")
      .evaluate((footer) => {
        const links = [...footer.querySelectorAll<HTMLAnchorElement>("a")];
        const problems: string[] = [];
        for (const link of links) {
          const style = getComputedStyle(link);
          if (style.display === "none" || style.visibility === "hidden")
            continue;
          const rect = link.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          if (rect.height < 44) {
            problems.push(
              `${(link.textContent ?? "").trim() || link.getAttribute("href")} (${Math.round(rect.width)}x${Math.round(rect.height)}px)`
            );
          }
        }
        return { count: links.length, problems };
      });
    expect(footerIssues.count).toBeGreaterThan(10);
    expect(footerIssues.problems, "undersized footer links").toEqual([]);

    // 2. /awareness neighbour chips (mobile/touch entry point beside the rings)
    const awareness = await gotoSettled(page, "/awareness");
    expect(awareness?.ok()).toBe(true);
    await waitForPageReady(page);

    const neighbourChips = await page
      .locator("#neighbours")
      .evaluate((section) => {
        const rings = section.querySelector(
          'ul[aria-label="Neighbours in the picture"]'
        );
        return [
          ...section.querySelectorAll<HTMLAnchorElement>(
            'a[href^="#neighbour-"]'
          ),
        ]
          .filter((link) => !rings?.contains(link))
          .filter((link) => {
            const style = getComputedStyle(link);
            return style.display !== "none" && style.visibility !== "hidden";
          })
          .map((link) => {
            const rect = link.getBoundingClientRect();
            return {
              label: (link.textContent ?? "").trim(),
              href: link.getAttribute("href"),
              width: rect.width,
              height: rect.height,
            };
          });
      });
    expect(
      neighbourChips.length,
      "/awareness shows a touch chip for every street neighbour"
    ).toBe(10);
    const smallChips = neighbourChips.filter(
      (chip) => chip.width < 44 || chip.height < 44
    );
    expect(smallChips, "undersized /awareness neighbour chips").toEqual([]);

    // 3. Blog article TOC links
    const blog = await gotoSettled(page, BLOG_POST_WITH_TOC);
    expect(blog?.ok()).toBe(true);
    await waitForPageReady(page);

    const tocNav = page.getByRole("navigation", { name: "In this story" });
    await expect(tocNav).toBeVisible();
    const tocLinks = await tocNav.evaluate((nav) =>
      [...nav.querySelectorAll<HTMLAnchorElement>("a")].map((link) => {
        const rect = link.getBoundingClientRect();
        return {
          label: (link.textContent ?? "").trim(),
          width: rect.width,
          height: rect.height,
        };
      })
    );
    expect(tocLinks.length, "blog TOC has links").toBeGreaterThan(0);
    const smallTocLinks = tocLinks.filter(
      (link) => link.width < 44 || link.height < 44
    );
    expect(smallTocLinks, "undersized blog TOC links").toEqual([]);
  } finally {
    await context.close();
  }
});

test("coarse pointer touch targets on /admin/ledger entry numbers meet 44x44", async ({
  browser,
  request,
  seedAccount,
}, testInfo) => {
  const context = await openTouchContext(browser, testInfo);
  try {
    const page = await context.newPage();
    await signInFinance(page, request, seedAccount);
    await waitForPageReady(page);

    const table = page.getByRole("table", { name: "Ledger postings" });
    await expect(table).toBeVisible();
    const entryLinks = await table.evaluate((el) =>
      [
        ...el.querySelectorAll<HTMLAnchorElement>('tbody th[scope="row"] a'),
      ].map((link) => {
        const rect = link.getBoundingClientRect();
        return {
          text: (link.textContent ?? "").trim(),
          width: rect.width,
          height: rect.height,
        };
      })
    );
    expect(entryLinks.length, "seeded ledger entries exist").toBeGreaterThan(0);
    const smallEntryLinks = entryLinks.filter(
      (link) => link.width < 44 || link.height < 44
    );
    expect(smallEntryLinks, "undersized /admin/ledger entry links").toEqual([]);
  } finally {
    await context.close();
  }
});

type ControlStyleSnapshot = {
  matchesActive: boolean;
  backgroundColor: string;
  borderColor: string;
  color: string;
  filter: string;
  opacity: string;
  textDecorationLine: string;
};

async function readControlStyle(
  locator: Locator
): Promise<ControlStyleSnapshot> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      matchesActive: el.matches(":active"),
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      color: style.color,
      filter: style.filter,
      opacity: style.opacity,
      textDecorationLine: style.textDecorationLine,
    };
  });
}

async function measureActiveChange(page: Page, locator: Locator) {
  await page.mouse.move(0, 0);
  await locator.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" })
  );
  await waitForTwoFrames(page);

  const rest = await readControlStyle(locator);
  const box = await locator.boundingBox();
  expect(box, "control bounding box").not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  try {
    await waitForTwoFrames(page);
    const pressed = await readControlStyle(locator);
    return { rest, pressed };
  } finally {
    // Move off the target before releasing so links/buttons do not trigger click.
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
}

function hasVisualChange(
  rest: ControlStyleSnapshot,
  pressed: ControlStyleSnapshot
): boolean {
  return (
    pressed.backgroundColor !== rest.backgroundColor ||
    pressed.borderColor !== rest.borderColor ||
    pressed.color !== rest.color ||
    pressed.filter !== rest.filter ||
    pressed.opacity !== rest.opacity ||
    pressed.textDecorationLine !== rest.textDecorationLine
  );
}

test("tappable controls expose and apply :active pressed styles in light and dark themes", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const context = await openTouchContext(browser, testInfo);
  try {
    const page = await context.newPage();

    const home = await gotoSettled(page, "/");
    expect(home?.ok()).toBe(true);
    await waitForPageReady(page);

    // Confirm compiled CSS stylesheets contain :active rules.
    const activeRuleCount = await page.evaluate(() => {
      let count = 0;
      const walk = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (
            rule instanceof CSSStyleRule &&
            rule.selectorText.includes(":active")
          ) {
            count += 1;
          } else if ("cssRules" in rule) {
            walk((rule as CSSGroupingRule).cssRules);
          }
        }
      };
      for (const sheet of document.styleSheets) {
        try {
          walk(sheet.cssRules);
        } catch {
          // Ignore non-readable stylesheets if any.
        }
      }
      return count;
    });
    expect(activeRuleCount, "compiled :active CSS rules").toBeGreaterThan(0);

    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle("dark", mode === "dark");
      }, theme);
      await waitForTwoFrames(page);

      // Primary ButtonLink on /
      const heroCta = page
        .getByRole("main")
        .getByRole("link", { name: "See the competitions", exact: true });
      const primary = await measureActiveChange(page, heroCta);
      expect(
        primary.pressed.matchesActive,
        `primary CTA matches :active (${theme})`
      ).toBe(true);
      expect(
        primary.pressed.backgroundColor,
        `primary CTA background changes on :active (${theme})`
      ).not.toBe(primary.rest.backgroundColor);
      expect(
        primary.pressed.filter,
        `primary CTA brightness filter applies on :active (${theme})`
      ).toMatch(/brightness\(/);

      // Footer link on /
      const footerLink = page
        .getByRole("contentinfo")
        .getByRole("link", { name: "Child protection policy", exact: true });
      const footer = await measureActiveChange(page, footerLink);
      expect(
        footer.pressed.matchesActive,
        `footer link matches :active (${theme})`
      ).toBe(true);
      expect(
        hasVisualChange(footer.rest, footer.pressed),
        `footer link visual change on :active (${theme})`
      ).toBe(true);
    }

    // Secondary ButtonLink on competition page
    const competition = await gotoSettled(page, OPEN_COMPETITION);
    expect(competition?.ok()).toBe(true);
    await waitForPageReady(page);

    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle("dark", mode === "dark");
      }, theme);
      await waitForTwoFrames(page);

      const resultsLink = page
        .getByRole("main")
        .getByRole("link", { name: "Results", exact: true });
      const secondary = await measureActiveChange(page, resultsLink);
      expect(
        secondary.pressed.matchesActive,
        `secondary button matches :active (${theme})`
      ).toBe(true);
      expect(
        hasVisualChange(secondary.rest, secondary.pressed),
        `secondary button visual change on :active (${theme})`
      ).toBe(true);
    }

    // Primary submit <button> on /sign-in
    const signIn = await gotoSettled(page, "/sign-in");
    expect(signIn?.ok()).toBe(true);
    await waitForPageReady(page);

    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle("dark", mode === "dark");
      }, theme);
      await waitForTwoFrames(page);

      const submitButton = page.getByRole("button", {
        name: "Email me a code",
        exact: true,
      });
      const submit = await measureActiveChange(page, submitButton);
      expect(
        submit.pressed.matchesActive,
        `submit button matches :active (${theme})`
      ).toBe(true);
      expect(
        submit.pressed.backgroundColor,
        `submit button background changes on :active (${theme})`
      ).not.toBe(submit.rest.backgroundColor);
      expect(
        submit.pressed.filter,
        `submit button brightness filter applies on :active (${theme})`
      ).toMatch(/brightness\(/);
    }
  } finally {
    await context.close();
  }
});

async function computeMidCompetitionScrollY(page: Page): Promise<number> {
  const scrollY = await page.evaluate(() => {
    const takePart = document.getElementById("take-part");
    const heroCta = document.querySelector<HTMLElement>(
      'main a[href="#take-part"]'
    );
    if (!takePart || !heroCta) return null;
    const heroBottom = heroCta.getBoundingClientRect().bottom + window.scrollY;
    const takePartTop = takePart.getBoundingClientRect().top + window.scrollY;
    const earliest = Math.ceil(heroBottom + 80);
    const latest = Math.floor(takePartTop - window.innerHeight - 80);
    return earliest <= latest ? Math.floor((earliest + latest) / 2) : earliest;
  });
  expect(
    scrollY,
    "scroll offset between hero CTA and #take-part"
  ).not.toBeNull();
  return scrollY!;
}

test("mobile sticky primary action bar appears below hero CTA, hides at #take-part, and stays hidden on desktop", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  // Mobile (390x844): sticky bar appears only between hero CTA and #take-part.
  const mobileContext = await openTouchContext(browser, testInfo);
  try {
    const page = await mobileContext.newPage();
    const response = await page.goto(OPEN_COMPETITION);
    expect(response?.ok()).toBe(true);
    await waitForPageReady(page);

    const stickyBar = page.locator("[data-competition-sticky-cta]");
    await expect(stickyBar, "sticky CTA hidden at top of page").toBeHidden();

    const midScrollY = await computeMidCompetitionScrollY(page);
    await page.evaluate((y) => {
      window.scrollTo({ top: y, behavior: "instant" });
    }, midScrollY);
    await waitForTwoFrames(page);

    await expect(
      stickyBar,
      "sticky CTA visible once hero CTA scrolls out of view"
    ).toBeVisible();

    const barMetrics = await stickyBar.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        position: style.position,
        top: rect.top,
        bottom: rect.bottom,
        viewportHeight: window.innerHeight,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    expect(["fixed", "sticky"]).toContain(barMetrics.position);
    expect(barMetrics.top).toBeGreaterThanOrEqual(0);
    expect(barMetrics.bottom).toBeLessThanOrEqual(
      barMetrics.viewportHeight + 1
    );
    expect(barMetrics.scrollWidth).toBeLessThanOrEqual(barMetrics.clientWidth);

    const stickyAction = stickyBar.locator('a[href="#take-part"]').first();
    await expect(stickyAction).toBeVisible();
    const actionBox = await stickyAction.boundingBox();
    expect(actionBox?.height).toBeGreaterThanOrEqual(44);

    // Scrolling #take-part into view hides the sticky bar.
    await page.locator("#take-part").evaluate((section) => {
      section.scrollIntoView({ block: "start", behavior: "instant" });
    });
    await waitForTwoFrames(page);
    await expect(
      stickyBar,
      "sticky CTA hidden when #take-part is in view"
    ).toBeHidden();

    // Returning to the top of the page keeps the sticky bar hidden.
    await page.evaluate(() => {
      window.scrollTo({ top: 0, behavior: "instant" });
    });
    await waitForTwoFrames(page);
    await expect(
      stickyBar,
      "sticky CTA hidden back at top of page"
    ).toBeHidden();
  } finally {
    await mobileContext.close();
  }

  // Desktop (1280x800): sticky bar is never shown even when scrolled past hero.
  const desktopContext = await openDesktopContext(browser, testInfo);
  try {
    const page = await desktopContext.newPage();
    const response = await page.goto(OPEN_COMPETITION);
    expect(response?.ok()).toBe(true);
    await waitForPageReady(page);

    const stickyBar = page.locator("[data-competition-sticky-cta]");
    await expect(stickyBar, "sticky CTA hidden on desktop at y=0").toBeHidden();

    const midScrollY = await computeMidCompetitionScrollY(page);
    await page.evaluate((y) => {
      window.scrollTo({ top: y, behavior: "instant" });
    }, midScrollY);
    await waitForTwoFrames(page);
    await expect(
      stickyBar,
      "sticky CTA never visible on desktop when scrolled"
    ).toBeHidden();
  } finally {
    await desktopContext.close();
  }
});
