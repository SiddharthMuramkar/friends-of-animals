import { expect, test } from "@playwright/test";

test("phone sign-up and sign-in are unavailable, email remains the only identity", async ({
  page,
}) => {
  for (const path of ["/sign-in", "/sign-up"]) {
    const removed = await page.goto(`${path}/phone`);
    expect(removed?.status()).toBe(404);
    await page.goto(path);
    await expect(
      page.getByRole("textbox", { name: "Email address" })
    ).toBeVisible();
    await expect(page.locator('input[type="tel"]')).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Phone", exact: true })
    ).toHaveCount(0);
  }
});
