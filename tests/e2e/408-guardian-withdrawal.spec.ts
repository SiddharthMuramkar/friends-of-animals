import { expect, type Page } from "@playwright/test";

import { ROUTES } from "../../src/lib/routes";
import {
  expectAccessible,
  expectAccessibleInDark,
  expectRendersAccessibly,
} from "./support/a11y";
import { readCode } from "./support/mailbox";
import { STUDENT, test } from "./support/seed-consent-student";

const PAGE = ROUTES.guardianWithdrawal.path;
const FIRST_NAME = STUDENT.split(" ")[0]!;

async function bothThemes(page: Page, label: string) {
  await expectAccessible(page, label);
  await expectAccessibleInDark(page, label);
}

test("a guardian with no account withdraws a school child's participation by an emailed code", async ({
  page,
  request,
  consentStudent,
}) => {
  const { guardianEmail } = consentStudent;
  // No account: the guardian's browser is signed out.
  await page.context().clearCookies();
  await expectRendersAccessibly(page, PAGE);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Withdraw school competition consent",
    })
  ).toBeVisible();
  await expectAccessibleInDark(page, "guardian withdrawal email step");

  await page.getByLabel("Your email address").fill(guardianEmail);
  await page.getByRole("button", { name: "Send a code" }).click();
  const entry = page.getByLabel("Six-digit code");
  await expect(entry).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "We’ve sent a six-digit code" })
  ).toBeVisible();
  await bothThemes(page, "guardian withdrawal code step");
  const code = await readCode(request, guardianEmail);

  // A wrong guess spends one of five tries and says so.
  await entry.fill(code === "000000" ? "111111" : "000000");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(entry).toHaveAccessibleDescription(/4 attempts left/);
  await expect(entry).toHaveAttribute("aria-invalid", "true");
  await expect(entry).toBeFocused();
  await bothThemes(page, "guardian withdrawal wrong code");

  await entry.fill(code);
  await page.getByRole("button", { name: "Verify code" }).click();

  // Verified: the one child recorded under this address, by first name and
  // school only.
  const children = page.getByRole("main").getByRole("listitem");
  await expect(children).toHaveCount(1);
  const child = children.first();
  await expect(
    child.getByRole("heading", { level: 2, name: FIRST_NAME, exact: true })
  ).toBeVisible();
  await expect(child.getByText(/^E2E School /)).toBeVisible();
  const main = page.getByRole("main");
  // Never the surname, the guardian's name, the date of birth or the address.
  await expect(main).not.toContainText("Example");
  await expect(main).not.toContainText("2016");
  await expect(main).not.toContainText(guardianEmail);
  await expect(main.getByText(/Withdraw by/).locator("time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}T/
  );
  const withdraw = child.getByRole("button", {
    name: `Withdraw ${FIRST_NAME} from school competitions`,
  });
  await expect(withdraw).toBeVisible();
  await expect(
    child.getByRole("button", { name: /consent to show/ })
  ).toHaveCount(0);
  await bothThemes(page, "guardian withdrawal children");

  await withdraw.click();
  await expect(page).toHaveURL(/\/guardian-withdrawal\?done=participation$/);
  await expect(
    page.getByRole("status").filter({ hasText: "Participation withdrawn." })
  ).toBeVisible();
  await expect(
    child.getByText(`Nothing is left to withdraw online for ${FIRST_NAME}.`)
  ).toBeVisible();
  await expect(child.getByRole("button")).toHaveCount(0);
  await bothThemes(page, "guardian withdrawal done");

  // Finishing forgets the session on this browser.
  await page
    .getByRole("button", { name: "Finish and forget this code" })
    .click();
  await expect(page.getByLabel("Your email address")).toBeVisible();
  await expect(page.getByText(FIRST_NAME)).toHaveCount(0);
  await page.goto(PAGE);
  await expect(page.getByLabel("Your email address")).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
});
