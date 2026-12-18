import { type APIRequestContext, expect, type Page } from "@playwright/test";

import {
  generateTotpSecret,
  totpCode,
} from "../../src/server/modules/second-factor/domain/totp";
import { SEED_SCOPES } from "../../src/server/seed/scopes";
import {
  gotoSettled,
  trackPageRequests,
  waitForNetworkQuiet,
} from "./support/phone-nav";
import { type SeedAccount, test } from "./support/seed-account";
import { signInByCode } from "./support/sign-in";

const SEEDED_COMPETITION_ID = "01938a00-0000-7000-8000-000000002101";

const PHONE_VIEWPORTS = [
  { label: "320x568", width: 320, height: 568, textScale: "100%" },
  { label: "390x844", width: 390, height: 844, textScale: "100%" },
  { label: "844x390", width: 844, height: 390, textScale: "100%" },
  { label: "360x740@200%", width: 360, height: 740, textScale: "200%" },
] as const;

type RouteCheck = {
  path: string;
  expectedStatus?: number;
  hasHeaderSync?: boolean;
};

const PUBLIC_ROUTES_GROUP_A: readonly RouteCheck[] = [
  { path: "/" },
  { path: "/about" },
  { path: "/awareness" },
  { path: "/competitions" },
  { path: "/competitions/neighbours-on-my-street" },
  { path: "/competitions/art-for-kindness/results" },
  { path: "/contact" },
];

const PUBLIC_ROUTES_GROUP_B: readonly RouteCheck[] = [
  { path: "/donate" },
  { path: "/safeguarding/report" },
  { path: "/adopt" },
  { path: "/ngos" },
  { path: "/events" },
  { path: "/blog" },
  {
    path: "/this-route-does-not-exist",
    expectedStatus: 404,
    hasHeaderSync: false,
  },
];

const SIGNED_IN_ROUTES_GROUP_A: readonly string[] = [
  "/dashboard",
  "/dashboard/certificates",
  "/institution/competitions",
  "/admin/blog",
  "/admin/cms",
  "/admin/templates",
  "/admin/templates/breach.authority_notice",
];

const SIGNED_IN_ROUTES_GROUP_B: readonly string[] = [
  "/admin/certificates",
  "/admin/settings",
  "/admin/audit",
  "/admin/privacy",
  "/admin/ledger",
  `/admin/competitions/${SEEDED_COMPETITION_ID}/duplicates`,
];

const DYNAMIC_CLS_ROUTES: readonly string[] = [
  "/competitions/neighbours-on-my-street",
  "/ngos",
  "/adopt",
];

async function waitForTwoFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
}

async function waitForPageReady(page: Page, hasHeaderSync = true) {
  if (hasHeaderSync) {
    await expect(page.locator("html")).toHaveAttribute(
      "style",
      /--header-height:/
    );
  }
  await expect(
    page.locator('template[id^="B:"], div[hidden][id^="S:"]')
  ).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await waitForTwoFrames(page);
}

async function expectHorizontalFit(page: Page, label: string) {
  const { clientWidth, scrollWidth, offenders } = await page.evaluate(() => {
    const client = document.documentElement.clientWidth;
    const scroll = document.documentElement.scrollWidth;
    const wide: string[] = [];
    if (scroll > client) {
      for (const el of document.querySelectorAll("*")) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.right > client + 1 && rect.width > 0 && rect.height > 0) {
          wide.push(
            `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} (right=${Math.round(rect.right)}px > ${client}px)`
          );
          if (wide.length >= 5) break;
        }
      }
    }
    return { clientWidth: client, scrollWidth: scroll, offenders: wide };
  });
  expect(
    scrollWidth,
    `${label}: scrollWidth (${scrollWidth}) exceeds clientWidth (${clientWidth})${offenders.length > 0 ? `; overflowing: ${offenders.join(", ")}` : ""}`
  ).toBeLessThanOrEqual(clientWidth);
}

