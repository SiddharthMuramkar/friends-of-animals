import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
} from "@playwright/test";

import type { Grant } from "../../../src/server/access/domain/roles";
import {
  generateTotpSecret,
  totpCode,
} from "../../../src/server/modules/second-factor/domain/totp";
import {
  gotoSettled,
  trackPageRequests,
  waitForNetworkQuiet,
} from "./phone-nav";
import type { SeedAccount } from "./seed-account";
import { signInByCode } from "./sign-in";

export { gotoSettled, trackPageRequests, waitForNetworkQuiet };

export async function waitForTwoFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
}

export async function waitForPageReady(
  page: Page,
  hasHeaderSync = true
): Promise<void> {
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

export async function expectNoDocumentOverflow(
  page: Page,
  label: string
): Promise<void> {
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

export async function openTouchContext(
  browser: Browser,
  testInfo: TestInfo
): Promise<BrowserContext> {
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

export async function openDesktopContext(
  browser: Browser,
  testInfo: TestInfo
): Promise<BrowserContext> {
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

export type StaffSignInOptions = {
  name: string;
  grants: Grant[];
  landingPath: string;
};

export async function signInStaffWithTotp(
  page: Page,
  request: APIRequestContext,
  seedAccount: SeedAccount,
  { name, grants, landingPath }: StaffSignInOptions
): Promise<string> {
  trackPageRequests(page);
  const secret = generateTotpSecret();
  const email = await seedAccount({ name, grants, totpSecret: secret });
  await signInByCode(page, request, email);
  await gotoSettled(page, landingPath);
  await expect(page).toHaveURL(/\/auth\/second-factor\?/);
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(totpCode(secret, new Date()));
  await page.getByRole("button", { name: "Continue" }).click();
  const escapedPath = landingPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(page).toHaveURL(new RegExp(`${escapedPath}$`));
  await waitForPageReady(page);
  await waitForNetworkQuiet(page);
  return email;
}
