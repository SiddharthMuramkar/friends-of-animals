import { expect, test } from "./support/test";

import { helperPanel, openHelper } from "./support/helper-api";
import { fillInstitutionForm } from "./support/institution-journey";
import { freshEmail, readCode } from "./support/mailbox";

// The visit this site is most often made for: a teacher who has never been
// here finds the public page for schools, makes an account and registers
// their school, and is never sent back to the start on the way.

test("a new teacher registers their school, from the public page to the dashboard", async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  const email = freshEmail(testInfo.project.name);
  const school = `E2E School ${Date.now().toString(36)}`;

  await page.goto("/schools");
  await page.getByRole("link", { name: "Register your school" }).click();
  await expect(page).toHaveURL("/sign-in?next=%2Finstitutions%2Fregister");
  await page
    .getByRole("link", { name: "Create an account", exact: true })
    .click();
  await expect(page).toHaveURL("/sign-up?next=%2Finstitutions%2Fregister");
  await expect(page.getByRole("main")).toContainText(
    "We take you back to the page you came from"
  );
  await page.getByRole("textbox", { name: "Your name" }).fill("Meera Iyer");
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("status")).toContainText(email);
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(await readCode(request, email));
  await page.getByRole("button", { name: "Create account" }).click();

  // Back at the form they asked for. What they type outlives a reload.
  await expect(page).toHaveURL("/institutions/register");
  await fillInstitutionForm(page, school);
  await page.reload();
  await expect(
    page.getByText("We put back what you typed before.")
  ).toBeVisible();
  await expect(
    page.getByLabel("Name of the institution", { exact: true })
  ).toHaveValue(school);
  await page.getByRole("button", { name: "Send for checking" }).click();
  await expect(page).toHaveURL("/institution?registered=1");
  await expect(page.getByText("Waiting for FOA to check")).toBeVisible();

  await page.goto("/dashboard");
  const next = page.getByRole("region", { name: "Your next step" });
  await expect(
    next.getByRole("heading", { name: "Your school is being checked" })
  ).toBeVisible();
  await expect(next).toContainText("There's nothing for you to do.");
  await expect(next).not.toContainText("Register your school");

  // The helper reads the same records.
  await openHelper(page);
  await helperPanel(page)
    .getByRole("button", { name: "Has my school been approved?" })
    .click();
  await expect(helperPanel(page)).toContainText(
    `${school} is waiting for our team to check it.`
  );
});
