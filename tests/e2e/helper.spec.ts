import { expect, type Page } from "@playwright/test";

import type { GuideTargetId } from "../../src/lib/guide-targets";
import { expectAccessible, expectAccessibleInDark } from "./support/a11y";
import { payInOpenCheckout } from "./support/checkout";
import {
  answer,
  askHelper,
  helperPanel,
  helpSign,
  openHelper,
  stubHelper,
} from "./support/helper-api";
import { freshEmail } from "./support/mailbox";
import { test } from "./support/seed-registration";
import { expectNoSidewaysScrollAt320, signInByCode } from "./support/sign-in";

// The helper on screen. Its API is stubbed to protocol.ts
// (support/helper-api.ts), so these are about the browser: what it shows,
// what it survives and what it points at. The route has its own tests.

/** The seeded open competition (src/server/seed/competitions.ts). */
const OPEN = "Neighbours on My Street";
const OPEN_PATH = "/competitions/neighbours-on-my-street";

/** The page's own words, not those of a page Next keeps hidden. */
const shown = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true });

async function signIn(
  page: Page,
  request: Parameters<typeof signInByCode>[1],
  email: string
) {
  await signInByCode(page, request, email);
  await expect(helpSign(page)).toBeVisible();
}

test("a visitor neither sees the helper nor downloads it", async ({
  page,
  request,
  seedAccount,
}) => {
  const scripts: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "script")
      scripts.push(response.text().catch(() => ""));
  });
  const downloaded = async () => (await Promise.all(scripts)).join("\n");
  const itsWords = "Help from Myna";

  for (const path of ["/", "/schools", OPEN_PATH]) {
    await page.goto(path, { waitUntil: "networkidle" });
    await expect(page.getByRole("main")).toBeVisible();
    await expect(helpSign(page)).toHaveCount(0);
  }
  expect(await downloaded()).not.toContain(itsWords);

  // The same words do come once someone is signed in.
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  expect(await downloaded()).toContain(itsWords);
});

test("asks and reads an answer with the keyboard alone", async ({
  page,
  request,
  seedAccount,
}) => {
  const helper = await stubHelper(page, () =>
    answer("Your school registers first.\n\nIt takes ten minutes.", [
      { kind: "page", href: "/competitions", label: "See the competitions" },
      {
        kind: "source",
        url: "https://www.example.org/rules",
        title: "The rules",
        year: 2024,
      },
    ])
  );
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));

  await helpSign(page).focus();
  await page.keyboard.press("Enter");
  const panel = helperPanel(page);
  // The panel takes the focus, not the box: a phone's keyboard stays down.
  await expect(panel).toBeFocused();
  await expect(panel).toContainText("I'm an AI, so I can be wrong.");
  await expect(
    panel.getByRole("link", { name: "How Myna works" })
  ).toHaveAttribute("href", "/help");
  await expectAccessible(page, "the helper's first screen");

  await panel
    .getByRole("textbox", { name: "Or ask in your own words" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(panel).toContainText("Type your question first.");
  await page.keyboard.type("How do we take part?");
  await page.keyboard.press("Enter");
  await expect(panel).toContainText("It takes ten minutes.");
  expect(helper.asked).toEqual([
    { message: "How do we take part?", path: "/dashboard" },
  ]);
  // Read out once it is whole.
  await expect(
    page.getByRole("status").filter({ hasText: "It takes ten minutes." })
  ).toHaveCount(1);
  await expect(panel.getByRole("link", { name: /The rules/ })).toContainText(
    "From example.org, 2024."
  );
  await expectAccessible(page, "an answer from the helper");
  await expectAccessibleInDark(page, "an answer from the helper");

  await panel.getByRole("button", { name: "Yes" }).press("Enter");
  await expect(panel).toContainText("Thank you for telling us.");
  await expect(panel).toBeFocused();
  expect(helper.votes).toEqual([true]);

  await panel.getByRole("button", { name: "Start again" }).press("Enter");
  await expect(panel).not.toContainText("It takes ten minutes.");
  await expect(panel).toContainText("What do you need help with?");
  await expect(panel).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(helpSign(page)).toBeFocused();
});

test("the page beside the panel stays usable", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () => answer("Hello."));
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await openHelper(page);
  await page.getByRole("banner").getByRole("button", { name: /dark/i }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(panel).toBeVisible();
  // Nothing with the focus may sit behind it: the panel gives way.
  await page.evaluate(() => {
    const links = [...document.querySelectorAll<HTMLElement>("main a")];
    const at = document.querySelector("dialog[open]")!.getBoundingClientRect();
    const behind = links.find((link) => {
      const box = link.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.top > at.top &&
        box.bottom < at.bottom &&
        box.left < at.right
      );
    });
    behind!.focus();
  });
  await expect(panel).toBeHidden();
  await expect(page.locator("main a:focus")).toHaveCount(1);
});

