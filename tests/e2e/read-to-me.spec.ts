import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

// "Read to me" uses the device's own voices, which a test browser doesn't
// have, so these stand in for them and note what would be said.

type Said = { text: string; voice: string };
type FakeWindow = typeof globalThis & {
  said: Said[];
  finish: () => void;
};

async function withVoices(page: Page, langs: readonly string[]) {
  await page.addInitScript((voices) => {
    const w = globalThis as FakeWindow;
    w.said = [];
    let current: Utterance | undefined;
    w.finish = () => current?.onend?.();
    class Utterance {
      voice?: { lang: string };
      onend?: () => void;
      onerror?: (event: { error: string }) => void;
      constructor(readonly text: string) {}
    }
    const synth = Object.assign(new EventTarget(), {
      getVoices: () =>
        voices.map((lang) => ({ lang, name: lang, localService: true })),
      speak: (u: Utterance) => {
        current = u;
        w.said.push({ text: u.text, voice: u.voice?.lang ?? "" });
      },
      cancel: () => {
        const stopped = current;
        current = undefined;
        // As browsers do, just after the call.
        setTimeout(() => stopped?.onerror?.({ error: "interrupted" }));
      },
    });
    Object.defineProperty(w, "speechSynthesis", { value: synth });
    Object.defineProperty(w, "SpeechSynthesisUtterance", { value: Utterance });
  }, langs);
}

const said = (page: Page) =>
  page.evaluate(() => (globalThis as FakeWindow).said);

const part = (page: Page, name: string) => page.getByRole("group", { name });

test("reads one animal's steps in an Indian English voice, and the next part takes over", async ({
  page,
}) => {
  await withVoices(page, ["hi-IN", "en-US", "en-IN"]);
  await page.goto("/hurt-animal");

  const bird = part(page, "A hurt bird");
  await bird.getByRole("button", { name: "Read to me" }).click();
  await expect(bird.getByRole("button", { name: "Pause" })).toBeFocused();
  let words = await said(page);
  expect(words).toHaveLength(1);
  expect(words[0]?.voice).toBe("en-IN");
  expect(words[0]?.text).toMatch(/^A hurt bird\./);

  await page.evaluate(() => (globalThis as FakeWindow).finish());
  expect(await said(page)).toHaveLength(2);

  const cow = part(page, "A hurt cow or other farm animal");
  await cow.getByRole("button", { name: "Read to me" }).click();
  words = await said(page);
  expect(words.at(-1)?.text).toMatch(/^A hurt cow/);

  // One voice for the page: the first part waits, and can carry on.
  await bird.getByRole("button", { name: "Continue" }).click();
  await expect(cow.getByRole("button", { name: "Continue" })).toBeVisible();
});

test("shows no button without a voice for the page's language", async ({
  page,
}) => {
  await withVoices(page, ["hi-IN", "fr-FR"]);
  await page.goto("/hurt-animal");
  await expect(
    page.getByRole("heading", { name: "A hurt bird" })
  ).toBeVisible();
  // The button would appear once the page has hydrated.
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "Read to me" })).toHaveCount(0);
});
