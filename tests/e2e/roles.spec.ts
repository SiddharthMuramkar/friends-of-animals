import { type APIRequestContext, expect, type Page } from "@playwright/test";

import {
  generateTotpSecret,
  TOTP,
  totpCode,
} from "../../src/server/modules/second-factor/domain/totp";
import { SEED_ACCOUNTS } from "../../src/server/seed/accounts";
import { SEED_SCOPES } from "../../src/server/seed/scopes";
import {
  expectAccessible,
  expectAccessibleInDark,
  expectRendersAccessibly,
} from "./support/a11y";
import { freshEmail, readCode } from "./support/mailbox";
import { type SeedAccount, test } from "./support/seed-account";
import {
  expectNoSidewaysScrollAt320,
  newDevice,
  signInByCode,
} from "./support/sign-in";

// a super admin gives a member a scoped role and takes it away, the
// audit log shows the change, a member who signed up by email is
// found and given a role too, a member with several roles switches areas,
// and people without the role are refused or sent to sign in. Staff are
// sent to enrol or pass their second factor first, and step up
// before a change.
//
// Each test seeds its own staff accounts and authenticators, so the
// desktop and mobile projects can share one app and database: a TOTP code
// works once. Search text is personal data, so it never appears in a URL.

const SCHOOL = SEED_SCOPES.institution.id;
const COORDINATOR = `Institution coordinator for institution ${SCHOOL}`;
const DENIED = "You don't have access to this page";
async function verifyStaffCode(page: Page, secret: Uint8Array, stepsAhead = 0) {
  const at = new Date(Date.now() + stepsAhead * TOTP.periodSeconds * 1000);
  await page
    .getByRole("textbox", { name: "6-digit code" })
    .fill(totpCode(secret, at));
  await page.getByRole("button", { name: "Continue" }).click();
}

type RolesRequest = { method: string; hasSearchText: boolean };

/**
 * Every request to the roles page from now on, and whether it carried
 * search text in its URL, which would put personal data in browser
 * history and request logs.
 */
function watchRolesRequests(page: Page): RolesRequest[] {
  const requests: RolesRequest[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/admin/roles") {
      requests.push({
        method: request.method(),
        hasSearchText: url.searchParams.has("q"),
      });
    }
  });
  return requests;
}

/**
 * A super admin of this test's own (its own authenticator too, so the
 * desktop and mobile projects never share a one-use code), signed in and
 * past the second factor on the roles page. Returns the authenticator.
 */
async function signInSuperAdmin(
  page: Page,
  request: APIRequestContext,
  seedAccount: SeedAccount
): Promise<Uint8Array> {
  const secret = generateTotpSecret();
  const email = await seedAccount({
    name: SEED_ACCOUNTS.superAdmin.name,
    grants: [{ role: "super_admin", scope: { type: "global" } }],
    totpSecret: secret,
  });
  await signInByCode(page, request, email);
  await page.goto("/admin/roles");
  await expect(page).toHaveURL(/\/auth\/second-factor\?next=%2Fadmin%2Froles$/);
  await verifyStaffCode(page, secret);
  await expect(page).toHaveURL(/\/admin\/roles$/);
  return secret;
}

