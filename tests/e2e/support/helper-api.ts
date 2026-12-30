import { expect, type Page, type Route } from "@playwright/test";

import helperWords from "../../../messages/en-IN/helper.json" with { type: "json" };
import type { GuideTargetId } from "../../../src/lib/guide-targets";
import {
  HELPER_API,
  type HelperActivity,
  type HelperAnswer,
  type HelperCard,
  type HelperChat,
  type HelperError,
  type HelperEvent,
  type HelperQuestion,
} from "../../../src/lib/helper/protocol";

/** An answer in the shape the server stores it. */
export function answer(
  text: string,
  cards: HelperCard[] = [],
  lang = "en-IN"
): HelperAnswer {
  return { text, lang, cards };
}

type Reply =
  | HelperAnswer
  | { refuse: HelperError; status: number }
  /** Goes on answering until `finish`; the browser waits or loses the line. */
  | { hold: HelperActivity; dropped?: boolean }
  /** The request never reaches the server. */
  | "unreachable";

/**
 * A stand-in for /api/assistant that keeps to protocol.ts, so these journeys
 * need no model and no server of the helper's own. It belongs to one page.
 * To run a journey against the real route and its fake model, leave out
 * `stubHelper` and give that model the same answers.
 */
export async function stubHelper(
  page: Page,
  reply: (message: string) => Reply
) {
  const asked: HelperQuestion[] = [];
  const instant: string[] = [];
  const votes: boolean[] = [];
  let chat: HelperChat = { owner: "me", turns: [], answering: null };
  let held: { route: Route | null; message: string } | null = null;

  const lines = (events: HelperEvent[]) =>
    events.map((event) => `${JSON.stringify(event)}\n`).join("");

  function done(message: string, whole: HelperAnswer, stopped = false) {
    const outcome = stopped ? "stopped" : "answered";
    chat = {
      ...chat,
      turns: [
        ...chat.turns,
        { role: "person", text: message },
        { role: "helper", outcome, answer: whole },
      ],
      answering: null,
    };
    return lines([
      { type: "activity", activity: "reading_site" },
      { type: "ping" },
      ...whole.text
        .split(/(?<= )/)
        .map((delta): HelperEvent => ({ type: "text", delta })),
      ...whole.cards.map((card): HelperEvent => ({ type: "card", card })),
      { type: "done", outcome, answer: whole },
    ]);
  }

  const stream = (route: Route, body: string) =>
    route.fulfill({ contentType: "application/x-ndjson", body });

  async function finish(whole: HelperAnswer, stopped = false) {
    if (!held) throw new Error("No answer is being held.");
    const { route, message } = held;
    held = null;
    const body = done(message, whole, stopped);
    if (route) await stream(route, body).catch(() => {});
  }

  await page.route(
    (url) => url.pathname.startsWith(HELPER_API),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(HELPER_API.length);
      const method = request.method();
      if (path === "/instant") {
        const { topic } = request.postDataJSON() as { topic: string };
        instant.push(topic);
        return route.fulfill({ json: answer(`Quick answer: ${topic}.`) });
      }
      if (path === "/feedback") {
        votes.push((request.postDataJSON() as { helpful: boolean }).helpful);
        return route.fulfill({ json: {} });
      }
      if (path === "/stop") {
        await finish(answer("Half an answer."), true);
        return route.fulfill({ json: {} });
      }
      if (method === "GET") return route.fulfill({ json: chat });
      if (method === "DELETE") {
        chat = { owner: "me", turns: [], answering: null };
        return route.fulfill({ json: {} });
      }
      const question = request.postDataJSON() as HelperQuestion;
      const next = reply(question.message);
      if (next === "unreachable") return route.abort("internetdisconnected");
      asked.push(question);
      if ("refuse" in next)
        return route.fulfill({
          status: next.status,
          json: { error: next.refuse },
        });
      if ("hold" in next) {
        chat = {
          ...chat,
          answering: {
            activity: next.hold,
            startedAt: new Date().toISOString(),
          },
        };
        held = {
          route: next.dropped ? null : route,
          message: question.message,
        };
        return next.dropped ? route.abort("connectionreset") : undefined;
      }
      return stream(route, done(question.message, next));
    }
  );
  return { asked, instant, votes, finish };
}

/** The helper's sign on the page in front. Next keeps hidden ones too. */
export const helpSign = (page: Page) =>
  page.getByRole("button", { name: /^Help/ });

export const helperPanel = (page: Page) =>
  page.getByRole("dialog", { name: "Myna", exact: true });

export async function openHelper(page: Page) {
  await helpSign(page).click();
  await expect(helperPanel(page)).toBeVisible();
  return helperPanel(page);
}

/** Opens the panel if it is shut, and asks. */
export async function askHelper(page: Page, question: string) {
  const panel = helperPanel(page);
  if (!(await panel.isVisible())) await openHelper(page);
  await panel.getByRole("textbox").fill(question);
  await panel.getByRole("button", { name: "Ask Myna" }).click();
  return panel;
}

/**
 * The newest "Show me" for a control. An earlier answer's stays on screen
 * while the next one is on its way, so it has to be asked for by its own name.
 */
export function showMeLink(page: Page, target: GuideTargetId) {
  const [group, name] = target.split(".") as [string, string];
  const words: Record<string, Record<string, string>> = helperWords.helper.show;
  return helperPanel(page)
    .getByRole("link", { name: words[group]![name]! })
    .last();
}

/** Presses a "Show me" and checks the ring is round the right control. */
export async function follow(page: Page, target: GuideTargetId, words: string) {
  const panel = helperPanel(page);
  await showMeLink(page, target).click();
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
