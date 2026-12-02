import { expect, type Page } from "@playwright/test";

/** The same navigation landmark, either in the sidebar or the modal drawer. */
export async function openWorkspaceNavigation(
  page: Page,
  label: "Workspace" | "Admin"
) {
  await expect(
    page.locator("[data-workspace-frame]:visible [data-workspace-sidebar]")
  ).toBeAttached();
  const trigger = page
    .getByRole("banner")
    .getByRole("button", { name: "Navigation", exact: true });
  const menu = page.getByRole("dialog", { name: "Navigation", exact: true });
  if ((await trigger.isVisible()) && !(await menu.isVisible()))
    await trigger.click();
  const nav = page.getByRole("navigation", { name: label, exact: true });
  await expect(nav).toBeVisible();
  return nav;
}

export async function closeWorkspaceNavigation(page: Page) {
  const menu = page.getByRole("dialog", { name: "Navigation", exact: true });
  if (await menu.isVisible())
    await menu.getByRole("button", { name: "Close navigation" }).click();
}
