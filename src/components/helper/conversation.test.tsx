import { describe, expect, it } from "vitest";

import type { EmergencyCard } from "../../content/help/emergency";
import {
  type EmergencyTopic,
  HELPER_ACTIVITIES,
  INSTANT_TOPICS,
  type HelperCard,
} from "../../lib/helper/protocol";
import { renderHtml, visibleText } from "../../test/render";
import { AnswerLinks, EmergencyNotice } from "./answer-cards";
import {
  dangersOf,
  type Exchange,
  exchangesOf,
  ExchangeView,
} from "./conversation";
import { words } from "./words";

const answer = (text: string, cards: HelperCard[] = []) => ({
  text,
  lang: "hi-IN",
  cards,
});
const view = (exchange: Partial<Exchange>) =>
  renderHtml(
    <ExchangeView
      exchange={{ question: "Q", text: "", cards: [], ...exchange }}
      onFollow={() => {}}
    />
  );

describe("a conversation on screen", () => {
  it("puts each answer under its question", () => {
    expect(
      exchangesOf([
        { role: "person", text: "One" },
        { role: "helper", outcome: "answered", answer: answer("1") },
        { role: "person", text: "Two" },
        { role: "helper", outcome: "stopped", answer: answer("") },
        { role: "helper", outcome: "answered", answer: answer("3") },
      ])
    ).toMatchObject([
      { question: "One", text: "1", outcome: "answered" },
      { question: "Two", text: "", outcome: "stopped" },
      { question: null, text: "3" },
    ]);
  });

  it("shows markup in an answer as the characters it is", async () => {
    const html = await view({
      text: 'Go to <a href="https://bad.example">here</a> **now**\nor\n\n[x](javascript:1)',
      lang: "en-IN",
    });
    expect(html).not.toMatch(/<a |<strong|<em/);
    expect(visibleText(html)).toContain("**now**");
    // The model's line breaks stay: single ones by CSS, blank lines as <p>.
    expect(html.match(/<p dir="auto"/g)).toHaveLength(3);
  });

  it("says which language an answer is in", async () => {
    expect(await view({ text: "नमस्ते", lang: "hi-IN" })).toContain(
      'lang="hi-IN"'
    );
  });

  it.each([
    ["partial", "Some", words.outcome.partial],
    ["stopped", "", words.outcome.stopped],
    ["failed", "", words.outcome.failed],
    ["empty", "", words.outcome.empty],
  ] as const)(
    "says why an answer isn't all there: %s",
    async (outcome, text, note) => {
      expect(visibleText(await view({ outcome, text }))).toContain(note);
    }
  );

  it("lets an empty answer speak for itself when it has words", async () => {
    expect(
      visibleText(await view({ outcome: "empty", text: "Try the help page." }))
    ).not.toContain(words.outcome.empty);
  });
});

describe("danger", () => {
  const snake = (text: string): EmergencyTopic | null =>
    text.includes("snake") ? "snakebite" : null;
  const card = (topic: EmergencyTopic): HelperCard => ({
    kind: "emergency",
    topic,
  });

  it("is seen in the person's words, with no answer yet", () => {
    expect(
      dangersOf({ question: "a snake bit him", cards: [] }, snake)
    ).toEqual(["snakebite"]);
  });

  it("shows each card once, theirs before the answer's", () => {
    expect(
      dangersOf(
        {
          question: "a snake bit him",
          cards: [card("person_in_danger"), card("snakebite")],
        },
        snake
      )
    ).toEqual(["snakebite", "person_in_danger"]);
  });

  it("isn't read into an answer that has no question", () => {
    expect(dangersOf({ question: null, cards: [] }, () => "bite")).toEqual([]);
  });

  it("gives the steps in order and numbers that dial when tapped", async () => {
    const notice: EmergencyCard = {
      title: "Snake bite",
      steps: ["Keep still for 15 minutes.", "Call 112 now."],
      lines: [
        {
          name: "Emergency",
          number: "112",
          hours: "Day and night",
          source: "https://example.gov.in",
          checked: "2026-12-01",
        },
        {
          name: "Rescue",
          number: "+91 98765-43210",
          source: "https://example.gov.in",
          checked: "2026-12-01",
        },
      ],
      href: "/ngos",
    };
    const html = await renderHtml(<EmergencyNotice card={notice} />);
    // In the step that names it, and on its own button.
    expect(html.match(/href="tel:[^"]*"/g)).toEqual([
      'href="tel:112"',
      'href="tel:112"',
      'href="tel:+919876543210"',
    ]);
    expect(html).toContain('href="/ngos"');
    const text = visibleText(html);
    expect(text).toContain("Call 112");
    expect(text).toContain("Day and night");
    expect(text.indexOf("Keep still")).toBeLessThan(
      text.indexOf("Call 112 now")
    );
    expect(text.indexOf("Call 112 now")).toBeLessThan(
      text.indexOf("Day and night")
    );
    // Big buttons first, where calling is the first thing to do.
    const first = visibleText(
      await renderHtml(
        <EmergencyNotice card={{ ...notice, callFirst: true }} />
      )
    );
    expect(first.indexOf("Day and night")).toBeLessThan(
      first.indexOf("Keep still")
    );
  });
});

describe("the links under an answer", () => {
  const links = (...cards: HelperCard[]) =>
    renderHtml(<AnswerLinks cards={cards} onFollow={() => {}} />);

  it("names the site and year of a source", async () => {
    const html = await links({
      kind: "source",
      url: "https://www.awbi.gov.in/rules",
      title: "The rules",
      year: 2023,
    });
    expect(html).toContain('href="https://www.awbi.gov.in/rules"');
    expect(visibleText(html)).toContain("awbi.gov.in, 2023");
  });

  it("names a source's site when its year isn't known", async () => {
    expect(
      visibleText(
        await links({
          kind: "source",
          url: "https://awbi.gov.in/",
          title: "Home",
          year: null,
        })
      )
    ).toContain("From awbi.gov.in. Opens in a new tab.");
  });

  it.each(["javascript:alert(1)", "http://example.com/", "not a link"])(
    "never links to %s",
    async (url) => {
      expect(
        await links({ kind: "source", url, title: "Bad", year: null })
      ).toBe("");
    }
  );

  it("shows where to press in the site's own words", async () => {
    const html = await links(
      { kind: "show", target: "student.add", href: "/institution" },
      { kind: "page", href: "/competitions", label: "Competitions" }
    );
    expect(visibleText(html)).toContain(words.show.student.add);
    expect(html).toContain('href="/competitions"');
  });
});

describe("the helper's words", () => {
  it.each(HELPER_ACTIVITIES)("has some for %s", (activity) => {
    expect(words.activity[activity]).toMatch(/^Myna is /);
  });

  it.each(INSTANT_TOPICS)("has a question for %s", (topic) => {
    expect(words.instant[topic]).toMatch(/\S/);
  });
});
