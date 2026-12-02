import {
  expect,
  test,
  type Browser,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { expectAccessible, expectAccessibleInDark } from "./support/a11y";
import { freshEmail, freshLongEmail, readCode } from "./support/mailbox";

// #57: a member sees where they are signed in and signs out of one session,
// or all of them. Two browser contexts stand in for two devices.

/**
 * Another browser with this project's settings (base URL, bypass cookie),
 * at the project's screen size unless `viewport` is given.
 */
async function newDevice(
  browser: Browser,
  testInfo: TestInfo,
  viewport = testInfo.project.use.viewport
) {
  const { baseURL, storageState, userAgent } = testInfo.project.use;
  const context = await browser.newContext({
    baseURL,
    storageState,
    viewport,
    userAgent,
    reducedMotion: "reduce",
  });
  return context.newPage();
}

async function signInWithCode(
  page: Page,
  request: Parameters<typeof readCode>[0],
  email: string,
  after?: string
) {
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("status")).toContainText(email);
  const code = await readCode(request, email, after);
  await page.getByRole("textbox", { name: "6-digit code" }).fill(code);
  await page
    .getByRole("button", { name: /^(Create account|Sign in)$/ })
    .click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/account/sessions");
  return code;
}

test("a member signs out of another device, then everywhere", async ({
  browser,
  page,
  request,
}, testInfo) => {
  const email = freshEmail(testInfo.project.name);

  // First device: sign up.
  const laptop = await newDevice(browser, testInfo);
  await laptop.goto("/sign-up");
  await laptop.getByRole("textbox", { name: "Your name" }).fill("Meera Iyer");
  const firstCode = await signInWithCode(laptop, request, email);

  // Second device: sign in. Both sessions are listed; this one is marked.
  await page.goto("/sign-in");
  await signInWithCode(page, request, email, firstCode);
  const sessions = page
    .getByRole("region", { name: "Signed in on" })
    .getByRole("listitem");
  await expect(sessions).toHaveCount(2);
  await expect(sessions.filter({ hasText: "This device" })).toHaveCount(1);
  await expectAccessible(page, "/account/sessions with two sessions");
  await expectAccessibleInDark(page, "/account/sessions with two sessions");

  // Sign the first device out from the second.
  await sessions
    .filter({ hasNotText: "This device" })
    .getByRole("button", { name: /^Sign out/ })
    .click();
  await expect(sessions).toHaveCount(1);
  // The pressed button went with its row: the page says it worked, and
  // focus moves to that message instead of dropping to the top.
  // getByRole leaves out a page Next.js keeps hidden in <Activity> after
  // leaving it, which getByText would still find.
  const signedOut = page
    .getByRole("status")
    .filter({ hasText: "That device is signed out." });
  await expect(signedOut).toBeVisible();
  await expect(page.locator(":focus")).toContainText(
    "That device is signed out."
  );
  // The router refresh can render the notice before the title is restored.
  await expect(page).toHaveTitle("Your sessions · Friends of Animals");
  await expectAccessible(page, "/account/sessions after a sign-out");
  await expect(page).toHaveURL(/\/account\/sessions$/);

  // It says so once. Leaving and coming Back shows the page Next.js kept,
  // without the notice; so do a reload and a link that claims a sign-out.
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Visit website" })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await page.goBack();
  await expect(page).toHaveURL(/\/account\/sessions$/);
  await expect(sessions).toHaveCount(1);
  await expect(signedOut).toHaveCount(0);
  await page.reload();
  await expect(sessions).toHaveCount(1);
  await expect(signedOut).toHaveCount(0);
  await page.goto("/account/sessions?signedOut=x");
  await expect(sessions).toHaveCount(1);
  await expect(signedOut).toHaveCount(0);
  await laptop.goto("/account/sessions");
  await expect(laptop).toHaveURL(/\/sign-in$/);

  // Sign out everywhere: this device too.
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/account/sessions");
  await expect(page).toHaveURL(/\/sign-in$/);

  await laptop.context().close();
});

test("a long address doesn't push the sessions page sideways at 320 px", async ({
  browser,
  request,
}, testInfo) => {
  const email = freshLongEmail(testInfo.project.name);
  const narrow = await newDevice(browser, testInfo, {
    width: 320,
    height: 640,
  });

  await narrow.goto("/sign-up");
  await narrow.getByRole("textbox", { name: "Your name" }).fill("Meera Iyer");
  await signInWithCode(narrow, request, email);
  await expect(narrow.getByText(`(${email})`)).toBeVisible();

  const { scrollWidth, clientWidth } = await narrow.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, "page width at 320 px").toBeLessThanOrEqual(clientWidth);

  await narrow.context().close();
});

test("workspace sign-out ends only the current browser session", async ({
  browser,
  page,
  request,
}, testInfo) => {
  const email = freshEmail(testInfo.project.name);
  const otherDevice = await newDevice(browser, testInfo);
  await otherDevice.goto("/sign-up");
  await otherDevice
    .getByRole("textbox", { name: "Your name" })
    .fill("Asha Rao");
  const previous = await signInWithCode(otherDevice, request, email);

  await page.goto("/sign-in");
  await signInWithCode(page, request, email, previous);
  await page.goto("/dashboard");

  // The same current-session action is reachable in both workspace layouts.
  const banner = page.getByRole("banner");
  const navigation = banner.getByRole("button", {
    name: "Navigation",
    exact: true,
  });
  if (await navigation.isVisible()) {
    await navigation.click();
    await page
      .getByRole("dialog", { name: "Navigation" })
      .getByRole("button", { name: "Sign out", exact: true })
      .click();
  } else {
    await banner.getByRole("button", { name: "Sign out", exact: true }).click();
  }
  await expect(page).toHaveURL("/sign-in");
  // The sign-in page must already be interactive; a hidden modal retained by
  // the previous route group must not leave the new document inert.
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  const emailField = page.getByRole("textbox", { name: "Email address" });
  await emailField.click();
  await expect(emailField).toBeFocused();
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/sign-in");

  await otherDevice.reload();
  await expect(otherDevice).toHaveURL("/account/sessions");
  const sessions = otherDevice
    .getByRole("region", { name: "Signed in on" })
    .getByRole("listitem");
  await expect(sessions).toHaveCount(1);
  await expect(sessions.filter({ hasText: "This device" })).toHaveCount(1);
  await otherDevice.context().close();
});
