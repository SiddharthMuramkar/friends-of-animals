import { expect } from "@playwright/test";

import {
  generateTotpSecret,
  totpCode,
} from "../../src/server/modules/second-factor/domain/totp";
import {
  expectAccessibleInDark,
  expectRendersAccessibly,
} from "./support/a11y";
import { test } from "./support/seed-account";
import { signInByCode } from "./support/sign-in";
import {
  closeWorkspaceNavigation,
  openWorkspaceNavigation,
} from "./support/workspace-navigation";

const PRIVACY = "/admin/privacy";

test("a staff admin reads the data inventory after signing in and passing their second factor", async ({
  page,
  request,
  seedAccount,
}) => {
  await page.goto(PRIVACY);
  await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);

  const secret = generateTotpSecret();
  const email = await seedAccount({
    name: "Inventory administrator",
    grants: [{ role: "staff_admin", scope: { type: "global" } }],
    totpSecret: secret,
  });
  await signInByCode(page, request, email);
  await page.goto(PRIVACY);
  await expect(page).toHaveURL(
    `/auth/second-factor?next=${encodeURIComponent(PRIVACY)}`
  );
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(totpCode(secret, new Date()));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(PRIVACY);

  await expectRendersAccessibly(page, PRIVACY);
  await expect(page).toHaveTitle(/^Data inventory\b/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "The personal-data fields FOA keeps and their purposes and retention periods."
  );
  const nav = await openWorkspaceNavigation(page, "Admin");
  await expect(
    nav.getByRole("link", { name: "Data inventory", exact: true })
  ).toHaveAttribute("aria-current", "page");
  await closeWorkspaceNavigation(page);

  const inventory = page.getByRole("region", { name: "Personal data fields" });
  await expect(inventory).toBeVisible();
  const openTable = async (groupName: string, tableName: string) => {
    const groupButton = inventory
      .locator("button[aria-expanded]")
      .filter({ has: page.getByText(groupName, { exact: true }) });
    if (
      (await groupButton.isVisible()) &&
      (await groupButton.getAttribute("aria-expanded")) !== "true"
    ) {
      await groupButton.click();
      await expect(groupButton).toHaveAttribute("aria-expanded", "true");
    }
    const table = inventory.locator("details").filter({
      has: page.locator("summary").getByText(tableName, { exact: true }),
    });
    if ((await table.getAttribute("open")) === null) {
      await table.locator("summary").press("Enter");
    }
    return table;
  };

  const notes = await openTable("Contact and messages", "contact_note");
  await expect(
    notes.getByText("What staff noted while handling the message")
  ).toBeVisible();
  await expect(
    notes.getByText("Contact sender via message_id", { exact: true })
  ).toBeVisible();
  await expect(
    notes.getByText(/24 months after it is closed/).first()
  ).toBeVisible();

  const consent = await openTable("Consent", "consent_document");
  await expect(
    consent.getByText(
      "Kept with the published consent version, which is immutable"
    )
  ).toBeVisible();

  const posts = await openTable("Content, gallery and files", "cms_post");
  await expect(posts.getByText("easy_read", { exact: true })).toBeVisible();
  await expect(
    posts.getByText(
      "The easy-read summary, which may name or describe a person"
    )
  ).toBeVisible();

  const profiles = await openTable(
    "Participants and guardians",
    "participant_profile"
  );
  const guardianEmail = profiles.getByRole("listitem").filter({
    has: page.getByText("guardian_email_ciphertext", { exact: true }),
  });
  await expect(
    guardianEmail.getByText(
      /^Guardian contact recorded for the participant via /
    )
  ).toBeVisible();
  await expectAccessibleInDark(page, PRIVACY);

  await page.setViewportSize({ width: 390, height: 844 });
  await inventory
    .getByRole("searchbox", { name: "Filter tables or columns" })
    .fill("guardian_email_ciphertext");
  await inventory.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/q=guardian_email_ciphertext/);
  await expect(
    inventory
      .locator("summary")
      .getByText("participant_profile", { exact: true })
  ).toBeVisible();
  await inventory.getByRole("link", { name: "Clear" }).click();
  await expect(page).toHaveURL(/\/admin\/privacy(?:#privacy-inventory)?$/);
});

test("a signed-in finance user sees a refusal and no inventory rows", async ({
  page,
  request,
  seedAccount,
}) => {
  const secret = generateTotpSecret();
  const email = await seedAccount({
    name: "Inventory finance user",
    grants: [{ role: "finance", scope: { type: "global" } }],
    totpSecret: secret,
  });
  await signInByCode(page, request, email);
  await page.goto(PRIVACY);
  await expect(page).toHaveURL(
    `/auth/second-factor?next=${encodeURIComponent(PRIVACY)}`
  );
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(totpCode(secret, new Date()));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(PRIVACY);
  await expect(
    page.getByRole("heading", {
      name: "You don't have access to this page",
    })
  ).toBeVisible();
  await expect(page.locator("summary code")).toHaveCount(0);
  await expect(
    page.getByText("guardian_email_ciphertext", { exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByText("What staff noted while handling the message", {
      exact: true,
    })
  ).toHaveCount(0);
});
