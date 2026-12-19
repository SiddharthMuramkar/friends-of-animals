import AxeBuilder from "@axe-core/playwright";

import { expectAccessible, expectAccessibleInDark } from "./support/a11y";
import { expect, type Page, test } from "./support/test";

const COLORFUL_ROUTES = ["/adopt", "/gallery", "/about", "/donate"] as const;
const A11Y_ROUTES = ["/", ...COLORFUL_ROUTES] as const;

/** Parses the alpha channel (0..1) of rgb(), rgba(), oklch(), or color(). */
function parseCssAlpha(color: string): number {
  const value = color.trim().toLowerCase();
  if (value === "" || value === "transparent") return 0;

  const slashMatch = value.match(/\/\s*([\d.]+%?)\s*\)$/);
  if (slashMatch) {
    const raw = slashMatch[1];
    return raw.endsWith("%")
      ? Number.parseFloat(raw) / 100
      : Number.parseFloat(raw);
  }

  const commaMatch = value.match(
    /^[a-z]+\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([\d.]+%?)\s*\)$/
  );
  if (commaMatch) {
    const raw = commaMatch[1];
    return raw.endsWith("%")
      ? Number.parseFloat(raw) / 100
      : Number.parseFloat(raw);
  }

  if (/^[a-z]+\([^)]+\)$/.test(value)) {
    return 1;
  }

  throw new Error(`Unrecognised CSS colour format: "${color}"`);
}

async function waitForTwoFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
}

// Waits for the header height sync and for every streamed Suspense boundary
// to be revealed. Until then a page's opening band can be the static fallback,
// which React detaches on reveal; reading a detached element's computed style
// gives empty strings ("/about ::before height" NaN).
async function waitForPageReady(page: Page) {
  await expect(page.locator("html")).toHaveAttribute(
    "style",
    /--header-height:/
  );
  await expect(
    page.locator('template[id^="B:"], div[hidden][id^="S:"]')
  ).toHaveCount(0);
}

async function readGlassSurface(page: Page, selector: string) {
  return page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    const standardFilter = style.backdropFilter;
    const webkitFilter = style.getPropertyValue("-webkit-backdrop-filter");
    const backdropFilter =
      standardFilter && standardFilter !== "none"
        ? standardFilter
        : webkitFilter && webkitFilter !== "none"
          ? webkitFilter
          : standardFilter || webkitFilter || "none";
    const cssHeaderHeight = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--header-height"
      )
    );
    return {
      position: style.position,
      top: style.top,
      backdropFilter,
      backgroundColor: style.backgroundColor,
      height: element.getBoundingClientRect().height,
      cssHeaderHeight,
    };
  });
}

async function expectDialogAccessible(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, help, nodes }) => ({
      id,
      help,
      targets: nodes.map((node) => ({
        target: node.target.join(" "),
        detail: node.failureSummary,
      })),
    })),
    `axe violations on ${label}`
  ).toEqual([]);
}

