import { expect, test, type Page } from "./support/test";

import {
  expectAccessible,
  expectAccessibleInDark,
  expectRendersAccessibly,
} from "./support/a11y";
import { freshEmail, readCode } from "./support/mailbox";

// sign up and sign in by email one-time code, reading the code from
// the preview's capture mailbox. Each test uses its own address, so runs and
// projects don't share codes or rate limits per address. (A fixed seeded
// address would hit its limit of 5 codes in 15 minutes on the 6th run
// against one preview database.) Seeded accounts signing in is proved at
// unit-test, and vercel-build fails if the seed does.

async function askForCode(
  page: Page,
  email: string,
  intent: "sign-in" | "sign-up" = "sign-in"
) {
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("status")).toContainText(
    intent === "sign-up"
      ? `If you can sign up with this address, you'll receive a code at ${email}.`
      : `We've sent a code to ${email}.`
  );
  await expect(page.locator("#code-hint")).not.toContainText(email);
}

async function enterCode(page: Page, code: string, button: string) {
  await page.getByRole("textbox", { name: "6-digit code" }).fill(code);
  await page.getByRole("button", { name: button }).click();
}

test("a visitor signs up by email code, signs out and signs back in", async ({
  page,
  request,
}, testInfo) => {
  const email = freshEmail(testInfo.project.name);

  await expectRendersAccessibly(page, "/sign-up");
  await expectAccessibleInDark(page, "/sign-up");
  await page.getByRole("textbox", { name: "Your name" }).fill("Asha Rao");
  await askForCode(page, email, "sign-up");
  await expectAccessible(page, "/sign-up, code step");

  const signUpCode = await readCode(request, email);
  await enterCode(page, signUpCode, "Create account");

  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/account/sessions");
  await expect(
    page.getByText(`You're signed in as Asha Rao (${email}).`)
  ).toBeVisible();
  await expectRendersAccessibly(page, "/account/sessions");
  await expectAccessibleInDark(page, "/account/sessions");

  await page
    .getByRole("region", { name: "Signed in on" })
    .getByRole("listitem")
    .filter({ hasText: "This device" })
    .getByRole("button", { name: /^Sign out/ })
    .click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await askForCode(page, email);
  await enterCode(page, await readCode(request, email, signUpCode), "Sign in");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/account/sessions");
  await expect(
    page.getByText(`You're signed in as Asha Rao (${email}).`)
  ).toBeVisible();
});

test("a wrong code is refused and named on the field", async ({
  page,
}, testInfo) => {
  const email = freshEmail(testInfo.project.name);
  await expectRendersAccessibly(page, "/sign-in");
  await expectAccessibleInDark(page, "/sign-in");
  await askForCode(page, email);
  await expectAccessible(page, "/sign-in, code step");

  await enterCode(page, "000000", "Sign in");

  const code = page.getByRole("textbox", { name: "6-digit code" });
  await expect(code).toHaveAttribute("aria-invalid", "true");
  await expect(code).toBeFocused();
  await expect(page.getByText("That code isn't right.")).toBeVisible();
  await expect(page.locator("#code-hint")).toContainText(email);
  await expectAccessible(page, "/sign-in, wrong code");
});

test("a visitor who opens the sessions page is sent to sign in", async ({
  page,
}) => {
  await page.goto("/account/sessions");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("sign-in and sign-up keep a recognised return path through intent switches", async ({
  page,
  request,
}, testInfo) => {
  const next = "/dashboard/invitations";
  const query = `?next=${encodeURIComponent(next)}`;
  await page.goto(`/sign-in${query}`);
  await page
    .getByRole("link", { name: "Create an account", exact: true })
    .click();
  await expect(page).toHaveURL(`/sign-up${query}`);
  const email = freshEmail(testInfo.project.name);
  await page.getByRole("textbox", { name: "Your name" }).fill("Asha Rao");
  await askForCode(page, email, "sign-up");
  const code = page.getByRole("textbox", { name: "6-digit code" });
  await expect(code).toHaveAttribute("autocomplete", "one-time-code");
  await expect(code).toBeFocused();
  await enterCode(page, await readCode(request, email), "Create account");
  await expect(page).toHaveURL(next);

  // Signed-in people need not fill another form, and unapproved return paths
  // must not be followed even when they come directly to an auth page.
  await page.goto("/sign-in?next=%2Fadmin");
  await expect(page).toHaveURL("/dashboard");
});
