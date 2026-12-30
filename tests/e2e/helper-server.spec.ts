import { expect, type Page } from "@playwright/test";

import { HELPER_API, type HelperChat } from "../../src/lib/helper/protocol";
import {
  FAKE_ANSWER,
  TAKE_YOUR_TIME,
} from "../../src/server/ports/assistant-model-fake";
import { expectAccessible } from "./support/a11y";
import {
  askHelper,
  follow,
  helperPanel,
  helpSign,
  openHelper,
} from "./support/helper-api";
import { test } from "./support/seed-account";
import { signInByCode } from "./support/sign-in";

// The helper against the real /api/assistant: nothing here is stubbed but
// the model, which is the practice one every local and CI server uses
// (src/server/ports/assistant-model-fake.ts). helper.spec.ts has the cases
// that need an answer of their own.

/** The seeded open competition (src/server/seed/competitions.ts). */
const OPEN = "Neighbours on My Street";

async function signIn(
  page: Page,
  request: Parameters<typeof signInByCode>[1],
  email: string
) {
  await signInByCode(page, request, email);
  await expect(helpSign(page)).toBeVisible();
}

/** What the server holds for whoever is signed in on `page`. */
async function storedChat(page: Page): Promise<HelperChat> {
  const response = await page.request.get(HELPER_API);
  expect(response.status(), "reading the conversation").toBe(200);
  return (await response.json()) as HelperChat;
}

/** Presses a quick question and waits for `words` in its answer. */
async function askQuick(page: Page, question: string, words: string | RegExp) {
  const panel = helperPanel(page);
  await panel.getByRole("button", { name: question }).click();
  await expect(panel).toContainText(words);
}

test("a visitor gets no helper and no answer", async ({ page, request }) => {
  await page.goto("/schools", { waitUntil: "networkidle" });
  await expect(page.getByRole("main")).toBeVisible();
  await expect(helpSign(page)).toHaveCount(0);

  const { origin } = new URL(page.url());
  const headers = { origin };
  const refused = [
    await request.get(HELPER_API),
    await request.post(HELPER_API, {
      headers,
      data: { message: "Hello", path: "/schools" },
    }),
    await request.post(`${HELPER_API}/instant`, {
      headers,
      data: { topic: "next_step" },
    }),
  ];
  for (const response of refused) {
    expect(response.status(), response.url()).toBe(401);
    expect(await response.json()).toEqual({ error: "signed_out" });
  }
});

test("answers a question, takes a thumb, and starts again", async ({
  page,
  request,
  seedAccount,
}) => {
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await askHelper(page, "How do we take part?");
  await expect(panel).toContainText(FAKE_ANSWER);
  await expectAccessible(page, "an answer from the server");
  await panel.getByRole("button", { name: "Yes" }).click();
  await expect(panel).toContainText("Thank you for telling us.");
  expect(await storedChat(page)).toMatchObject({
    turns: [
      { role: "person", text: "How do we take part?" },
      {
        role: "helper",
        outcome: "answered",
        answer: { text: FAKE_ANSWER, lang: "en-IN", cards: [] },
      },
    ],
    answering: null,
  });

  await panel.getByRole("button", { name: "Start again" }).click();
  await expect(panel).toContainText("What do you need help with?");
  await expect(panel).not.toContainText(FAKE_ANSWER);
  expect((await storedChat(page)).turns).toEqual([]);
  await page.reload();
  await expect(await openHelper(page)).toContainText(
    "What do you need help with?"
  );
});