test("desktop liquid glass surface, translucency, and sticky geometry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = await page.goto("/");
  expect(response?.ok()).toBe(true);
  await waitForPageReady(page);

  const light = await readGlassSurface(page, "[data-site-header]");
  expect(light.position).toBe("sticky");
  expect(light.top).toBe("0px");
  expect(light.backdropFilter).toMatch(/blur\(/);
  expect(light.backdropFilter).toMatch(/saturate\(/);
  const lightAlpha = parseCssAlpha(light.backgroundColor);
  expect(lightAlpha).toBeGreaterThan(0);
  expect(lightAlpha).toBeLessThan(1);
  expect(light.height).toBeGreaterThan(0);
  expect(Math.abs(light.height - light.cssHeaderHeight)).toBeLessThanOrEqual(2);

  const banner = page.getByRole("banner");
  await banner
    .getByRole("button", { name: "Switch to dark theme", exact: true })
    .click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await waitForTwoFrames(page);

  const dark = await readGlassSurface(page, "[data-site-header]");
  expect(dark.backdropFilter).toMatch(/blur\(/);
  expect(dark.backdropFilter).toMatch(/saturate\(/);
  const darkAlpha = parseCssAlpha(dark.backgroundColor);
  expect(darkAlpha).toBeGreaterThan(0);
  expect(darkAlpha).toBeLessThan(1);
  expect(dark.backgroundColor).not.toBe(light.backgroundColor);

  await banner
    .getByRole("button", { name: "Switch to light theme", exact: true })
    .click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});

test("top-of-page color bleed on colorful routes and disabled on /safeguarding", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const path of COLORFUL_ROUTES) {
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    await waitForPageReady(page);

    const bleed = await page
      .locator("[data-public-shell] main > section.section-band")
      .first()
      .evaluate((band) => {
        const before = getComputedStyle(band, "::before");
        const cssHeaderHeight = Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            "--header-height"
          )
        );
        return {
          content: before.content,
          display: before.display,
          height: Number.parseFloat(before.height),
          backgroundColor: before.backgroundColor,
          cssHeaderHeight,
        };
      });

    expect(bleed.content, `${path} ::before content`).not.toBe("none");
    expect(bleed.display, `${path} ::before display`).not.toBe("none");
    expect(bleed.height, `${path} ::before height`).toBeGreaterThan(0);
    expect(
      Math.abs(bleed.height - bleed.cssHeaderHeight),
      `${path} ::before height matches --header-height`
    ).toBeLessThanOrEqual(2);
    expect(
      parseCssAlpha(bleed.backgroundColor),
      `${path} ::before non-transparent background`
    ).toBeGreaterThan(0);
  }

  const safeguarding = await page.goto("/safeguarding");
  expect(safeguarding?.ok(), "/safeguarding").toBe(true);
  await waitForPageReady(page);
  await expect(page.locator("html")).toHaveAttribute(
    "data-quick-exit",
    "shown"
  );

  const header = page.locator("[data-site-header]");
  const quickExitBar = page.locator("[data-quick-exit-bar]");
  await expect(quickExitBar).toBeVisible();

  const [headerBox, quickExitBox] = await Promise.all([
    header.boundingBox(),
    quickExitBar.boundingBox(),
  ]);
  expect(headerBox).not.toBeNull();
  expect(quickExitBox).not.toBeNull();
  expect(quickExitBox!.y).toBeGreaterThanOrEqual(
    headerBox!.y + headerBox!.height - 2
  );
  expect(quickExitBox!.y).toBeLessThanOrEqual(
    headerBox!.y + headerBox!.height + 2
  );

  const safeguardingBleed = await page
    .locator("[data-public-shell] main > section.section-band")
    .first()
    .evaluate((band) => {
      const before = getComputedStyle(band, "::before");
      return { content: before.content, display: before.display };
    });
  expect(
    safeguardingBleed.display === "none" ||
      safeguardingBleed.content === "none",
    "/safeguarding disables top-band bleed"
  ).toBe(true);
});

for (const path of A11Y_ROUTES) {
  test(`accessibility on ${path} in light and dark mode at y=0 and scrolled`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    await waitForPageReady(page);

    await expectAccessible(page, `${path} at y=0`);
    await expectAccessibleInDark(page, `${path} at y=0`);

    await page.evaluate(async () => {
      window.scrollTo({ top: 480, behavior: "instant" });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    });

    await expectAccessible(page, `${path} scrolled`);
    await expectAccessibleInDark(page, `${path} scrolled`);
  });
}

test("mobile liquid glass drawer opens cleanly, blurs backdrop, and stays accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await page.goto("/");
  expect(response?.ok()).toBe(true);
  await waitForPageReady(page);

  await expectAccessible(page, "/ mobile");
  await expectAccessibleInDark(page, "/ mobile");

  const banner = page.getByRole("banner");
  const trigger = banner.getByRole("button", { name: "Menu", exact: true });
  await trigger.click();

  const menu = page.locator("dialog#mobile-menu");
  await expect(menu).toBeVisible();

  const lightDrawer = await readGlassSurface(page, "dialog#mobile-menu");
  expect(lightDrawer.backdropFilter).toMatch(/blur\(/);
  expect(lightDrawer.backdropFilter).toMatch(/saturate\(/);
  const lightAlpha = parseCssAlpha(lightDrawer.backgroundColor);
  expect(lightAlpha).toBeGreaterThan(0);
  expect(lightAlpha).toBeLessThan(1);

  // Native showModal() makes <main> outside <dialog> inert in Playwright's
  // ARIA tree, so audit the open modal drawer directly with full axe rules.
  await expectDialogAccessible(page, "mobile glass drawer (light)");

  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
  });
  await waitForTwoFrames(page);

  const darkDrawer = await readGlassSurface(page, "dialog#mobile-menu");
  expect(darkDrawer.backdropFilter).toMatch(/blur\(/);
  const darkAlpha = parseCssAlpha(darkDrawer.backgroundColor);
  expect(darkAlpha).toBeGreaterThan(0);
  expect(darkAlpha).toBeLessThan(1);

  await expectDialogAccessible(page, "mobile glass drawer (dark)");

  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
  });
  await waitForTwoFrames(page);

  await menu.getByRole("button", { name: "Close menu" }).click();
  await expect(menu).toBeHidden();
});

