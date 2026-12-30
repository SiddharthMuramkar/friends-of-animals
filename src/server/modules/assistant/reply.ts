// From what the model wrote to what a person sees. The model's text is
// never trusted: it may have read a page that told it to give out a link or
// a number. So its marks only choose among cards our own code made, and any
// address or number we don't know from our own pages is taken out.

import type { HelperCard } from "../../../lib/helper/protocol";
import { topicOf, type Topic } from "./domain/topics";
import { withoutStrangeContacts, type LeftOut } from "./domain/untrusted";
import { pageLabel } from "./place";

/** A page may be named by its template, with a blank such as [ref] in it. */
const MARK = /\[(page|source|topic):\s*((?:[^[\]\n]|\[[^[\]\n]*\]){1,200})\]/g;

/** Far longer than any good answer. */
const TEXT_LIMIT = 6000;
const MAX_PAGES = 3;
const MAX_SOURCES = 3;

export type SourceCard = Extract<HelperCard, { kind: "source" }>;

/** What the tools of one question found that an answer may use. */
export type Findings = {
  /** Cards the tools chose themselves, in order. */
  cards: HelperCard[];
  /** Pages the tools offered, by the name the model uses for each. */
  pages: Map<string, { href: string; label: string }>;
  sources: SourceCard[];
  /** Our own text: contacts in it may be repeated. */
  known: string[];
};

export const noFindings = (): Findings => ({
  cards: [],
  pages: new Map(),
  sources: [],
  known: [],
});

/** Plain text: the browser shows marks such as ** as they are. */
function plain(text: string): string {
  return text
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*|__|`+/g, "")
    .replace(/^\s*[*•]\s+/gm, "- ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type Reply = {
  text: string;
  cards: HelperCard[];
  topic: Topic;
  /** The model says it couldn't really help. */
  unanswered: boolean;
  /** Longer than fits: the end is missing. */
  cut: boolean;
};

export function readReply(
  written: string,
  findings: Findings,
  leftOut: LeftOut
): Reply {
  const pages: Extract<HelperCard, { kind: "page" }>[] = [];
  const sources: SourceCard[] = [];
  let topic: Topic = "other";
  let unanswered = false;
  const body = written.replace(MARK, (_, kind: string, value: string) => {
    if (kind === "topic") {
      const [name, result] = value.trim().split(/\s+/);
      topic = topicOf(name);
      unanswered = result === "unanswered";
      return "";
    }
    if (kind === "source") {
      const source = findings.sources[Number(value) - 1];
      if (source && !sources.includes(source)) sources.push(source);
      return "";
    }
    const name = value.trim();
    const label = pageLabel(name);
    const page =
      findings.pages.get(name) ?? (label ? { href: name, label } : null);
    if (page && !pages.some(({ href }) => href === page.href)) {
      pages.push({ kind: "page", ...page });
    }
    return "";
  });
  const text = plain(withoutStrangeContacts(body, findings.known, leftOut));
  // An answer from the web always shows where it is from.
  const cited =
    sources.length > 0 || findings.sources.length === 0
      ? sources
      : findings.sources.slice(0, 2);
  const order = ["emergency", "show", "page", "source"];
  const cards = [
    ...findings.cards,
    ...pages.slice(0, MAX_PAGES),
    ...cited.slice(0, MAX_SOURCES),
  ].toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return {
    text: text.slice(0, TEXT_LIMIT),
    cards,
    topic,
    unanswered,
    cut: text.length > TEXT_LIMIT,
  };
}
