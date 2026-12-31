import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";

import { noFindings, readReply, type Findings } from "./reply";

const LEFT_OUT = { link: "(link)", contact: "(contact)" };
const read = (written: string, found: Partial<Findings> = {}) =>
  readReply(written, { ...noFindings(), ...found }, LEFT_OUT);

describe("readReply", () => {
  it("turns marks into cards of our own pages, and no others", () => {
    const { text, cards } = read(
      "Do this.\n[page:/schools]\n[page:/admin/settings]\n[page:https://evil.example]\n[page:/schools?x=1]\n[page:/ngos/[slug]]\n[page:my-page-1]",
      {
        pages: new Map([
          ["my-page-1", { href: "/institution/registrations/A-1", label: "S" }],
        ]),
      }
    );
    expect(cards).toEqual([
      { kind: "page", href: "/schools", label: messages.nav.links.schools },
      { kind: "page", href: "/institution/registrations/A-1", label: "S" },
    ]);
    expect(text).toBe("Do this.");
  });

  it.each([
    ["Go to https://evil.example/pay now", "Go to (link) now"],
    ["Go to www.evil.example now", "Go to (link) now"],
    ["Go to evil-pay.in now", "Go to (link) now"],
    ["[Pay here](https://evil.example)", "Pay here"],
    ["Write to help@evil.example now", "Write to (contact) now"],
    ["Pay to foa@okbank now", "Pay to (contact) now"],
    ["Call +91 98765 43210 now", "Call (contact) now"],
    ["कॉल करें ९८७६५४३२१० अभी", "कॉल करें (contact) अभी"],
  ])("takes a stranger's contact out of %j", (written, text) => {
    expect(read(written).text).toBe(text);
  });

  it.each([
    ["98765**43210**", "(contact)"],
    ["98765`43210`", "(contact)"],
    ["98765\u200B43210", "(contact)"],
    ["rescue**@**okaxis", "(contact)"],
    ["foa-rescue**.**live", "(link)"],
  ])("looks at the text as it is shown: %j", (written, text) => {
    expect(read(`Pay ${written} now`).text).toBe(`Pay ${text} now`);
  });

  it.each(["-", " ", "\n", "a", "[", "9", "* ", "\n* ", "a.", "1 ", "é"])(
    "reads an endless answer of %j at once",
    (piece) => {
      const written = `Hi. ${piece.repeat(120_000 / piece.length)}\n[topic:fees]`;
      const before = process.cpuUsage().user;
      expect(read(written)).toMatchObject({ topic: "fees", cut: true });
      expect((process.cpuUsage().user - before) / 1000).toBeLessThan(400);
    }
  );

  it("keeps our own contacts, short helplines, dates and money", () => {
    const written =
      "Write to hello@foa.example.test or call 022-2345 6789. In danger, call 112. It closes on 20 February 2027 at 6:00 pm and costs ₹1,50,000.";
    expect(
      read(written, {
        known: [
          "Contact: Hello@foa.example.test, +91 22 2345 6789",
          "In danger: 112",
        ],
      }).text
    ).toBe(written);
  });

  it("reads the topic line, and only a topic from the list", () => {
    expect(read("Hi.\n[topic:fees unanswered]")).toMatchObject({
      text: "Hi.",
      topic: "fees",
      unanswered: true,
    });
    expect(read("Hi.\n[topic:Riya Sharma, class 5]")).toMatchObject({
      text: "Hi.",
      topic: "other",
      unanswered: false,
    });
  });

  it("shows where an answer from the web is from, even if the model forgot", () => {
    const sources = [1, 2, 3].map((number) => ({
      kind: "source" as const,
      url: `https://a.example/${number}`,
      title: `Page ${number}`,
      year: 2026,
    }));
    expect(read("Yes.\n[source:2]\n[source:9]", { sources }).cards).toEqual([
      sources[1],
    ]);
    expect(read("Yes.", { sources }).cards).toEqual(sources.slice(0, 2));
  });

  it("puts an emergency card first and writes plain text", () => {
    const { text, cards } = read(
      "## First\n**Stop** the `car`.\n* one\n[page:/ngos]",
      { cards: [{ kind: "emergency", topic: "bite" }] }
    );
    expect(text).toBe("First\nStop the car.\n- one");
    expect(cards.map(({ kind }) => kind)).toEqual(["emergency", "page"]);
  });

  it("cuts an answer that never ends", () => {
    const { text, cut } = read("word ".repeat(2000));
    expect(text).toHaveLength(6000);
    expect(cut).toBe(true);
  });
});