test("shows what it is doing, and stops when asked", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () => ({ hold: "searching_web" }));
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await askHelper(page, "How many schools are in Pune?");
  await expect(panel).toContainText("Myna is thinking");
  await expect(panel).toContainText("You can keep using the site.");
  await expect(panel).toContainText(/\d+ seconds so far/, { timeout: 15_000 });
  await expectAccessible(page, "the helper at work");
  await panel.getByRole("button", { name: "Stop" }).press("Enter");
  await expect(panel).toContainText("You stopped this answer.");
  await expect(panel).toContainText("Half an answer.");
  await expect(panel).toBeFocused();
});

test("an answer survives a page change and a reload", async ({
  page,
  request,
  seedAccount,
}) => {
  const helper = await stubHelper(page, (message) =>
    message.includes("second")
      ? { hold: "searching_web", dropped: true }
      : { hold: "reading_site" }
  );
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  await askHelper(page, "My first question");
  await page.keyboard.press("Escape");
  await page
    .getByRole("main")
    .getByRole("link", { name: "My competitions" })
    .click();
  await expect(page).toHaveURL(/\/participant$/);
  await helper.finish(answer("The first answer."));
  const ready = page.getByRole("button", { name: "Help Answer ready" });
  await expect(ready).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Myna's answer is ready." })
  ).toHaveCount(1);
  await ready.click();
  const panel = helperPanel(page);
  await expect(panel).toContainText("The first answer.");

  // This time the line drops, and the page is loaded again.
  await askHelper(page, "My second question");
  await expect(panel).toContainText("Myna is searching the web");
  await page.reload();
  await expect(helpSign(page)).toBeVisible();
  await expect(panel).toBeHidden();
  await helper.finish(answer("The second answer."));
  await expect(ready).toBeVisible({ timeout: 10_000 });
  // The badge lasts until it is read.
  await page.reload();
  await ready.click();
  await expect(panel).toContainText("My first question");
  await expect(panel).toContainText("The second answer.");
  await page.keyboard.press("Escape");
  await expect(helpSign(page)).toHaveText("Help");
});

test("says why it can't answer, keeps the question and still helps", async ({
  page,
  request,
  seedAccount,
}) => {
  const helper = await stubHelper(page, (message) =>
    message.includes("limit")
      ? { refuse: "person_limit", status: 429 }
      : "unreachable"
  );
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await askHelper(page, "Is this over the limit?");
  await expect(panel).toContainText("You've used all your questions");
  await expect(panel.getByRole("textbox")).toHaveValue(
    "Is this over the limit?"
  );
  await expect(panel.getByRole("link", { name: "Help page" })).toBeVisible();
  await expectAccessible(page, "the helper at its limit");

  await panel
    .getByRole("button", { name: "Which dates should I know?" })
    .click();
  await expect(panel).toContainText("Quick answer: dates.");
  expect(helper.instant).toEqual(["dates"]);

  await askHelper(page, "Is anyone there?");
  await expect(panel).toContainText("I couldn't reach the site.");
  await expect(panel.getByRole("textbox")).toHaveValue("Is anyone there?");
});

test("stays away from private and serious pages", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () => answer("Hello."));
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  for (const path of ["/safeguarding", "/account/consents"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    await expect(page.getByRole("main")).toBeVisible();
    await expect(helpSign(page)).toHaveCount(0);
  }
});

test("fits a narrow screen and large text", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () =>
    answer("Your school registers first. ".repeat(12), [
      { kind: "show", target: "school.register", href: "/schools" },
    ])
  );
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  await page.setViewportSize({ width: 320, height: 640 });
  for (const size of ["100%", "200%"]) {
    await page.evaluate((fontSize) => {
      document.documentElement.style.fontSize = fontSize;
    }, size);
    await expect(helpSign(page)).toBeInViewport({ ratio: 1 });
    const panel = await askHelper(page, "How do we take part?");
    await expect(panel).toContainText("Your school registers first.");
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expectNoSidewaysScrollAt320(page, `the helper at ${size}`);
    // Every part of the panel can be reached and fits its width.
    const cut = await panel.evaluate(
      (dialog) =>
        [...dialog.querySelectorAll("a, button, textarea, p")].filter((el) => {
          const box = el.getBoundingClientRect();
          const { left, right } = dialog.getBoundingClientRect();
          return box.width > 0 && (box.left < left || box.right > right + 0.5);
        }).length
    );
    expect(cut, `parts cut off at ${size}`).toBe(0);
    const { height } = (await panel
      .getByRole("button", { name: "Close" })
      .boundingBox())!;
    expect(height, `Close is one line at ${size}`).toBeLessThan(110);
    await panel.getByRole("button", { name: "Start again" }).click();
    await expect(panel).toContainText("What do you need help with?");
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toBeHidden();
  }

  // Pointing leaves room for both the control and the words about it.
  await askHelper(page, "How do we take part?");
  await follow(page, "school.register", "register your school");
});

