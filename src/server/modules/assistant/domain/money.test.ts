import { describe, expect, it } from "vitest";

import {
  STEP_MAX_OUTPUT_TOKENS,
  type StepUsage,
} from "@/server/ports/assistant-model";

import {
  indianMonthAt,
  nextStep,
  RESERVED_MICRO_USD,
  TOOL_TEXT_LIMIT,
} from "./money";

const step = (usage: Partial<StepUsage>): StepUsage => ({
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  costMicroUsd: 0,
  ...usage,
});

describe("nextStep", () => {
  it("never lets a question cost more than it reserved, however much is written", () => {
    // The most expensive question there can be: every call writes all it may
    // and the tools add all they may at once.
    let input = 40_000;
    const finished: StepUsage[] = [];
    let spentMicroUsd = 0;
    for (let calls = 0; calls < 10; calls++) {
      const next = nextStep({ finished, spentMicroUsd, elapsedMs: 0 });
      const costMicroUsd = input * 2 + STEP_MAX_OUTPUT_TOKENS * 10;
      spentMicroUsd += costMicroUsd;
      finished.push(
        step({
          inputTokens: input,
          outputTokens: STEP_MAX_OUTPUT_TOKENS,
          costMicroUsd,
        })
      );
      if (next === "final") break;
      input += STEP_MAX_OUTPUT_TOKENS + (calls === 0 ? TOOL_TEXT_LIMIT : 0);
    }
    expect(finished.length).toBeGreaterThan(1);
    expect(spentMicroUsd).toBeLessThanOrEqual(RESERVED_MICRO_USD);
  });

  it("allows four steps with tools when they are cheap", () => {
    const cheap = step({ inputTokens: 8000, outputTokens: 900 });
    const next = (count: number) =>
      nextStep({
        finished: Array.from({ length: count }, () => cheap),
        spentMicroUsd: count * 25_000,
        elapsedMs: 60_000,
      });
    expect([0, 1, 2, 3, 4].map(next)).toEqual([
      "tools",
      "tools",
      "tools",
      "tools",
      "final",
    ]);
  });
});

describe("indianMonthAt", () => {
  it("follows the calendar in India", () => {
    expect(indianMonthAt(new Date("2027-01-31T18:30:00Z"))).toEqual({
      start: new Date("2027-01-31T18:30:00Z"),
      dayStart: new Date("2027-01-31T18:30:00Z"),
      daysLeft: 28,
    });
    expect(indianMonthAt(new Date("2027-01-31T18:29:59Z")).daysLeft).toBe(1);
  });
});