async function checkRouteAcrossPhoneViewports(
  page: Page,
  { path, expectedStatus = 200, hasHeaderSync = true }: RouteCheck
) {
  await page.setViewportSize({ width: 320, height: 568 });
  const response = await gotoSettled(page, path);
  expect(response?.status(), `${path} status`).toBe(expectedStatus);
  await waitForPageReady(page, hasHeaderSync);

  const root = page.locator("html");
  for (const viewport of PHONE_VIEWPORTS) {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await root.evaluate((element, scale) => {
      element.style.fontSize = scale === "100%" ? "" : scale;
    }, viewport.textScale);
    if (viewport.textScale === "200%") {
      await expect(root).toHaveCSS("font-size", "32px");
    }
    await waitForTwoFrames(page);
    await expectHorizontalFit(page, `${path} at ${viewport.label}`);
  }
  await root.evaluate((element) => {
    element.style.fontSize = "";
  });
}

async function signInPhoneAuditStaff(
  page: Page,
  request: APIRequestContext,
  seedAccount: SeedAccount
) {
  trackPageRequests(page);
  const secret = generateTotpSecret();
  const email = await seedAccount({
    name: "Phone Layout Auditor",
    grants: [
      { role: "super_admin", scope: { type: "global" } },
      { role: "content_manager", scope: { type: "global" } },
      { role: "finance", scope: { type: "global" } },
      { role: "competition_manager", scope: { type: "global" } },
      {
        role: "institution_admin",
        scope: { type: "institution", id: SEED_SCOPES.institution.id },
      },
    ],
    totpSecret: secret,
  });
  await signInByCode(page, request, email);
  await gotoSettled(page, "/admin/blog");
  await expect(page).toHaveURL(/\/auth\/second-factor\?/);
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(totpCode(secret, new Date()));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/admin\/blog$/);
  await waitForNetworkQuiet(page);
}

test("public routes fit 320px, 390px, landscape and 200% text (part 1)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const route of PUBLIC_ROUTES_GROUP_A) {
    await checkRouteAcrossPhoneViewports(page, route);
  }
});

test("public routes fit 320px, 390px, landscape and 200% text (part 2)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const route of PUBLIC_ROUTES_GROUP_B) {
    await checkRouteAcrossPhoneViewports(page, route);
  }
});

test("signed-in workspace and content routes fit phone viewports and 200% text", async ({
  page,
  request,
  seedAccount,
}) => {
  test.setTimeout(120_000);
  await signInPhoneAuditStaff(page, request, seedAccount);
  for (const path of SIGNED_IN_ROUTES_GROUP_A) {
    await checkRouteAcrossPhoneViewports(page, { path });
    expect(new URL(page.url()).pathname, `${path} stayed on route`).toBe(path);
    await expect(
      page.getByRole("main").getByRole("heading", { level: 1 })
    ).toBeVisible();
  }
});

test("signed-in admin operations routes fit phone viewports and 200% text", async ({
  page,
  request,
  seedAccount,
}) => {
  test.setTimeout(120_000);
  await signInPhoneAuditStaff(page, request, seedAccount);
  for (const path of SIGNED_IN_ROUTES_GROUP_B) {
    await checkRouteAcrossPhoneViewports(page, { path });
    expect(new URL(page.url()).pathname, `${path} stayed on route`).toBe(path);
    await expect(
      page.getByRole("main").getByRole("heading", { level: 1 })
    ).toBeVisible();
  }
});

async function readHeaderMetrics(page: Page, selector: string) {
  return page.locator(selector).evaluate((header) => {
    const style = getComputedStyle(header);
    const rect = header.getBoundingClientRect();
    const cssHeaderHeight = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--header-height"
      )
    );
    const cssStickyHeight = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--header-sticky-height"
      )
    );
    return {
      position: style.position,
      height: rect.height,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
      cssHeaderHeight,
      cssStickyHeight,
      unpinnedAttr: document.documentElement.hasAttribute(
        "data-header-unpinned"
      ),
    };
  });
}