test("the sign keeps clear of a competition's own bar and the last lines", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () => answer("Hello."));
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  await page.setViewportSize({ width: 390, height: 700 });

  // Whatever takes the focus on the way down is never under the sign.
  const under = await helpSign(page).evaluate((sign) =>
    [...document.querySelectorAll<HTMLElement>("main a, main button")]
      .filter((el) => el.checkVisibility())
      .filter((el) => {
        el.focus();
        const [top, over] = [
          el.getBoundingClientRect(),
          sign.getBoundingClientRect(),
        ];
        return top.bottom > over.top && top.left < over.right;
      })
      .map((el) => el.textContent)
  );
  expect(under).toEqual([]);

  await page.goto(OPEN_PATH);
  const bar = page.locator("[data-competition-sticky-cta]");
  await page.evaluate(() => window.scrollTo(0, 1200));
  await expect(bar).toBeInViewport({ ratio: 0.95 });
  const [sign, cta] = [
    (await helpSign(page).boundingBox())!,
    (await bar.boundingBox())!,
  ];
  expect(sign.height).toBeGreaterThanOrEqual(48);
  expect(sign.y + sign.height).toBeLessThanOrEqual(cta.y);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(bar).not.toBeInViewport();
  await expect
    .poll(async () => {
      const at = (await helpSign(page).boundingBox())!;
      const end = (await page.getByRole("contentinfo").boundingBox())!;
      return end.y + end.height <= at.y;
    })
    .toBe(true);
});

/** Presses the newest "Show me" and checks the ring is round the right control. */
async function follow(page: Page, target: GuideTargetId, words: string) {
  const panel = helperPanel(page);
  await panel
    .getByRole("link", { name: /^Show me/ })
    .last()
    .click();
  await expect(panel).toBeHidden();
  const coach = page.getByRole("region", { name: "Help from Myna" });
  await expect(coach).toContainText(words, { timeout: 30_000 });
  await expect(coach.getByRole("status")).toContainText(words);
  const control = page
    .locator(`[data-guide="${target}"]`)
    .filter({ visible: true })
    .first();
  await expect(control).toBeFocused();
  await expect(control).toBeInViewport({ ratio: 1 });
  const ink = page.locator("[data-helper-ink] path").first();
  await expect
    .poll(async () => {
      const [ring, box] = [
        await ink.boundingBox(),
        await control.boundingBox(),
      ];
      return (
        ring !== null &&
        box !== null &&
        ring.x < box.x &&
        ring.y < box.y &&
        ring.x + ring.width > box.x + box.width &&
        ring.y + ring.height > box.y + box.height
      );
    })
    .toBe(true);
  // The one line is never over what it speaks of.
  const [line, box] = [
    (await coach.boundingBox())!,
    (await control.boundingBox())!,
  ];
  expect(line.y >= box.y + box.height || line.y + line.height <= box.y).toBe(
    true
  );
  return { coach, control };
}

const show = (target: GuideTargetId, href: string) =>
  answer("I can show you.", [{ kind: "show", target, href }]);

test("points a teacher to the school form and its button", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, (message) =>
    message.includes("send")
      ? show("school.send", "/institutions/register")
      : show("school.register", "/schools")
  );
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  await askHelper(page, "How do I register my school?");
  const { control } = await follow(
    page,
    "school.register",
    "Press this to register your school."
  );
  await expectAccessible(page, "pointing at a control");
  // The ring keeps to it as the page moves.
  await page.mouse.wheel(0, 60);
  // Using the control ends it.
  await control.click();
  await expect(page).toHaveURL(/\/institutions\/register$/);
  await expect(page.locator("[data-helper-ink]")).toHaveCount(0);

  await askHelper(page, "How do I send it?");
  const second = await follow(
    page,
    "school.send",
    "press this to send it to us"
  );
  await page.keyboard.press("Escape");
  await expect(second.coach).toBeHidden();
  await expect(second.control).toBeFocused();
  await expect(page).toHaveURL(/\/institutions\/register$/);
  // The form wasn't sent for them.
  await expect(shown(page, "Some details need another look.")).toHaveCount(0);
});

