import { expect, type Page, test } from "./support/test";

async function expectPageToFit(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const { clientWidth, scrollWidth } = await page.evaluate(() => {
    const { clientWidth, scrollWidth } = document.documentElement;
    return { clientWidth, scrollWidth };
  });
  expect(scrollWidth, new URL(page.url()).pathname).toBe(clientWidth);
}

async function enlargeText(page: Page) {
  const root = page.locator("html");
  await expect(root).toHaveAttribute("style", /--header-height:/);
  await root.evaluate((element) => {
    element.style.fontSize = "200%";
  });
  await expect(root).toHaveCSS("font-size", "32px");
}

for (const width of [390, 768, 1440]) {
  test(`public pages fit a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/competitions", "/awareness", "/sign-in"]) {
      const response = await page.goto(path);
      expect(response?.ok(), path).toBe(true);
      await expectPageToFit(page);
    }
  });
}

test("credits and footer links fit a compact phone with enlarged text", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/credits");
  await enlargeText(page);
  await expectPageToFit(page);

  const credit = page.getByRole("main").getByRole("article").first();
  const title = credit.getByRole("heading", { level: 3 });
  const thumbnail = credit.getByRole("img");
  await expect(title).toBeVisible();
  await expect(thumbnail).toBeVisible();
  const [titleBox, thumbnailBox] = await Promise.all([
    title.boundingBox(),
    thumbnail.boundingBox(),
  ]);
  expect(titleBox!.y).toBeGreaterThanOrEqual(
    thumbnailBox!.y + thumbnailBox!.height
  );

  const policyLink = page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Child protection policy", exact: true });
  await policyLink.scrollIntoViewIfNeeded();
  await expect(policyLink).toBeInViewport({ ratio: 1 });
});

test("public content reflows on a compact phone with enlarged text", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of [
    "/",
    "/awareness",
    "/hurt-animal",
    "/help",
    "/schools",
    "/schools/class-pack",
    "/privacy",
    "/adopt",
    "/ngos",
    "/gallery",
    "/sign-in",
    "/sign-up",
  ]) {
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    await enlargeText(page);
    await expectPageToFit(page);
  }
});

test("filter selects stay readable when text is enlarged at tablet and desktop widths", async ({
  page,
}) => {
  for (const { path, width, openSummary } of [
    { path: "/gallery", width: 1024, openSummary: true },
    { path: "/adopt", width: 1024, openSummary: false },
    { path: "/ngos", width: 768, openSummary: false },
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    await expect(
      page.locator('template[id^="B:"], div[hidden][id^="S:"]')
    ).toHaveCount(0);
    await enlargeText(page);
    if (openSummary) {
      await page.locator("details summary").first().click();
    }
    await expectPageToFit(page);
    const { checked, cramped } = await page.evaluate(() => {
      const issues: string[] = [];
      let count = 0;
      for (const select of document.querySelectorAll("main form select")) {
        const rect = select.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        count++;
        const style = getComputedStyle(select);
        const fontSize = Number.parseFloat(style.fontSize);
        const padding =
          Number.parseFloat(style.paddingLeft) +
          Number.parseFloat(style.paddingRight);
        const innerWidth = rect.width - padding;
        if (innerWidth < fontSize * 4) {
          issues.push(
            `${select.id || select.getAttribute("name")}: inner=${Math.round(innerWidth)}px at font=${fontSize}px`
          );
        }
      }
      return { checked: count, cramped: issues };
    });
    expect(checked, `${path} visible filter selects`).toBeGreaterThan(0);
    expect(cramped, `${path} at ${width}px @ 200%`).toEqual([]);
  }
});

/**
 * Ends the failure message of each check that reads React's streaming
 * markers, which a React upgrade can change without breaking the page.
 */
const READS_REACT_MARKERS =
  '(this check reads React\'s streaming markers: <template id="B:n">, $RC("B:n"), <div hidden id="S:n"> and their timed reveal; after a React upgrade, check the HTML still has them)';

/**
 * The home page's HTML, as a visitor's browser gets it, after checking that
 * the response fills every Suspense hole its static shell leaves
 * (`<template id="B:n">`, filled by `$RC("B:n", …)`). A shell the request
 * can't resume leaves one open, and its visitor with the fallback.
 */
async function homeHtml(page: Page): Promise<string> {
  const html = await (await page.request.get("/")).text();
  const holes = [...html.matchAll(/<template id="(B:\d+)"/g)].map(
    ([, id]) => id
  );
  const filled = new Set(
    [...html.matchAll(/\$RC\("(B:\d+)"/g)].map(([, id]) => id)
  );
  expect(
    holes.filter((id) => !filled.has(id)),
    `Suspense holes left open ${READS_REACT_MARKERS}`
  ).toEqual([]);
  return html;
}

/** How many copies of the hero `html` holds: 2 while one streams over it. */
const heroCopies = (html: string) => html.split('id="home-title"').length - 1;

test("the homepage competition action fits on a compact phone", async ({
  page,
}) => {
  // The build has no database, so the server's first answer for / is the
  // build's shell: the repo's copy, with the published one streamed over
  // it. That request makes the server regenerate the shell with the
  // published copy in it, which every later visitor gets (see Live in
  // src/components/site/live.tsx). Both answers must be whole; measure
  // the one every later visitor gets.
  await homeHtml(page);
  await expect.poll(async () => heroCopies(await homeHtml(page))).toBe(1);

  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  const action = page
    .getByRole("main")
    .getByRole("link", { name: "See the competitions", exact: true });
  await expect(action).toBeVisible();
  const { top, bottom, left, right, height } = await action.evaluate((link) => {
    const { top, bottom, left, right, height } = link.getBoundingClientRect();
    return { top, bottom, left, right, height };
  });
  // The sample registration announcement adds height only on test sites.
  const announcement = page.getByRole("complementary", {
    name: "See the competition",
    exact: true,
  });
  const announcementHeight = (await announcement.count())
    ? ((await announcement.boundingBox())?.height ?? 0)
    : 0;
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom - announcementHeight).toBeLessThanOrEqual(568);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(right).toBeLessThanOrEqual(320);
  expect(height).toBeGreaterThanOrEqual(44);
  const { clientWidth, scrollWidth } = await page.evaluate(() => {
    const { clientWidth, scrollWidth } = document.documentElement;
    return { clientWidth, scrollWidth };
  });
  expect(clientWidth).toBe(320);
  expect(scrollWidth).toBe(clientWidth);

  // And it is painted once. React reveals the streamed parts of the page on
  // a timer after the first paint; a paused clock holds them back, so the
  // action first painted can be held before any of them replace what the
  // static shell showed.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const streamed = page.locator('div[hidden][id^="S:"]');
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    // The header's parts are streamed, so some wait to be revealed: the
    // clock really is holding them back.
    expect(
      await streamed.count(),
      `no streamed part is held back ${READS_REACT_MARKERS}`
    ).toBeGreaterThan(0);
    const painted = await action.elementHandle();
    await page.clock.runFor(1_000);
    await expect(
      streamed,
      `streamed parts are still held back ${READS_REACT_MARKERS}`
    ).toHaveCount(0);
    // A visitor tapping the action as the page settles must hit the same
    // link, still full size: never one torn out for a copy streamed later.
    expect(
      await action.evaluate((link, first) => link === first, painted)
    ).toBe(true);
    expect(
      await painted!.evaluate((link) => link.getBoundingClientRect().height)
    ).toBeGreaterThanOrEqual(44);
  } finally {
    await page.clock.resume();
  }
});

test("the landscape menu stays open through hydration, scrolls, and closes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 320 });
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });

  const trigger = page.getByRole("button", { name: "Menu", exact: true });
  const menu = page.getByRole("dialog", { name: "Menu" });
  const nav = menu.getByRole("navigation", { name: "Main" });
  const about = nav.getByRole("link", { name: "About", exact: true });
  const close = menu.getByRole("button", { name: "Close menu" });

  // React reveals the streamed parts of the page on a timer after the first
  // paint. A paused clock holds them back, so the tap always lands first.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const streamed = page.locator('div[hidden][id^="S:"]');

  try {
    // The native button works while the mobile connection loads the scripts.
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(streamed).not.toHaveCount(0);
    await trigger.click();
    await expect(menu).toBeVisible();
    // Revealing the streamed content must not close or replace the menu.
    await page.clock.runFor(1_000);
    await expect(streamed).toHaveCount(0);
    await expect(menu).toBeVisible();
  } finally {
    await page.clock.resume();
    scripts.resolve();
  }
  // HeaderHeightSync writes the measured height after hydration.
  await expect(page.locator("html")).toHaveAttribute(
    "style",
    /--header-height:/
  );
  await expect(menu).toBeVisible();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("link", { name: "Donate" })).toBeInViewport({
    ratio: 1,
  });
  await about.scrollIntoViewIfNeeded();
  await expect(about).toBeInViewport({ ratio: 1 });
  expect(await nav.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await trigger.click();
  await close.click();
  await expect(menu).toBeHidden();

  await trigger.click();
  await about.click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(menu).toBeHidden();
});

test("resizing an open menu hands focus to the desktop navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto("/about");
  await expect(page.locator("html")).toHaveAttribute(
    "style",
    /--header-height:/
  );

  const header = page.getByRole("banner");
  const trigger = header.getByRole("button", { name: "Menu", exact: true });
  const menu = page.getByRole("dialog", { name: "Menu" });
  await trigger.click();
  await expect(menu).toBeVisible();

  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(menu).toBeHidden();
  const desktopNav = header.getByRole("navigation", { name: "Main" });
  await expect(
    desktopNav.getByRole("link", { name: "About", exact: true })
  ).toBeFocused();
  await expectPageToFit(page);
  await desktopNav
    .getByRole("link", { name: "Take part", exact: true })
    .click();
  await expect(page).toHaveURL(/\/competitions$/);

  // The URL changes before the browser finishes the navigation transition.
  await page.evaluate(() => document.activeViewTransition?.finished);
  await page.setViewportSize({ width: 844, height: 320 });
  await trigger.click();
  await expect(menu).toBeVisible();
});

test("the menu remains usable when short and text is enlarged", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 320 });
  await page.goto("/");
  await enlargeText(page);

  const trigger = page.getByRole("button", { name: "Menu", exact: true });
  expect((await trigger.boundingBox())?.width).toBeGreaterThanOrEqual(44);
  await trigger.click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => el.scrollWidth)).toBe(
    await menu.evaluate((el) => el.clientWidth)
  );

  for (const control of [
    menu.getByRole("link", { name: "About" }),
    menu.getByRole("link", { name: "Donate" }),
    menu.getByRole("button", { name: "Close menu" }),
  ]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("responsive images carry sizes and intrinsic dimensions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [
    "/",
    "/competitions",
    "/schools",
    "/gallery",
    "/adopt",
    "/about",
    "/blog",
    "/contact",
    "/donate",
  ]) {
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    const issues = await page.evaluate(() => {
      const problems: string[] = [];
      for (const img of document.querySelectorAll("img")) {
        const src = img.getAttribute("src") ?? "(no src)";
        if (img.hasAttribute("srcset") && !img.getAttribute("sizes")?.trim()) {
          problems.push(`missing sizes on srcset image: ${src}`);
        }
        const style = getComputedStyle(img);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = img.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        const hasDimensions =
          img.hasAttribute("width") && img.hasAttribute("height");
        const isSizedFill =
          img.getAttribute("data-nimg") === "fill" &&
          rect.width > 0 &&
          rect.height > 0;
        if (!hasDimensions && !isSizedFill) {
          problems.push(`missing intrinsic dimensions: ${src}`);
        }
      }
      return problems;
    });
    expect(issues, path).toEqual([]);
  }
});
