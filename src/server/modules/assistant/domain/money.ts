// What a question may cost and when the money for the day or the month is
// used up. Amounts are millionths of a US dollar, the gateway's currency.
// Pure: no database, no clock of its own.

import {
  INPUT_MICRO_USD_PER_TOKEN,
  OUTPUT_MICRO_USD_PER_TOKEN,
  STEP_MAX_OUTPUT_TOKENS,
  type StepUsage,
} from "../../../ports/assistant-model";
import {
  istDateOf,
  parseIstDate,
  periodMonthOf,
} from "../../ledger/domain/period";

export const MICRO_USD = 1_000_000;

/**
 * Set aside for each question before the model is called: enough for a first
 * call with tools and the answer after it, however long both are. Real
 * answers cost 2 to 6 cents (December 2026).
 */
export const RESERVED_MICRO_USD = 600_000;

/**
 * How long a reservation holds. Longer than the route can run
 * (maxDuration 800 s), so a live answer never loses it; a crashed one stops
 * blocking the person after this.
 */
export const RESERVED_FOR_MS = 14 * 60 * 1000;

export const MAX_TOOL_STEPS = 4;
/** No step with tools starts later than this. */
export const TOOL_STEPS_UNTIL_MS = 300_000;

/** Everything the tools of one question may add to its prompt, in letters. */
export const TOOL_TEXT_LIMIT = 24_000;

/**
 * More than the first prompt holds: the guide, the tools and a full
 * conversation. ../prompt.test.ts keeps the guide inside it.
 */
export const FIRST_PROMPT_TOKENS = 40_000;

/** The most one more call can cost: a full prompt and every token written. */
export function worstStepMicroUsd(last: StepUsage | undefined): number {
  // A letter of Hindi can be a whole token, so letters count as tokens.
  const input = last
    ? last.inputTokens + last.outputTokens + TOOL_TEXT_LIMIT
    : FIRST_PROMPT_TOKENS;
  return (
    input * INPUT_MICRO_USD_PER_TOKEN +
    STEP_MAX_OUTPUT_TOKENS * OUTPUT_MICRO_USD_PER_TOKEN
  );
}

/** The most the next call and one after it, which reads its words, can cost. */
const worstTwoStepsMicroUsd = (last: StepUsage | undefined) =>
  2 * worstStepMicroUsd(last) +
  STEP_MAX_OUTPUT_TOKENS * INPUT_MICRO_USD_PER_TOKEN;

/**
 * Whether the next call may use tools, or must be the last. It may only
 * while it and the last call after it still fit the reservation, however
 * much they write.
 */
export function nextStep({
  finished,
  spentMicroUsd,
  elapsedMs,
}: {
  finished: readonly StepUsage[];
  spentMicroUsd: number;
  elapsedMs: number;
}): "tools" | "final" {
  return finished.length < MAX_TOOL_STEPS &&
    elapsedMs < TOOL_STEPS_UNTIL_MS &&
    spentMicroUsd + worstTwoStepsMicroUsd(finished.at(-1)) <= RESERVED_MICRO_USD
    ? "tools"
    : "final";
}

export type IndianMonth = {
  start: Date;
  /** When today began. */
  dayStart: Date;
  /** Days of the month still to come, today included. */
  daysLeft: number;
};

const startOf = (date: string): Date => {
  const parsed = parseIstDate(date);
  if (!parsed.ok) throw new RangeError(`Not a date: ${date}`);
  return parsed.start;
};

export function indianMonthAt(now: Date): IndianMonth {
  const month = periodMonthOf(now);
  const today = istDateOf(now);
  const [year = 0, number = 0] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return {
    start: startOf(`${month}-01`),
    dayStart: startOf(today),
    daysLeft: days - Number(today.slice(8)) + 1,
  };
}

/** What today may cost: some days' worth of what the month has left. */
export function dayLimitMicroUsd({
  budgetMicroUsd,
  spentBeforeTodayMicroUsd,
  daysLeft,
  shares,
}: {
  budgetMicroUsd: number;
  spentBeforeTodayMicroUsd: number;
  daysLeft: number;
  shares: number;
}): number {
  const left = Math.max(0, budgetMicroUsd - spentBeforeTodayMicroUsd);
  return (shares * left) / daysLeft;
}