test("prefers-reduced-transparency degrades header and mobile drawer to opaque surfaces", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = await page.goto("/adopt");
  expect(response?.ok()).toBe(true);
  await waitForPageReady(page);

  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-transparency", value: "reduce" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    });
    await waitForTwoFrames(page);

    const mediaMatches = await page.evaluate(
      () => window.matchMedia("(prefers-reduced-transparency: reduce)").matches
    );
    expect(mediaMatches).toBe(true);

    const reducedLight = await readGlassSurface(page, "[data-site-header]");
    expect(reducedLight.backdropFilter).toBe("none");
    expect(parseCssAlpha(reducedLight.backgroundColor)).toBe(1);

    const hiddenDecorations = await page.evaluate(() => {
      const header = document.querySelector("[data-site-header]");
      const band = document.querySelector(
        "[data-public-shell] main > section.section-band"
      );
      return {
        headerBefore: header
          ? getComputedStyle(header, "::before").display
          : null,
        headerAfter: header
          ? getComputedStyle(header, "::after").display
          : null,
        bandBleed: band ? getComputedStyle(band, "::before").display : null,
      };
    });
    expect(hiddenDecorations.headerBefore).toBe("none");
    expect(hiddenDecorations.headerAfter).toBe("none");
    expect(hiddenDecorations.bandBleed).toBe("none");

    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
    });
    await waitForTwoFrames(page);

    const reducedDark = await readGlassSurface(page, "[data-site-header]");
    expect(reducedDark.backdropFilter).toBe("none");
    expect(parseCssAlpha(reducedDark.backgroundColor)).toBe(1);

    await page.evaluate(() => {
      document.documentElement.classList.remove("dark");
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await waitForTwoFrames(page);

    const banner = page.getByRole("banner");
    await banner.getByRole("button", { name: "Menu", exact: true }).click();
    const menu = page.locator("dialog#mobile-menu");
    await expect(menu).toBeVisible();

    const reducedDrawer = await readGlassSurface(page, "dialog#mobile-menu");
    expect(reducedDrawer.backdropFilter).toBe("none");
    expect(parseCssAlpha(reducedDrawer.backgroundColor)).toBe(1);

    const dividerBorders = await menu.locator("nav").evaluate((nav) => ({
      topDivider: nav.previousElementSibling
        ? getComputedStyle(nav.previousElementSibling).borderBottomColor
        : null,
      bottomDivider: nav.nextElementSibling
        ? getComputedStyle(nav.nextElementSibling).borderTopColor
        : null,
    }));
    expect(dividerBorders.topDivider).not.toBeNull();
    expect(dividerBorders.bottomDivider).not.toBeNull();
    expect(parseCssAlpha(dividerBorders.topDivider!)).toBe(1);
    expect(parseCssAlpha(dividerBorders.bottomDivider!)).toBe(1);

    await menu.getByRole("button", { name: "Close menu" }).click();
    await expect(menu).toBeHidden();
  } finally {
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await cdp.detach();
  }
});

test("prefers-contrast: more degrades header cleanly to opaque high-contrast surface", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = await page.goto("/adopt");
  expect(response?.ok()).toBe(true);
  await waitForPageReady(page);

  try {
    await page.emulateMedia({ contrast: "more" });
    await waitForTwoFrames(page);

    const mediaMatches = await page.evaluate(
      () => window.matchMedia("(prefers-contrast: more)").matches
    );
    expect(mediaMatches).toBe(true);

    const contrastLight = await readGlassSurface(page, "[data-site-header]");
    expect(contrastLight.backdropFilter).toBe("none");
    expect(parseCssAlpha(contrastLight.backgroundColor)).toBe(1);

    const hiddenDecorations = await page.evaluate(() => {
      const header = document.querySelector("[data-site-header]");
      const band = document.querySelector(
        "[data-public-shell] main > section.section-band"
      );
      return {
        headerBefore: header
          ? getComputedStyle(header, "::before").display
          : null,
        headerAfter: header
          ? getComputedStyle(header, "::after").display
          : null,
        bandBleed: band ? getComputedStyle(band, "::before").display : null,
      };
    });
    expect(hiddenDecorations.headerBefore).toBe("none");
    expect(hiddenDecorations.headerAfter).toBe("none");
    expect(hiddenDecorations.bandBleed).toBe("none");

    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
    });
    await waitForTwoFrames(page);

    const contrastDark = await readGlassSurface(page, "[data-site-header]");
    expect(contrastDark.backdropFilter).toBe("none");
    expect(parseCssAlpha(contrastDark.backgroundColor)).toBe(1);

    await page.evaluate(() => {
      document.documentElement.classList.remove("dark");
    });
  } finally {
    await page.emulateMedia({ contrast: "no-preference" });
  }
});
