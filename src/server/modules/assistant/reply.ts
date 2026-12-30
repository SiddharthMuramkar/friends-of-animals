// From what the model wrote to what a person sees. The model's text is
// never trusted: it may have read a page that told it to give out a link or
// a number. So its marks only choose among cards our own code made, and any
// address or number we don't know from our own pages is taken out.

import type { HelperCard } from "../../../lib/helper/protocol";
import { topicOf, type Topic } from "./domain/topics";
import { seen, withoutStrangeContacts, type LeftOut } from "./domain/untrusted";
import { pageLabel } from "./place";

/** A page may be named by its template, with a blank such as [ref] in it. */
const MARK = /\[(page|source|topic):\s*((?:[^[\]\n]|\[[^[\]\n]*\]){1,200})\]/g;

/** Far longer than any good answer. */
const TEXT_LIMIT = 6000;
/**
 * What is read of it at all: a model that repeats itself can write a hundred
 * thousand letters, and the patterns below would hold up the server.
 */
const WRITTEN_LIMIT = 8000;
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
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/ ?\n[\s]*\n/g, "\n\n")
    .replace(/([^\p{L}\p{N}\s])\1{5,}/gu, "$1$1$1")
    .replace(/\[([^[\]\n]+)\]\([^)\s]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*|__|`+/g, "")
    .replace(/^ ?[*•] +/gm, "- ")
    .replace(/ $/gm, "")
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
  const long = written.length > WRITTEN_LIMIT;
  // The topic line is the last one.
  const read = long
    ? written.slice(0, WRITTEN_LIMIT) +
      (/\[topic:[^\]\n]{1,80}\]\s*$/.exec(written.slice(-120))?.[0] ?? "")
    : written;
  const body = seen(read).replace(MARK, (_, kind: string, value: string) => {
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
  // Looked at last, exactly as it will be shown: taking a mark out can join
  // two halves of a number.
  const text = withoutStrangeContacts(plain(body), findings.known, leftOut);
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
    cut: long || text.length > TEXT_LIMIT,
  };
}