test("a super admin gives a member a scoped role, sees it in the audit log, then takes it away", async ({
  browser,
  page,
  request,
  seedAccount,
}, testInfo) => {
  // The member: a fresh account, on a second device.
  const memberEmail = freshEmail(testInfo.project.name);
  const memberName = "Kavya Menon";
  const member = await newDevice(browser, testInfo);
  await signInByCode(member, request, memberEmail, memberName);

  // A member's roles don't open the admin pages: no data, an explanation.
  for (const path of ["/admin/roles", "/admin/audit"]) {
    await member.goto(path);
    await expect(
      member.getByRole("heading", { level: 2, name: DENIED })
    ).toBeVisible();
    await expect(member.getByRole("search")).toHaveCount(0);
    await expectAccessible(member, `${path}, refused`);
  }

  // The super admin passes the second factor, then finds the member.
  const secret = await signInSuperAdmin(page, request, seedAccount);
  await expectRendersAccessibly(page, "/admin/roles");
  await expectAccessibleInDark(page, "/admin/roles");
  const rolesRequests = watchRolesRequests(page);
  await page
    .getByRole("searchbox", { name: "Name or email address" })
    .fill(memberEmail);
  await page.getByRole("button", { name: "Search" }).click();
  const match = page
    .getByRole("region", { name: "People found" })
    .getByRole("link", { name: memberEmail });
  await expect(match).toBeVisible();
  expect(rolesRequests.some(({ hasSearchText }) => hasSearchText)).toBe(false);
  expect(rolesRequests.some(({ method }) => method === "POST")).toBe(true);
  await expect(page).toHaveURL(/\/admin\/roles$/);
  await expect(match).toHaveAttribute(
    "href",
    /^\/admin\/roles\?user=[0-9a-f-]{36}$/
  );
  await match.click();
  const roles = page.getByRole("region", { name: `Roles of ${memberName}` });
  await expect(roles.getByText(`${memberName} has no roles.`)).toBeVisible();
  const memberId = new URL(page.url()).searchParams.get("user");
  await expect(page).toHaveURL(`/admin/roles?user=${memberId}`);

  // Confirm a fresh factor and return to the chosen person's roles.
  const chosenRolesUrl = page.url();
  const { pathname, search } = new URL(chosenRolesUrl);
  await page.goto(
    `/auth/step-up?next=${encodeURIComponent(pathname + search)}`
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Confirm it's you"
  );
  // The first factor used the current step, so submit the next code.
  await verifyStaffCode(page, secret, 1);
  await expect(page).toHaveURL(chosenRolesUrl);

  // A role at a scope it can't have is refused with a message, no code.
  const grantForm = page.getByRole("region", { name: "Give a role" });
  await grantForm
    .getByRole("combobox", { name: "Role" })
    .selectOption("super_admin");
  await grantForm
    .getByRole("combobox", { name: "Where it applies" })
    .selectOption("institution");
  await grantForm
    .getByRole("textbox", {
      name: "Institution, competition or organisation id",
    })
    .fill(SCHOOL);
  await grantForm.getByRole("button", { name: "Give role" }).click();
  await expect(grantForm.getByRole("alert")).toContainText(
    "That role can't apply there."
  );
  await expect(grantForm.getByRole("alert")).not.toContainText(
    "scope_not_allowed"
  );
  // What was entered stays, so only the role needs changing.
  await expect(
    grantForm.getByRole("combobox", { name: "Where it applies" })
  ).toHaveValue("institution");
  await expectAccessible(page, "/admin/roles, a refused grant");

  // Institution coordinator at the seeded institution: listed at once.
  await grantForm
    .getByRole("combobox", { name: "Role" })
    .selectOption("institution_coordinator");
  await grantForm.getByRole("button", { name: "Give role" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Role given." })
  ).toBeVisible();
  await expect(page).toHaveURL(
    new RegExp(`/admin/roles\\?user=${memberId}&done=granted&at=[0-9a-z]+$`)
  );
  const coordinator = roles
    .getByRole("listitem")
    .filter({ hasText: COORDINATOR });
  await expect(coordinator).toContainText("by Seed Super Admin");
  // The form starts afresh: the earlier refusal is gone.
  await expect(grantForm.getByRole("alert")).toHaveCount(0);
  await expect(grantForm.getByRole("combobox", { name: "Role" })).toHaveValue(
    ""
  );
  await expectAccessible(page, "/admin/roles with a grant");
  await expectAccessibleInDark(page, "/admin/roles with a grant");
  await expectNoSidewaysScrollAt320(page, "/admin/roles with a grant");
  const rolesUrl = page.url();

  // The member's access changes straight away: a new dashboard area.
  await member.goto("/dashboard");
  await expect(
    member
      .getByRole("navigation", { name: "Your areas" })
      .getByRole("link", { name: "Your school or college" })
  ).toBeVisible();

  // The audit log has the grant, by whom, when (IST) and before → after.
  await roles
    .getByRole("link", {
      name: `See changes to ${memberName}'s account in the audit log`,
    })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/audit\\?person=${memberId}`));
  const entries = page
    .getByRole("region", { name: "Entries" })
    .locator("ol > li");
  const granted = entries.filter({ hasText: "role.granted" });
  await expect(granted).toHaveCount(1);
  await expect(granted).toContainText("Seed Super Admin, as Super admin");
  await expect(granted).toContainText(
    /\d{1,2} [A-Z][a-z]+ \d{4} at \d{1,2}:\d{2} [ap]m IST/
  );
  await expect(granted).toContainText("BeforeNo roles");
  await expect(granted).toContainText(`After${COORDINATOR}`);
  await expectRendersAccessibly(page, `/admin/audit?person=${memberId}`);
  await expectAccessibleInDark(page, "/admin/audit");
  await expectNoSidewaysScrollAt320(page, "/admin/audit");

  // Revoke: the grant goes, and focus moves to the message.
  await page.goto(rolesUrl);
  await roles.getByRole("button", { name: `Remove ${COORDINATOR}` }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Role removed." })
  ).toBeVisible();
  await expect(page).toHaveURL(
    new RegExp(`/admin/roles\\?user=${memberId}&done=revoked&at=[0-9a-z]+$`)
  );
  await expect(coordinator).toHaveCount(0);
  await expect(page.locator(":focus")).toContainText("Role removed.");

  // One entry a page: "Older entries" keeps the filter in the URL.
  await page.goto(`/admin/audit?person=${memberId}&limit=1`);
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("role.revoked");
  await page.getByRole("link", { name: "Older entries" }).click();
  await expect(page).toHaveURL(
    new RegExp(`person=${memberId}&cursor=[0-9a-f-]+&limit=1$`)
  );
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("role.granted");
  await expect(page.getByRole("link", { name: "Older entries" })).toHaveCount(
    0
  );
  await expect(
    page.getByRole("link", { name: "Newest entries" })
  ).toBeVisible();

  await member.context().close();
  expect(rolesRequests.some(({ hasSearchText }) => hasSearchText)).toBe(false);
});

test("a super admin gives a role to a member who signed up by email", async ({
  browser,
  page,
  request,
  seedAccount,
}, testInfo) => {
  const email = freshEmail(testInfo.project.name);
  const memberName = `Ravi Iyer ${email.split("@")[0]}`;
  const member = await newDevice(browser, testInfo);
  await signInByCode(member, request, email, memberName);
  await member.context().close();

  // The second factor just passed is fresh enough for a grant.
  await signInSuperAdmin(page, request, seedAccount);
  const rolesRequests = watchRolesRequests(page);
  await page
    .getByRole("searchbox", { name: "Name or email address" })
    .fill(memberName);
  await page.getByRole("button", { name: "Search" }).click();
  // Search by name finds the account and its email.
  const found = page
    .getByRole("region", { name: "People found" })
    .getByRole("link", { name: memberName });
  await expect(found).toContainText(email);
  await expect(page).toHaveURL(/\/admin\/roles$/);
  await found.click();
  const roles = page.getByRole("region", { name: `Roles of ${memberName}` });
  await expect(roles.getByText(email)).toBeVisible();
  await expect(roles.getByText(`${memberName} has no roles.`)).toBeVisible();
  await expectAccessible(page, "/admin/roles, a new email member");

  // Their roles are managed like anyone's.
  const grantForm = page.getByRole("region", { name: "Give a role" });
  await grantForm
    .getByRole("combobox", { name: "Role" })
    .selectOption("institution_coordinator");
  await grantForm
    .getByRole("combobox", { name: "Where it applies" })
    .selectOption("institution");
  await grantForm
    .getByRole("textbox", {
      name: "Institution, competition or organisation id",
    })
    .fill(SCHOOL);
  await grantForm.getByRole("button", { name: "Give role" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Role given." })
  ).toBeVisible();
  await expect(
    roles.getByRole("listitem").filter({ hasText: COORDINATOR })
  ).toContainText("by Seed Super Admin");
  expect(rolesRequests.some(({ hasSearchText }) => hasSearchText)).toBe(false);
});

test("a super admin suspends an account, which can't sign in until that is lifted", async ({
  browser,
  page,
  request,
  seedAccount,
}, testInfo) => {
  const email = freshEmail(testInfo.project.name);
  const memberName = `Meera Shah ${email.split("@")[0]}`;
  const member = await newDevice(browser, testInfo);
  await signInByCode(member, request, email, memberName);

  await signInSuperAdmin(page, request, seedAccount);
  await page
    .getByRole("searchbox", { name: "Name or email address" })
    .fill(email);
  await page.getByRole("button", { name: "Search" }).click();
  await page
    .getByRole("region", { name: "People found" })
    .getByRole("link", { name: email })
    .click();
  const card = page.getByRole("region", { name: "Suspend this account" });
  await card
    .getByRole("textbox", { name: "Reason" })
    .fill("Asked for money for a puppy that wasn't theirs.");
  await expectAccessible(page, "/admin/roles, before suspending");
  await expectAccessibleInDark(page, "/admin/roles, before suspending");
  await expectNoSidewaysScrollAt320(page, "/admin/roles, before suspending");
  await card.getByRole("button", { name: "Suspend account" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Account suspended." })
  ).toBeVisible();
  const suspended = page.getByRole("region", {
    name: "This account is suspended",
  });
  await expect(suspended).toContainText("a puppy that wasn't theirs");
  await expect(suspended).toContainText("by Seed Super Admin");
  await expectAccessible(page, "/admin/roles, a suspended account");

  // Signed out on their own device, and told so when they try again.
  await member.goto("/dashboard");
  await expect(member).toHaveURL(/\/sign-in/);
  const used = await readCode(request, email);
  await member.getByRole("textbox", { name: "Email address" }).fill(email);
  await member.getByRole("button", { name: "Email me a code" }).click();
  await expect(member.getByRole("status")).toContainText(email);
  await member
    .getByRole("textbox", { name: "6-digit code" })
    .fill(await readCode(request, email, used));
  await member.getByRole("button", { name: "Sign in", exact: true }).click();
  const refusal = member.getByRole("alert").filter({ hasText: "suspended" });
  await expect(
    refusal.getByRole("link", { name: "Write to us" })
  ).toBeVisible();
  await expectAccessible(member, "/sign-in, a suspended account");
  await expectNoSidewaysScrollAt320(member, "/sign-in, a suspended account");
  await member.context().close();

  await suspended.getByRole("button", { name: "Lift suspension" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Suspension lifted." })
  ).toBeVisible();
  await expect(card).toBeVisible();
});

test("staff recovery requires confirmation and excludes the super admin's own account", async ({
  browser,
  page,
  request,
  seedAccount,
}, testInfo) => {
  const adminSecret = generateTotpSecret();
  const adminName = "Recovery Operator";
  const adminEmail = await seedAccount({
    name: adminName,
    grants: [{ role: "super_admin", scope: { type: "global" } }],
    totpSecret: adminSecret,
  });
  const staffName = "Recovery Finance";
  const staffEmail = await seedAccount({
    name: staffName,
    grants: [{ role: "finance", scope: { type: "global" } }],
    totpSecret: generateTotpSecret(),
  });
  const staff = await newDevice(browser, testInfo);
  try {
    await signInByCode(staff, request, staffEmail);
    await signInByCode(page, request, adminEmail);
    await page.goto("/admin/roles");
    await verifyStaffCode(page, adminSecret);
    await expect(page).toHaveURL(/\/admin\/roles$/);

    async function choose(email: string, name: string) {
      await page
        .getByRole("searchbox", { name: "Name or email address" })
        .fill(email);
      await page.getByRole("button", { name: "Search" }).click();
      await page
        .getByRole("region", { name: "People found" })
        .getByRole("link", { name })
        .click();
      await expect(
        page.getByRole("heading", { name: `Roles of ${name}` })
      ).toBeVisible();
    }

    await choose(adminEmail, adminName);
    await expect(
      page.getByRole("form", { name: "Second-factor recovery" })
    ).toHaveCount(0);
    await choose(staffEmail, staffName);
    const form = page.getByRole("form", { name: "Second-factor recovery" });
    const confirmation = form.getByRole("checkbox", {
      name: /verified this staff member/,
    });
    await expect(confirmation).toHaveAttribute("required", "");
    await expect(confirmation).not.toBeChecked();
    await expectAccessible(
      page,
      "/admin/roles with staff recovery confirmation"
    );
    await confirmation.check();
    await form.getByRole("button", { name: "Reset second factors" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Second factors reset." })
    ).toBeVisible();

    await staff.goto("/account/sessions");
    await expect(staff).toHaveURL(/\/sign-in/);
  } finally {
    await staff.context().close();
  }
});

test("a member with several roles switches between their areas", async ({
  page,
  request,
  seedAccount,
}) => {
  const secret = generateTotpSecret();
  const memberEmail = await seedAccount({
    totpSecret: secret,
    name: SEED_ACCOUNTS.members[0].name,
    grants: [
      { role: "content_manager", scope: { type: "global" } },
      {
        role: "institution_coordinator",
        scope: { type: "institution", id: SCHOOL },
      },
      {
        role: "judge",
        scope: { type: "competition", id: SEED_SCOPES.competition.id },
      },
    ],
  });
  await signInByCode(page, request, memberEmail);
  await expectRendersAccessibly(page, "/dashboard");
  await expectAccessibleInDark(page, "/dashboard");
  await expectNoSidewaysScrollAt320(page, "/dashboard");

  // Signed in, the header links the dashboard (on public pages it can't
  // know, and stays static).
  await expect(
    page.locator('header a[href="/dashboard"]').first()
  ).toBeAttached();

  const areas = page
    .getByRole("navigation", { name: "Your areas" })
    .getByRole("link");
  await expect(areas).toHaveText([
    "Member",
    "Admin",
    "Your school or college",
    "Judging",
  ]);
  for (const [name, section] of [
    ["Member", "member"],
    ["Your school or college", `institution-${SCHOOL}`],
  ]) {
    await page
      .getByRole("navigation", { name: "Your areas" })
      .getByRole("link", { name, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/dashboard#${section}$`));
    await expect(
      page
        .getByRole("region", { name, exact: true })
        .getByRole("heading", { name, exact: true })
    ).toBeInViewport();
  }

  //  moves judging into its own area as well.
  await page
    .getByRole("navigation", { name: "Your areas" })
    .getByRole("link", { name: "Judging", exact: true })
    .click();
  await expect(page).toHaveURL(/\/judge$/);
  await expect(
    page.getByRole("heading", { name: "Your judging rounds" })
  ).toBeVisible();
  await expectAccessible(page, "judging area");
  await page.getByRole("link", { name: "Back to your dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  //  gives Admin its own protected staff home, rather than a dashboard
  // fragment. Switching must cross the actual second-factor boundary.
  await page
    .getByRole("navigation", { name: "Your areas" })
    .getByRole("link", { name: "Admin", exact: true })
    .click();
  await expect(page).toHaveURL(/\/auth\/second-factor\?next=%2Fadmin$/);
  await verifyStaffCode(page, secret);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(
    page.getByRole("heading", { name: "Admin home", exact: true })
  ).toBeVisible();
  await expectAccessible(page, "admin area");
});

test("staff without a second factor are sent to add one before an admin page", async ({
  page,
  request,
  seedAccount,
}) => {
  // the staff gate, on the first staff pages: no authenticator yet, so
  // enrol first, then come back. (Not having passed it in this session is
  // the first journey's /auth/second-factor redirect.)
  const staffEmail = await seedAccount({
    name: "Seed Staff Admin",
    grants: [{ role: "staff_admin", scope: { type: "global" } }],
  });
  await signInByCode(page, request, staffEmail);
  for (const path of ["/admin/roles", "/admin/audit"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(
      `/account/security?next=${encodeURIComponent(path)}`
    );
    await expect(page.getByRole("search")).toHaveCount(0);
  }
  await expectAccessible(page, "/account/security, staff sent to enrol");
});

test("a visitor who opens an admin page or the dashboard is sent to sign in", async ({
  page,
}) => {
  for (const path of ["/admin/roles", "/admin/audit", "/dashboard"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/sign-in$/);
  }
});
