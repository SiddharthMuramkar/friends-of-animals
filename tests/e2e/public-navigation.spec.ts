import { expect, test } from "./support/test";

const primaryLinks = [
  { label: "Take part", href: "/competitions" },
  { label: "Adopt", href: "/adopt" },
  { label: "Animal help", href: "/ngos" },
  { label: "Gallery", href: "/gallery" },
  { label: "Stories", href: "/blog" },
  { label: "About", href: "/about" },
] as const;

const displacedFooterLinks = [
  { label: "For schools", href: "/schools" },
  { label: "Free class pack", href: "/schools/class-pack" },
  { label: "Found a hurt animal?", href: "/hurt-animal" },
  { label: "Help and how-to", href: "/help" },
  { label: "Events and campaigns", href: "/events" },
  { label: "Awareness", href: "/awareness" },
  { label: "Artwork auctions", href: "/auctions" },
  { label: "Adoption stories", href: "/adopt/stories" },
  { label: "Impact", href: "/impact" },
  { label: "Our accounts", href: "/transparency" },
  { label: "Contact", href: "/contact" },
] as const;

for (const width of [390, 1440]) {
  test(`visitor navigation is flat, discoverable and consistent at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const banner = page.getByRole("banner");
    await expect(
      banner.getByRole("link", { name: "Sign in", exact: true })
    ).toBeVisible();

    for (const item of primaryLinks) {
      if (width < 1024) {
        await banner.getByRole("button", { name: "Menu", exact: true }).click();
        const menu = page.getByRole("dialog", { name: "Menu" });
        const nav = menu.getByRole("navigation", { name: "Main" });
        await expect(nav.getByRole("link")).toHaveCount(primaryLinks.length);
        await expect(menu.getByText("Pages", { exact: true })).toHaveCount(0);
        await expect(menu.getByText("Explore", { exact: true })).toHaveCount(0);
        await expect(menu.getByText("About FOA", { exact: true })).toHaveCount(
          0
        );
        const link = nav.getByRole("link", { name: item.label, exact: true });
        await expect(link).toHaveAttribute("href", item.href);
        await link.click();
        await expect(menu).toBeHidden();
      } else {
        const nav = banner.getByRole("navigation", { name: "Main" });
        await expect(nav.getByRole("button")).toHaveCount(0);
        await expect(nav.getByRole("link")).toHaveCount(primaryLinks.length);
        const link = nav.getByRole("link", { name: item.label, exact: true });
        await expect(link).toHaveAttribute("href", item.href);
        await link.click();
        await expect(link).toHaveAttribute("aria-current", "page");
      }
      await expect(page).toHaveURL(new RegExp(`${item.href}$`));
      await expect(page.getByRole("main")).toBeVisible();
    }

    const footer = page.getByRole("contentinfo");
    for (const item of displacedFooterLinks) {
      await expect(
        footer.getByRole("link", { name: item.label, exact: true })
      ).toHaveAttribute("href", item.href);
    }
    await expect(
      footer.getByRole("link", { name: "Keeping children safe", exact: true })
    ).toHaveAttribute("href", "/safeguarding");
    await expect(
      footer.getByRole("link", {
        name: "Child protection policy",
        exact: true,
      })
    ).toHaveAttribute("href", "/child-protection-policy");
    await expect(footer.getByText("If a child is in danger")).toHaveCount(0);
    await expect(footer.getByText("1098")).toHaveCount(0);
    await expect(footer.getByText("1930")).toHaveCount(0);
    await expect(footer.getByText("cybercrime.gov.in")).toHaveCount(0);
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

test("keyboard tabs cleanly through the skip link and flat desktop nav", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/competitions");
  const banner = page.getByRole("banner");
  const nav = banner.getByRole("navigation", { name: "Main" });
  const skipLink = banner.getByRole("link", { name: /Skip to/i });
  await skipLink.focus();
  await expect(skipLink).toBeFocused();

  const current = nav.getByRole("link", { name: "Take part", exact: true });
  await expect(current).toHaveAttribute("aria-current", "page");
  await current.focus();
  await expect(current).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    nav.getByRole("link", { name: "Adopt", exact: true })
  ).toBeFocused();
});

test("/participate redirects 301 and connective links reach displaced pages", async ({
  page,
  request,
}) => {
  const redirect = await request.get("/participate", { maxRedirects: 0 });
  expect(redirect.status()).toBe(301);
  expect(redirect.headers().location).toMatch(/\/competitions$/);

  await page.goto("/competitions");
  await expect(
    page.getByRole("main").getByRole("link", { name: "Guide for schools" })
  ).toHaveAttribute("href", "/schools");

  await page.goto("/gallery");
  await expect(
    page.getByRole("main").getByRole("link", { name: "Artwork auctions" })
  ).toHaveAttribute("href", "/auctions");

  await page.goto("/about");
  const aboutMain = page.getByRole("main");
  await expect(
    aboutMain.getByRole("link", { name: "How we count our impact" })
  ).toHaveAttribute("href", "/impact");
  await expect(
    aboutMain.getByRole("link", { name: "Read our published accounts" })
  ).toHaveAttribute("href", "/transparency");
  await expect(
    aboutMain.getByRole("link", { name: "Contact us" })
  ).toHaveAttribute("href", "/contact");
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
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  const emailField = page.getByRole("textbox", { name: "Email address" });
  await emailField.click();
  await expect(emailField).toBeFocused();
});
