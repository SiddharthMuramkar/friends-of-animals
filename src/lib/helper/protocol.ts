// What the helper's browser code and its server say to each other. The
// browser sends one new message and never the history: the server keeps the
// conversation (src/server/modules/assistant), so it can't be forged and an
// answer survives a page change.
//
//   POST   /api/assistant           HelperQuestion → HelperEvent lines (NDJSON)
//   GET    /api/assistant           → HelperChat
//   DELETE /api/assistant           forgets the conversation
//   POST   /api/assistant/stop      stops the answer being written
//   POST   /api/assistant/instant   { topic: InstantTopic } → HelperAnswer; free
//   POST   /api/assistant/feedback  { helpful: boolean }
//
// Refusals are JSON: { error: HelperError }. Types and constants only: the
// browser loads this file.

import type { GuideTargetId } from "../guide-targets";

export const HELPER_API = "/api/assistant";
export const MESSAGE_MAX_LENGTH = 1000;

export type HelperQuestion = {
  message: string;
  /**
   * The page the person is on, as its path only: no query, fragment or
   * content. The server turns it into a route template and drops the rest.
   */
  path: string;
};

/** What the helper is doing. Each has its words and its pose. */
export const HELPER_ACTIVITIES = [
  "thinking",
  "checking_account",
  "reading_site",
  "finding_help",
  "searching_web",
  "writing",
] as const;
export type HelperActivity = (typeof HELPER_ACTIVITIES)[number];

/** Questions answered at once, without the model, and never counted. */
export const INSTANT_TOPICS = [
  "next_step",
  "school_status",
  "dates",
  "hurt_animal",
  "which_model",
] as const;
export type InstantTopic = (typeof INSTANT_TOPICS)[number];

/** Dangers with a card of their own (src/content/help/emergency.ts). */
export const EMERGENCY_TOPICS = [
  "person_in_danger",
  "self_harm",
  "hurt_animal",
  "bite",
  "snakebite",
] as const;
export type EmergencyTopic = (typeof EMERGENCY_TOPICS)[number];

/**
 * A card under an answer. The server builds every one from our own routes
 * and lists or from search results it fetched, never from the model's text.
 */
export type HelperCard =
  /** A page of this site. */
  | { kind: "page"; href: string; label: string }
  /** "Show me": go to `href` and point at the control. */
  | { kind: "show"; target: GuideTargetId; href: string }
  /** A web page an answer used. `url` is https. */
  | { kind: "source"; url: string; title: string; year: number | null }
  | { kind: "emergency"; topic: EmergencyTopic };

export type HelperAnswer = {
  /** Plain text: the browser renders no markup and links nothing in it. */
  text: string;
  /** BCP 47, for the browser's voice and fonts, e.g. "en-IN" or "hi-IN". */
  lang: string;
  cards: HelperCard[];
};

export type HelperOutcome =
  | "answered"
  /** Cut short by a limit; what there is still helps. */
  | "partial"
  /** Nothing usable came back: the text is our own help card. */
  | "empty"
  | "stopped"
  | "failed";

export type HelperEvent =
  | { type: "activity"; activity: HelperActivity }
  | { type: "text"; delta: string }
  | { type: "card"; card: HelperCard }
  /** The whole answer again, as stored: it replaces what was streamed. */
  | { type: "done"; outcome: HelperOutcome; answer: HelperAnswer }
  /** Keeps a quiet connection open. */
  | { type: "ping" };

export type HelperTurn =
  | { role: "person"; text: string }
  | { role: "helper"; outcome: HelperOutcome; answer: HelperAnswer };

export type HelperChat = {
  /** Changes when someone else signs in; says nothing about who. */
  owner: string;
  turns: HelperTurn[];
  /** The answer being written, or null. */
  answering: { activity: HelperActivity; startedAt: string } | null;
};

export type HelperError =
  | "signed_out"
  /** The helper is off, or not open to this person. */
  | "closed"
  | "invalid"
  | "too_long"
  /** Their last question is still being answered. */
  | "busy"
  | "too_many"
  /** Too many people are asking at this moment. */
  | "crowded"
  | "person_limit"
  | "day_limit"
  | "month_limit"
  | "unavailable";
