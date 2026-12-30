import { expect } from "@playwright/test";

import { expectAccessible } from "./support/a11y";
import {
  answer,
  askHelper,
  helperPanel,
  helpSign,
  openHelper,
  stubHelper,
} from "./support/helper-api";
import {
  expectNoDocumentOverflow,
  openTouchContext,
  trackPageRequests,
  waitForNetworkQuiet,
} from "./support/phone-helpers";
import { test } from "./support/seed-account";
import { signInByCode } from "./support/sign-in";

// The helper on a phone with a touch screen, in WebKit too. The API is
// stubbed to protocol.ts (support/helper-api.ts).

test("helps on a phone: asks, points into the menu, and keeps out of the way", async ({
  browser,
  request,
  seedAccount,
}, testInfo) => {
  test.slow();
  const context = await openTouchContext(browser, testInfo);
  const page = await context.newPage();
  trackPageRequests(page);
  await stubHelper(page, () =>
    answer("I can show you.", [
      { kind: "show", target: "menu.dashboard", href: "/dashboard" },
    ])
  );
  const email = await seedAccount({ name: "Asha", grants: [] });
  await signInByCode(page, request, email);
  await waitForNetworkQuiet(page);

  const sign = helpSign(page);
  await expect(sign).toBeVisible();
  const box = (await sign.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(48);
  expect(box.width).toBeGreaterThanOrEqual(48);
  await expectNoDocumentOverflow(page, "the helper's sign");

  const panel = await openHelper(page);
  // The page can still be seen above it, and its keyboard stays down.
  expect((await panel.boundingBox())!.y).toBeGreaterThan(60);
  await expect(panel).toBeFocused();
  await expect(panel.getByRole("textbox")).not.toBeFocused();
  await expectAccessible(page, "the helper on a phone");
  await expectNoDocumentOverflow(page, "the helper's panel");

  await askHelper(page, "Where is my dashboard?");
  await expect(panel).toContainText("I can show you.");
  // The answer isn't left behind the keyboard.
  await expect(panel.getByRole("textbox")).not.toBeFocused();
  await panel.getByRole("link", { name: /^Show me/ }).tap();

  // The menu is a modal dialog: the ring and the words are inside it.
  const menu = page.getByRole("dialog", { name: "Navigation", exact: true });
  await expect(menu).toBeVisible();
  const coach = menu.getByRole("region", { name: "Help from Myna" });
  await expect(coach).toContainText("Your dashboard is here.");
  await expect(menu.locator("[data-helper-ink] path").first()).toBeVisible();
  await expect(menu.locator('[data-guide="menu.dashboard"]')).toBeFocused();
  await coach.getByRole("button", { name: "OK" }).tap();
  await expect(coach).toBeHidden();
  await menu.getByRole("button", { name: "Close navigation" }).tap();
  await expect(sign).toBeVisible();

  // While they type on the page, the sign leaves the room to the keyboard.
  await waitForNetworkQuiet(page);
  await page.goto("/institutions/register");
  await expect(sign).toBeVisible();
  const name = page.getByRole("textbox", { name: "Name of the institution" });
  await name.tap();
  await expect(sign).toBeHidden();
  await name.blur();
  await expect(sign).toBeVisible();
  await expect(helperPanel(page)).toBeHidden();
  await waitForNetworkQuiet(page);
  await context.close();
});