test("points across a full page load, to a box to type in", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () => show("ngo.search", "/ngos"));
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  let loads = 0;
  page.on("domcontentloaded", () => (loads += 1));
  await askHelper(page, "A dog is limping near me");
  const { coach, control } = await follow(
    page,
    "ngo.search",
    "Type your 6-digit PIN code here"
  );
  expect(loads).toBe(1);
  await control.click();
  await expect(coach).toBeVisible();
  await control.pressSequentially("4");
  await expect(coach).toBeHidden();
  await expect(control).toHaveValue("4");
});

test("points into the menu, which it opens on a phone", async ({
  page,
  request,
  seedAccount,
}) => {
  await stubHelper(page, () => show("menu.dashboard", "/dashboard"));
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  await askHelper(page, "Where is my dashboard?");
  const { coach } = await follow(
    page,
    "menu.dashboard",
    "Your dashboard is here."
  );
  await coach.getByRole("button", { name: "OK" }).click();
  await expect(coach).toBeHidden();
});

test("points a school to entering, adding students and nothing to pay", async ({
  page,
  request,
  seedVerifiedInstitution,
}, testInfo) => {
  test.slow();
  let registration = "";
  await stubHelper(page, (message) =>
    message.includes("enter")
      ? show("competition.enter", "/institution/competitions")
      : message.includes("many")
        ? show("student.import", registration)
        : message.includes("fees")
          ? show("fees.open", registration)
          : show("student.add", registration)
  );
  const school = await seedVerifiedInstitution({
    adminName: "E2E Pointing Teacher",
    principalEmail: freshEmail(testInfo.project.name),
  });
  await signIn(page, request, school.adminEmail);
  await askHelper(page, "How do we enter?");
  const { control } = await follow(
    page,
    "competition.enter",
    "Press this to enter your school."
  );
  await expect(control).toHaveText(/^Register/);
  await page.keyboard.press("Escape");

  const open = page.getByRole("article", { name: OPEN });
  await open
    .getByRole("button", { name: `Register ${school.name} for ${OPEN}` })
    .click();
  const students = open.getByRole("link", {
    name: `Students of ${school.name} in ${OPEN}`,
  });
  registration = (await students.getAttribute("href"))!;

  await askHelper(page, "How do I add a student?");
  await follow(page, "student.add", "Press this to add one student.");
  await page.keyboard.press("Escape");
  await askHelper(page, "How do I add many?");
  await follow(page, "student.import", "add many students from a sheet");
  await page.keyboard.press("Escape");

  // No student is enrolled, so there are no fees: it says where they'd be.
  await askHelper(page, "Where are the fees?");
  await helperPanel(page)
    .getByRole("link", { name: /^Show me/ })
    .last()
    .click();
  const coach = page.getByRole("region", { name: "Help from Myna" });
  await expect(coach).toContainText("I can't see it on this page.", {
    timeout: 15_000,
  });
  await expect(coach).toContainText("“Pay fees” shows once");
  await expect(coach).toBeFocused();
  await expectAccessible(page, "written directions");
  await coach.getByRole("button", { name: "Back to Myna" }).click();
  await expect(helperPanel(page)).toBeFocused();
});

test("points an adult to registering, then to sending their work", async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  await stubHelper(page, (message) =>
    message.includes("work")
      ? show("entry.choose", "/participant")
      : show("participant.register", OPEN_PATH)
  );
  await signInByCode(
    page,
    request,
    freshEmail(testInfo.project.name),
    "Helper Browser Participant"
  );
  await askHelper(page, "How do I take part?");
  const { control } = await follow(
    page,
    "participant.register",
    "Press this to register yourself."
  );
  await control.click();
  await expect(page).toHaveURL(/\/participant\/register\//);

  await page.getByRole("textbox", { name: "Full name" }).fill("Asha Sen");
  await page.getByLabel("Date of birth").fill("1993-05-14");
  await page
    .getByRole("textbox", { name: "Mobile number" })
    .fill("90000 08502");
  await page.getByRole("textbox", { name: "PIN code" }).fill("411 038");
  await page.getByRole("textbox", { name: "City" }).fill("Pune");
  await page.getByRole("textbox", { name: "State" }).fill("Maharashtra");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page
    .getByRole("button", { name: "Participate as an Individual", exact: true })
    .click();
  const pay = page.getByRole("button", { name: "Pay ₹100.00" });
  await expect(pay).toBeVisible();
  await expect(helpSign(page)).toHaveCount(0);
  await pay.click();
  await payInOpenCheckout(page);
  await expect(shown(page, /Your registration number is/)).toBeVisible();

  await page.goto("/dashboard");
  await askHelper(page, "Where do I send my work?");
  await follow(
    page,
    "entry.choose",
    "Press this to choose the work you want to send."
  );
});
