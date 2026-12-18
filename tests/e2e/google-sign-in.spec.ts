import { randomBytes } from "node:crypto";

import { totpCode } from "../../src/server/modules/second-factor/domain/totp";
import { expectAccessible, expectAccessibleInDark } from "./support/a11y";
import { test } from "./support/seed-account";
import { newDevice, signInByCode } from "./support/sign-in";
import { expect, type Locator, type Page } from "./support/test";

async function setGoogle(card: Locator, value: "On" | "Off") {
  const current = card.getByRole("definition").first();
  if ((await current.textContent()) === value) return;
  await card.getByRole("radio", { name: value }).check();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(current).toHaveText(value);
}

async function pendingCallback(
  page: Page,
  intent: "sign-in" | "sign-up" = "sign-in"
) {
  const path =
    intent === "sign-up" ? "/sign-in/google?intent=sign-up" : "/sign-in/google";
  const response = await page.request.get(path, {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  const callback = new URL(
    response.headers()["location"] ?? "",
    response.url()
  );
  expect(callback.pathname).toBe("/sign-in/google/callback");
  return callback;
}

test("an existing member can sign in through the Google fake", async ({
  browser,
  page,
  request,
  seedAccount,
}, testInfo) => {
  const totpSecret = randomBytes(20);
  const email = await seedAccount({
    name: "Google Sign-in Settings Admin",
    grants: [{ role: "super_admin", scope: { type: "global" } }],
    totpSecret,
  });
  const admin = await newDevice(browser, testInfo);
  try {
    await signInByCode(admin, request, email);
    await admin.goto("/admin/settings");
    await expect(admin).toHaveURL(/\/auth\/second-factor\?/);
    await expectAccessible(admin, "/auth/second-factor");
    await admin
      .getByRole("textbox", { name: "6-digit code" })
      .fill(totpCode(totpSecret, new Date()));
    await admin.getByRole("button", { name: "Continue" }).click();
    await expect(admin).toHaveURL(/\/admin\/settings$/);
    await expect(
      admin.getByRole("heading", { name: "All settings" })
    ).toBeVisible();

    const authGroupButton = admin
      .getByRole("region", { name: "All settings" })
      .locator("button[aria-expanded]")
      .filter({ has: admin.getByText("Sign-in and access", { exact: true }) });
    if (
      (await authGroupButton.isVisible()) &&
      (await authGroupButton.getAttribute("aria-expanded")) !== "true"
    ) {
      await authGroupButton.click();
      await expect(authGroupButton).toHaveAttribute("aria-expanded", "true");
    }
    const card = admin.getByRole("article", { name: "Sign-in with Google" });
    const previous =
      (await card.getByRole("definition").first().textContent()) === "On"
        ? "On"
        : "Off";
    await expectAccessible(admin, "/admin/settings");
    const googleLink = page.getByRole("link", { name: "Continue with Google" });
    const signInError = page.getByRole("main").getByRole("alert");
    try {
      await setGoogle(card, "On");
      await page.goto("/sign-in");
      await expect(googleLink).toBeVisible();
      await setGoogle(card, "Off");
      await page.goto("/sign-in");
      await expect(
        page.getByRole("button", { name: "Email me a code" })
      ).toBeVisible();
      await expect(googleLink).toHaveCount(0);
      for (const path of ["/sign-in/google", "/sign-in/google/callback"]) {
        await page.goto(path);
        await expect(page).toHaveURL(/\/sign-in\?googleError=unavailable$/);
        await expect(signInError).toContainText(
          "Google sign-in is unavailable right now."
        );
      }

      await setGoogle(card, "On");
      await page.goto("/sign-up");
      await expect(
        page.getByRole("button", { name: "Email me a code" })
      ).toBeVisible();
      await expect(googleLink).toBeVisible();
      await expect(googleLink).toHaveAttribute(
        "href",
        "/sign-in/google?intent=sign-up"
      );
      await expectAccessible(page, "/sign-up with Google");
      await expectAccessibleInDark(page, "/sign-up with Google");

      const signUpCancel = await pendingCallback(page, "sign-up");
      signUpCancel.searchParams.delete("code");
      signUpCancel.searchParams.set("error", "access_denied");
      await page.goto(signUpCancel.href);
      await expect(page).toHaveURL(/\/sign-up\?googleError=cancelled$/);
      await expect(signInError).toContainText("Google sign-in was cancelled.");
      await expectAccessible(page, "/sign-up with a Google error");

      await page.goto("/sign-in/google/callback?code=unused");
      await expect(page).toHaveURL(/\/sign-in\?googleError=invalid_state$/);
      await expect(signInError).toContainText("Please start again.");
      await expectAccessible(page, "/sign-in with a Google error");

      const callback = await pendingCallback(page);
      const state = callback.searchParams.get("state") ?? "";
      const wrongState = (state.startsWith("A") ? "B" : "A") + state.slice(1);
      callback.searchParams.set("state", wrongState);
      callback.searchParams.delete("code");
      callback.searchParams.set("error", "access_denied");
      await page.goto(callback.href);
      await expect(page).toHaveURL(/\/sign-in\?googleError=invalid_state$/);
      await expect(signInError).toContainText("Please start again.");

      callback.searchParams.set("state", state);
      await page.goto(callback.href);
      await expect(page).toHaveURL(/\/sign-in\?googleError=cancelled$/);
      await expect(signInError).toContainText("Google sign-in was cancelled.");

      const providerFailure = await pendingCallback(page);
      providerFailure.searchParams.delete("code");
      providerFailure.searchParams.set("error", "server_error");
      await page.goto(providerFailure.href);
      await expect(page).toHaveURL(/\/sign-in\?googleError=provider_error$/);
      await expect(signInError).toContainText(
        "Google sign-in couldn't be completed."
      );

      await page.goto("/sign-in");
      await expect(googleLink).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Email me a code" })
      ).toBeVisible();
      await expectAccessible(page, "/sign-in with Google");
      await expectAccessibleInDark(page, "/sign-in with Google");
      await googleLink.click();
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(
        page.getByRole("heading", { name: "Your dashboard" })
      ).toBeVisible();
      await expectAccessible(page, "/dashboard");
      await page.goto("/sign-in");
      await expect(page).toHaveURL(/\/dashboard$/);
    } finally {
      await setGoogle(card, previous);
    }
  } finally {
    await admin.context().close();
  }
});
