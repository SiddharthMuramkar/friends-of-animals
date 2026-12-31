import { expect, test } from "./support/test";

import { expectRendersAccessibly } from "./support/a11y";

// Smoke journey: the existing public pages render, and axe finds
// nothing on any of them, the illustrated ones included. /, /about and
// /impact show CMS documents.

for (const path of [
  "/",
  "/about",
  "/impact",
  "/donate",
  "/safeguarding",
  "/awareness",
  "/hurt-animal",
  "/schools/class-pack",
  "/help",
  "/credits",
  "/blog",
  "/blog/the-stork-that-gets-a-baby-shower",
]) {
  test(`${path} renders with no axe violations`, async ({ page }) => {
    await expectRendersAccessibly(page, path);
  });
}

test("/competitions and a competition page render with no axe violations", async ({
  page,
}) => {
  await expectRendersAccessibly(page, "/competitions");
  const href = await page
    .locator('main a[href^="/competitions/"]')
    .first()
    .getAttribute("href");
  expect(href, "a competition linked from /competitions").toBeTruthy();
  await expectRendersAccessibly(page, href!);
});