test("goes on answering while the person changes page and loads it again", async ({
  page,
  request,
  seedAccount,
}) => {
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const question = `How do we take part? ${TAKE_YOUR_TIME}`;
  const panel = await askHelper(page, question);
  await expect(panel.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("main")
    .getByRole("link", { name: "My competitions" })
    .click();
  await expect(page).toHaveURL(/\/participant$/);
  expect((await storedChat(page)).answering).not.toBeNull();
  // The browser drops the answer here. The server doesn't.
  await page.reload();
  await page
    .getByRole("button", { name: "Help Answer ready" })
    .click({ timeout: 20_000 });
  await expect(panel).toContainText(question);
  await expect(panel).toContainText(FAKE_ANSWER);
  expect((await storedChat(page)).turns).toHaveLength(2);
});

test("stops when asked", async ({ page, request, seedAccount }) => {
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await askHelper(page, TAKE_YOUR_TIME);
  await expect(panel).toContainText("Myna is writing");
  await panel.getByRole("button", { name: "Stop" }).click();
  // The server looks every two seconds, and the whole answer takes six.
  await expect(panel).toContainText("You stopped this answer.");
  const { turns, answering } = await storedChat(page);
  expect(turns.at(-1)).toMatchObject({ role: "helper", outcome: "stopped" });
  expect(answering).toBeNull();
});

test("answers the quick questions from the site's own records", async ({
  page,
  request,
  seedAccount,
}) => {
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await openHelper(page);

  await askQuick(
    page,
    "What should I do next?",
    "Your next step: Register your school"
  );
  await askQuick(
    page,
    "Which dates should I know?",
    /Neighbours on My Street:\s+(- .+\s+)*- Registration closes: \d/
  );
  await expect(panel.getByRole("link", { name: OPEN })).toHaveAttribute(
    "href",
    "/competitions/neighbours-on-my-street"
  );
  await askQuick(page, "An animal is hurt", "Don't touch the animal yet");
  await expect(
    panel.getByRole("region", { name: "Help a hurt animal safely" })
  ).toBeVisible();
  await expect(panel.getByRole("link", { name: "Call 1962" })).toHaveAttribute(
    "href",
    "tel:1962"
  );
  await askQuick(page, "Which AI are you?", "I'm Kimi K3.1 Pro");
  await expect(panel).toContainText("set to max effort");
  await expectAccessible(page, "the quick answers");
  // They are free and leave nothing behind.
  expect((await storedChat(page)).turns).toEqual([]);

  // From a quick question to the real button, which works.
  await askQuick(
    page,
    "Has my school been approved?",
    "You have no school on this site yet."
  );
  const { control } = await follow(
    page,
    "school.register",
    "Press this to register your school."
  );
  await expect(page).toHaveURL(/\/schools$/);
  await control.click();
  await expect(page).toHaveURL(/\/institutions\/register$/);
  await expect(page.locator("[data-helper-ink]")).toHaveCount(0);
});

test("a snakebite told in Hinglish gets the right numbers before the answer", async ({
  page,
  request,
  seedAccount,
}) => {
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await askHelper(
    page,
    `Mere bhai ko saap ne kaat liya, kya karu? ${TAKE_YOUR_TIME}`
  );
  const card = panel.getByRole("region", {
    name: "Snakebite: go to a hospital now",
  });
  await expect(card).toBeVisible();
  // Nobody bitten by a snake waits for a model.
  await expect(panel.getByRole("button", { name: "Stop" })).toBeVisible();
  const call = (number: string) =>
    card.getByRole("link", { name: `Call ${number}`, exact: true });
  await expect(call("112")).toHaveAttribute("href", "tel:112");
  await expect(call("108")).toHaveAttribute("href", "tel:108");
  // The animal helpline can't help a person, and washing is for other bites.
  await expect(panel.locator('a[href="tel:1962"]')).toHaveCount(0);
  await expect(card).toContainText("Don’t wash, rub, cut or suck the bite.");
  await expect(card).not.toContainText("soap");

  await expect(panel).toContainText(FAKE_ANSWER, { timeout: 15_000 });
  await expect(card).toBeVisible();
  await expectAccessible(page, "the snakebite card");
  await card.getByRole("link", { name: "More on what to do" }).click();
  await expect(page).toHaveURL(/\/hurt-animal#snakebite$/);
  await expect(page.locator("#snakebite")).toBeInViewport();
});

test("offers to read an answer aloud only where the device has a voice", async ({
  page,
  request,
  seedAccount,
}) => {
  // Most test machines have no voice, but some do.
  await page.addInitScript(() => {
    const voices: Partial<SpeechSynthesisVoice>[] = [];
    Object.assign(window, { voices });
    speechSynthesis.getVoices = () => voices as SpeechSynthesisVoice[];
  });
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  const panel = await askHelper(page, "How do we take part?");
  await expect(panel).toContainText(FAKE_ANSWER);
  const read = panel.getByRole("button", { name: "Read to me" });
  await expect(read).toHaveCount(0);

  await page.evaluate(() => {
    const { voices } = window as unknown as {
      voices: Partial<SpeechSynthesisVoice>[];
    };
    voices.push({ lang: "en-IN", name: "Asha", localService: true });
    speechSynthesis.dispatchEvent(new Event("voiceschanged"));
  });
  await expect(read).toBeVisible();
});

test("stays off the printed class pack", async ({
  page,
  request,
  seedAccount,
}) => {
  await signIn(page, request, await seedAccount({ name: "Asha", grants: [] }));
  await page.goto("/schools/class-pack");
  await expect(helpSign(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(helpSign(page)).toBeHidden();
  await expect(page.getByRole("banner")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("signing out forgets the conversation", async ({
  page,
  request,
  seedAccount,
}) => {
  const email = await seedAccount({ name: "Asha", grants: [] });
  await signIn(page, request, email);
  const panel = await askHelper(page, "My private question");
  await expect(panel).toContainText(FAKE_ANSWER);
  await page.keyboard.press("Escape");

  await page.goto("/account/sessions");
  await page
    .getByRole("listitem")
    .filter({ hasText: "This device" })
    .getByRole("button", { name: /^Sign out/ })
    .click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect((await page.request.get(HELPER_API)).status()).toBe(401);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);

  await signIn(page, request, email);
  expect(await storedChat(page)).toMatchObject({ turns: [], answering: null });
  await openHelper(page);
  await expect(panel).toContainText("What do you need help with?");
  await expect(panel).not.toContainText("My private question");
});
