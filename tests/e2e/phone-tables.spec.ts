import { type APIRequestContext, expect, type Page } from "@playwright/test";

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

const NEIGHBOURS_COMPETITION = "/competitions/neighbours-on-my-street";
const KINDER_SKIES_COMPETITION = "/competitions/kinder-skies";

const DEFAULT_CRITERIA = [
  { label: "Theme and message", weight: "30%", score: "0 to 10" },
  { label: "Creativity and originality", weight: "25%", score: "0 to 10" },
  { label: "Technique", weight: "25%", score: "0 to 10" },
  { label: "Presentation and effort", weight: "20%", score: "0 to 10" },
] as const;

const NEIGHBOURS_AGE_GROUPS = [
  { label: "Group A", range: "5 to 8" },
  { label: "Group B", range: "9 to 12" },
  { label: "Group C", range: "13 to 17" },
  { label: "Adults", range: "18 to 99" },
] as const;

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

async function expectNoDocumentOverflow(page: Page, label: string) {
  const { clientWidth, scrollWidth } = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(
    scrollWidth,
    `${label}: documentElement horizontal overflow`
  ).toBeLessThanOrEqual(clientWidth);
}

async function signInTableAuditStaff(
  page: Page,
  request: APIRequestContext,
  seedAccount: SeedAccount
) {
  trackPageRequests(page);
  const secret = generateTotpSecret();
  const email = await seedAccount({
    name: "Phone Table Auditor",
    grants: [
      { role: "finance", scope: { type: "global" } },
      { role: "content_manager", scope: { type: "global" } },
      { role: "super_admin", scope: { type: "global" } },
    ],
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
  await waitForPageReady(page);
  await waitForNetworkQuiet(page);
}

test("rubric criteria show weights and score ranges without horizontal scroll at 320px and 390px and deduplicate identical rubrics", async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const response = await gotoSettled(page, NEIGHBOURS_COMPETITION);
    expect(response?.ok()).toBe(true);
    await waitForPageReady(page);

    await expectNoDocumentOverflow(
      page,
      `${NEIGHBOURS_COMPETITION} at ${width}px`
    );

    const section = page.getByRole("region", {
      name: "Judging criteria for this competition",
    });
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();

    // NEIGH27 publishes identical rubrics for drawing, painting and photography;
    // identical rubrics must collapse into a single rendered rubric block.
    await expect(
      section
        .getByText("Theme and message", { exact: true })
        .filter({ visible: true }),
      `${NEIGHBOURS_COMPETITION} deduplicates 3 identical rubrics to 1 (${width}px)`
    ).toHaveCount(1);
    expect(
      await section.locator("table").count(),
      `${NEIGHBOURS_COMPETITION} renders one rubric table (${width}px)`
    ).toBe(1);

    // No visible container inside the judging criteria section should scroll sideways.
    const overflowingContainers = await section.evaluate((root) => {
      const problems: string[] = [];
      for (const el of [root, ...root.querySelectorAll("*")]) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (
          (style.overflowX === "auto" || style.overflowX === "scroll") &&
          el.scrollWidth > el.clientWidth + 1
        ) {
          problems.push(
            `${el.tagName.toLowerCase()} (scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth})`
          );
        }
      }
      return problems;
    });
    expect(
      overflowingContainers,
      `rubric horizontal scrollers at ${width}px`
    ).toEqual([]);

    // Every criterion's label, weight and score range must be visible inside
    // the viewport without clipping past the right edge.
    for (const criterion of DEFAULT_CRITERIA) {
      const labelEl = section
        .getByText(criterion.label, { exact: true })
        .filter({ visible: true })
        .first();
      await expect(labelEl).toBeVisible();
      const labelBox = await labelEl.boundingBox();
      expect(labelBox, `${criterion.label} box at ${width}px`).not.toBeNull();
      expect(labelBox!.x).toBeGreaterThanOrEqual(0);
      expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(width + 1);
    }

    for (const [weight, expectedCount] of [
      ["30%", 1],
      ["25%", 2],
      ["20%", 1],
    ] as const) {
      const weightMatches = section.getByText(weight).filter({ visible: true });
      await expect(
        weightMatches,
        `${weight} visible ${expectedCount}x at ${width}px`
      ).toHaveCount(expectedCount);
      for (const weightEl of await weightMatches.all()) {
        const box = await weightEl.boundingBox();
        expect(box, `${weight} box at ${width}px`).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
      }
    }

    const scoreMatches = section.getByText("0 to 10").filter({ visible: true });
    await expect(
      scoreMatches,
      `all 4 criterion score ranges visible at ${width}px`
    ).toHaveCount(4);
    for (const scoreEl of await scoreMatches.all()) {
      const box = await scoreEl.boundingBox();
      expect(box, `score range box at ${width}px`).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    }
  }

  // SKIES26 has a distinct drawing rubric (40/25/20/15) while painting and
  // craft share an identical rubric (30/25/25/20), so 3 disciplines collapse
  // into 2 rubric blocks.
  await page.setViewportSize({ width: 320, height: 844 });
  const skies = await gotoSettled(page, KINDER_SKIES_COMPETITION);
  expect(skies?.ok()).toBe(true);
  await waitForPageReady(page);
  await expectNoDocumentOverflow(page, `${KINDER_SKIES_COMPETITION} at 320px`);

  const skiesSection = page.getByRole("region", {
    name: "Judging criteria for this competition",
  });
  await expect(skiesSection).toBeVisible();
  await expect(
    skiesSection
      .getByText("Theme and message", { exact: true })
      .filter({ visible: true }),
    "SKIES26 deduplicates painting and craft into 2 total rubric blocks"
  ).toHaveCount(2);
  expect(
    await skiesSection.locator("table").count(),
    "SKIES26 renders two rubric tables"
  ).toBe(2);

  for (const weight of ["40%", "30%", "15%"]) {
    const el = skiesSection.getByText(weight).filter({ visible: true }).first();
    await expect(el).toBeVisible();
    const box = await el.boundingBox();
    expect(box, `SKIES26 ${weight} box at 320px`).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(321);
  }
});

