import { expect, test } from "@playwright/test";

const journeys = [
  { group: "Take part", label: "How to take part", href: "/participate" },
  { group: "Take part", label: "Events", href: "/events" },
  { group: "Explore", label: "Gallery", href: "/gallery" },
  { group: "Animal help", label: "Adopt an animal", href: "/adopt" },
  { group: "About FOA", label: "Transparency", href: "/transparency" },
] as const;

for (const width of [390, 1440]) {
  test(`visitor navigation is discoverable and consistent at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const banner = page.getByRole("banner");
    await expect(
      banner.getByRole("link", { name: "Sign in", exact: true })
    ).toBeVisible();
    for (const journey of journeys) {
      if (width < 1024) {
        await banner.getByRole("button", { name: "Menu", exact: true }).click();
        const menu = page.getByRole("dialog", { name: "Pages" });
        const link = menu.getByRole("link", {
          name: journey.label,
          exact: true,
        });
        await expect(link).toHaveAttribute("href", journey.href);
        await link.click();
        await expect(menu).toBeHidden();
      } else {
        const nav = banner.getByRole("navigation", { name: "Main" });
        await nav
          .getByRole("button", { name: journey.group, exact: true })
          .click();
        const link = nav.getByRole("link", {
          name: journey.label,
          exact: true,
        });
        await expect(link).toHaveAttribute("href", journey.href);
        await link.click();
        await expect(
          nav.getByRole("button", { name: journey.group, exact: true })
        ).toHaveAttribute("aria-expanded", "false");
        await expect(
          nav.getByRole("button", { name: journey.group, exact: true })
        ).toHaveAttribute("data-active", "true");
      }
      await expect(page).toHaveURL(new RegExp(`${journey.href}$`));
      await expect(page.getByRole("main")).toBeVisible();
    }
    const footer = page.getByRole("contentinfo");
    await expect(
      footer.getByRole("link", { name: "Verify a certificate", exact: true })
    ).toHaveAttribute("href", "/verify");
    await expect(
      footer.getByRole("link", { name: "Find a donation receipt", exact: true })
    ).toHaveAttribute("href", "/receipts/request");
    await banner.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });
}

test("keyboard opens and dismisses desktop disclosures", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/competitions");
  const nav = page
    .getByRole("banner")
    .getByRole("navigation", { name: "Main" });
  const button = nav.getByRole("button", { name: "Take part", exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  const current = nav.getByRole("link", { name: "Competitions", exact: true });
  await expect(current).toBeFocused();
  await expect(current).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toBeFocused();
});

test("going Back with the public menu open releases the hidden modal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/sign-in");
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Friends of Animals home page" })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Pages" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  const emailField = page.getByRole("textbox", { name: "Email address" });
  await emailField.click();
  await expect(emailField).toBeFocused();
});