async function assertHeaderUnpinsWhenTallOrLandscape(
  page: Page,
  selector: string,
  label: string
) {
  // Landscape (844x390): header must unstick while --header-height stays set.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator("html").evaluate((el) => {
    el.style.fontSize = "";
  });
  await expect
    .poll(async () => {
      const metrics = await readHeaderMetrics(page, selector);
      return (
        metrics.cssHeaderHeight > 0 &&
        Math.abs(metrics.height - metrics.cssHeaderHeight) <= 2
      );
    })
    .toBe(true);
  const landscape = await readHeaderMetrics(page, selector);
  expect(
    landscape.cssHeaderHeight,
    `${label} landscape --header-height populated`
  ).toBeGreaterThan(0);
  expect(
    Math.abs(landscape.height - landscape.cssHeaderHeight),
    `${label} landscape --header-height matches header`
  ).toBeLessThanOrEqual(2);
  expect(
    landscape.position,
    `${label} landscape header is not fixed or sticky`
  ).toBe("relative");
  expect(
    landscape.cssStickyHeight,
    `${label} landscape --header-sticky-height is 0`
  ).toBe(0);

  // 200% text at 360x740: header must never stay fixed/sticky covering >25%
  // of the viewport height, while --header-height stays populated.
  await page.setViewportSize({ width: 360, height: 740 });
  const root = page.locator("html");
  await root.evaluate((el) => {
    el.style.fontSize = "200%";
  });
  await expect(root).toHaveCSS("font-size", "32px");
  await expect
    .poll(async () => {
      const metrics = await readHeaderMetrics(page, selector);
      return (
        metrics.cssHeaderHeight > 0 &&
        Math.abs(metrics.height - metrics.cssHeaderHeight) <= 2
      );
    })
    .toBe(true);
  const enlarged = await readHeaderMetrics(page, selector);
  expect(
    enlarged.cssHeaderHeight,
    `${label} 200% --header-height populated`
  ).toBeGreaterThan(0);
  expect(
    Math.abs(enlarged.height - enlarged.cssHeaderHeight),
    `${label} 200% --header-height matches header`
  ).toBeLessThanOrEqual(2);
  const isPinned =
    enlarged.position === "sticky" || enlarged.position === "fixed";
  if (enlarged.height > enlarged.viewportHeight * 0.25) {
    expect(
      isPinned,
      `${label} header (${Math.round(enlarged.height)}px > 25% of 740px) must unpin`
    ).toBe(false);
    expect(enlarged.unpinnedAttr, `${label} sets data-header-unpinned`).toBe(
      true
    );
  }
  expect(
    !isPinned || enlarged.height <= enlarged.viewportHeight * 0.25,
    `${label} pinned header must cover at most 25% of viewport height`
  ).toBe(true);

  await root.evaluate((el) => {
    el.style.fontSize = "";
  });
}