test("categories table displays every age group at 320px without overflowing the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const response = await page.goto(NEIGHBOURS_COMPETITION);
  expect(response?.ok()).toBe(true);
  await waitForPageReady(page);
  await expectNoDocumentOverflow(page, `${NEIGHBOURS_COMPETITION} at 320px`);

  const table = page.getByRole("table", {
    name: "Categories by discipline and age group",
  });
  await expect(table).toBeVisible();
  await table.scrollIntoViewIfNeeded();

  const scrollerBounds = await table.evaluate((el) => {
    const scroller = el.closest<HTMLElement>("section.table-scroller-cue");
    const scrollerRect = scroller?.getBoundingClientRect();
    const tableRect = el.getBoundingClientRect();
    return {
      viewportWidth: window.innerWidth,
      tableLeft: tableRect.left,
      tableRight: tableRect.right,
      scrollerLeft: scrollerRect?.left ?? 0,
      scrollerRight: scrollerRect?.right ?? window.innerWidth,
    };
  });
  expect(scrollerBounds.scrollerLeft).toBeGreaterThanOrEqual(0);
  expect(scrollerBounds.scrollerRight).toBeLessThanOrEqual(321);

  for (const group of NEIGHBOURS_AGE_GROUPS) {
    for (const token of [group.label, group.range]) {
      const cell = table.locator("tbody td").filter({ hasText: token }).first();
      await expect(cell, `${token} visible at 320px`).toBeVisible();
      const box = await cell.boundingBox();
      expect(box, `${token} bounding box at 320px`).not.toBeNull();
      expect(
        box!.x,
        `${token} left edge inside viewport`
      ).toBeGreaterThanOrEqual(scrollerBounds.scrollerLeft - 1);
      expect(
        box!.x + box!.width,
        `${token} right edge fits inside 320px without scrolling`
      ).toBeLessThanOrEqual(Math.min(320, scrollerBounds.scrollerRight) + 1);
    }
  }

  for (const discipline of ["Drawing", "Painting", "Photography"]) {
    await expect(
      table.getByText(discipline, { exact: true }).first(),
      `${discipline} visible in categories table`
    ).toBeVisible();
  }
});

test("scrolling TableScroller containers keep overflow contained and never widen documentElement", async ({
  page,
  request,
  seedAccount,
}) => {
  test.setTimeout(120_000);
  await signInTableAuditStaff(page, request, seedAccount);

  const routes = ["/admin/ledger", "/admin/blog", "/admin/cms"] as const;
  let scrollingContainerCount = 0;

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of routes) {
      const response = await gotoSettled(page, path);
      expect(response?.ok(), `${path} at ${width}px`).toBe(true);
      await waitForPageReady(page);
      await expectNoDocumentOverflow(page, `${path} at ${width}px`);

      const scrollers = page.locator("section.table-scroller-cue");
      const count = await scrollers.count();
      expect(count, `${path} has at least one TableScroller`).toBeGreaterThan(
        0
      );

      for (let i = 0; i < count; i++) {
        const scroller = scrollers.nth(i);
        const info = await scroller.evaluate((el) => {
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const overflowing = el.scrollWidth > el.clientWidth + 1;
          let scrolledLeft = 0;
          if (overflowing) {
            const target = Math.min(80, el.scrollWidth - el.clientWidth);
            el.scrollLeft = target;
            scrolledLeft = el.scrollLeft;
          }
          return {
            visible:
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              rect.width > 0 &&
              rect.height > 0,
            position: style.position,
            overflowX: style.overflowX,
            backgroundImage: style.backgroundImage,
            right: rect.right,
            viewportWidth: window.innerWidth,
            overflowing,
            scrolledLeft,
            docClientWidth: document.documentElement.clientWidth,
            docScrollWidth: document.documentElement.scrollWidth,
          };
        });
        if (!info.visible) continue;

        expect(
          info.position,
          `${path} TableScroller[${i}] position: relative clips sr-only cells`
        ).toBe("relative");
        expect(["auto", "scroll"]).toContain(info.overflowX);
        expect(
          info.right,
          `${path} TableScroller[${i}] stays within ${width}px viewport`
        ).toBeLessThanOrEqual(info.viewportWidth + 1);
        expect(
          info.docScrollWidth,
          `${path} TableScroller[${i}] never widens documentElement`
        ).toBeLessThanOrEqual(info.docClientWidth);

        if (info.overflowing) {
          scrollingContainerCount += 1;
          expect(
            info.backgroundImage,
            `${path} overflowing TableScroller[${i}] renders scroll shadow cue`
          ).not.toBe("none");
          expect(
            info.scrolledLeft,
            `${path} overflowing TableScroller[${i}] scrolls internally`
          ).toBeGreaterThan(0);
        }
      }
    }
  }

  expect(
    scrollingContainerCount,
    "at least one admin TableScroller overflowed horizontally and stayed contained"
  ).toBeGreaterThan(0);
});
