import { expect } from "@playwright/test";
import { expectAccessible, expectAccessibleInDark } from "./support/a11y";
import { test } from "./support/seed-account";
import { expectNoSidewaysScrollAt320, signInByCode } from "./support/sign-in";
import {
  closeWorkspaceNavigation,
  openWorkspaceNavigation,
} from "./support/workspace-navigation";

test("member workspace groups destinations, shows one current page and works with compact text", async ({
  page,
  request,
  seedAccount,
}) => {
  const email = await seedAccount({ name: "Navigation member", grants: [] });
  await signInByCode(page, request, email);
  await expect(page).toHaveURL(/\/dashboard$/);
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByRole("main")).toHaveAttribute("id", "workspace-main");
  const nav = await openWorkspaceNavigation(page, "Workspace");
  await expect(
    nav.getByRole("link", { name: "Dashboard", exact: true })
  ).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Admin workspace" })).toHaveCount(
    0
  );
  await expect(
    nav.getByRole("link", { name: "Judging workspace" })
  ).toHaveCount(0);
  await nav.getByRole("link", { name: "Security", exact: true }).click();
  await expect(page).toHaveURL(/\/account\/security$/);
  const accountNav = await openWorkspaceNavigation(page, "Workspace");
  await expect(
    accountNav.getByRole("link", { name: "Security", exact: true })
  ).toHaveAttribute("aria-current", "page");
  await expect(accountNav.locator('[aria-current="page"]')).toHaveCount(1);
  const dialog = page.getByRole("dialog", { name: "Navigation", exact: true });
  if (await dialog.isVisible()) {
    const trigger = page.getByRole("button", {
      name: "Navigation",
      exact: true,
    });
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
  }
  await closeWorkspaceNavigation(page);
  await expectAccessible(page, "workspace security");
  await expectAccessibleInDark(page, "workspace security");
  await expectNoSidewaysScrollAt320(page, "workspace security");
});