test("public and workspace headers unpin in landscape and at 200% text while keeping --header-height", async ({
  page,
  request,
  seedAccount,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const home = await gotoSettled(page, "/");
  expect(home?.ok()).toBe(true);
  await waitForPageReady(page);
  await assertHeaderUnpinsWhenTallOrLandscape(
    page,
    "[data-site-header]",
    "public /"
  );

  // Also verify landscape scrolling moves the unpinned public header off-screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await waitForTwoFrames(page);
  await page.evaluate(() => window.scrollTo({ top: 450, behavior: "instant" }));
  await waitForTwoFrames(page);
  const scrolledHeader = await readHeaderMetrics(page, "[data-site-header]");
  expect(scrolledHeader.bottom).toBeLessThanOrEqual(0);
  await waitForNetworkQuiet(page);

  // Signed-in workspace header behaves the same way.
  await page.setViewportSize({ width: 390, height: 844 });
  const email = await seedAccount({
    name: "Header Audit Member",
    grants: [],
  });
  await signInByCode(page, request, email);
  await waitForPageReady(page);
  await assertHeaderUnpinsWhenTallOrLandscape(
    page,
    "[data-workspace-header]",
    "workspace /dashboard"
  );
});

test("dynamic public pages keep CLS below 0.05 on mobile", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    type ShiftEntry = PerformanceEntry & {
      value: number;
      hadRecentInput: boolean;
    };
    const state = {
      supported:
        typeof PerformanceObserver !== "undefined" &&
        Array.isArray(PerformanceObserver.supportedEntryTypes) &&
        PerformanceObserver.supportedEntryTypes.includes("layout-shift"),
      cls: 0,
      sessionValue: 0,
      sessionEntries: [] as ShiftEntry[],
      minVisibleFooterTop: Number.POSITIVE_INFINITY,
      maxVisibleFooterJumpPx: 0,
    };
    (window as unknown as { __phoneCls?: typeof state }).__phoneCls = state;

    if (state.supported) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as ShiftEntry[]) {
          if (entry.hadRecentInput) continue;
          const first = state.sessionEntries[0];
          const last = state.sessionEntries.at(-1);
          if (
            first &&
            last &&
            entry.startTime - last.startTime < 1000 &&
            entry.startTime - first.startTime < 5000
          ) {
            state.sessionValue += entry.value;
            state.sessionEntries.push(entry);
          } else {
            state.sessionValue = entry.value;
            state.sessionEntries = [entry];
          }
          if (state.sessionValue > state.cls) {
            state.cls = state.sessionValue;
          }
        }
      });
      observer.observe({ type: "layout-shift", buffered: true });
    }

    // Track whether the footer is painted inside the initial viewport and later
    // jumps downward (catches Suspense fallback shifts in WebKit too, where
    // PerformanceObserver does not expose layout-shift).
    const sampleFooter = () => {
      const footer = document.querySelector("footer");
      if (!footer) return;
      const top = footer.getBoundingClientRect().top;
      if (top > 0 && top < window.innerHeight) {
        if (top < state.minVisibleFooterTop) {
          state.minVisibleFooterTop = top;
        }
      }
      if (Number.isFinite(state.minVisibleFooterTop)) {
        const jump = top - state.minVisibleFooterTop;
        if (jump > state.maxVisibleFooterJumpPx) {
          state.maxVisibleFooterJumpPx = jump;
        }
      }
    };
    const mutation = new MutationObserver(sampleFooter);
    document.addEventListener("DOMContentLoaded", () => {
      sampleFooter();
      if (document.body) {
        mutation.observe(document.body, { childList: true, subtree: true });
      }
    });
  });

  for (const path of DYNAMIC_CLS_ROUTES) {
    const response = await gotoSettled(page, path);
    expect(response?.ok(), path).toBe(true);
    await waitForPageReady(page);
    await expect(
      page.getByRole("main").getByRole("heading", { level: 1 })
    ).toBeVisible();
    await waitForTwoFrames(page);

    const metrics = await page.evaluate(() => {
      const state = (
        window as unknown as {
          __phoneCls?: {
            supported: boolean;
            cls: number;
            maxVisibleFooterJumpPx: number;
          };
        }
      ).__phoneCls;
      return {
        supported: state?.supported ?? false,
        cls: state?.cls ?? 0,
        maxVisibleFooterJumpPx: state?.maxVisibleFooterJumpPx ?? 0,
        viewportHeight: window.innerHeight,
      };
    });

    if (metrics.supported) {
      expect(metrics.cls, `${path} CLS`).toBeLessThan(0.05);
    }
    expect(
      metrics.maxVisibleFooterJumpPx,
      `${path} visible footer jump during load`
    ).toBeLessThanOrEqual(metrics.viewportHeight * 0.05);
    await expectHorizontalFit(page, `${path} at 390x844`);
  }
});
