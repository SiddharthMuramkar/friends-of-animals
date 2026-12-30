// The helper's language model. One call answers one question: it runs the
// whole loop of thinking, reading with tools and writing, and reports what
// happens as events. The module decides what the model may read and spend
// (src/server/modules/assistant); this port only runs it.
//
// The adapters load the AI SDK when a question is asked, never when the app
// starts: this file is imported by every route.
//
// Loads under plain Node: relative imports only.

import type { z } from "zod";

export type AssistantTool = {
  description: string;
  input: z.ZodType;
  run: (input: unknown) => Promise<unknown>;
};

/** What one call to the model used. Costs are millionths of a US dollar. */
export type StepUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costMicroUsd: number;
};

export type AssistantRun = {
  /** Tells the gateway people apart; a keyed hash, never an id or address. */
  user: string;
  instructions: string;
  messages: readonly { role: "user" | "assistant"; text: string }[];
  tools: Readonly<Record<string, AssistantTool>>;
  /** Aborts the model: the person pressed Stop, or their account ended. */
  signal: AbortSignal;
  /**
   * Runs before each call to the model with what the finished ones used, so
   * they are recorded before more is spent. "final" is the last call: it
   * must answer with what it has. Throwing ends the run.
   */
  beforeStep: (finished: readonly StepUsage[]) => Promise<"tools" | "final">;
};

export type AssistantModelEvent =
  | { type: "thinking" }
  | { type: "tool"; name: string }
  | { type: "writing" }
  /** Always last, and always sent. */
  | {
      type: "end";
      text: string;
      /** The text stops short: the model ran out of room. */
      truncated: boolean;
      steps: readonly StepUsage[];
      /** A call that was cut off, so what it cost is unknown. */
      unfinished: boolean;
      error?: unknown;
    };

export type AssistantModel = {
  /** False where no model can answer: the helper then shows its help card. */
  ready: boolean;
  answer(run: AssistantRun): AsyncIterable<AssistantModelEvent>;
};

export class AssistantModelNotConfiguredError extends Error {
  constructor() {
    super("The helper's model has no AI Gateway credential");
    this.name = "AssistantModelNotConfiguredError";
  }
}

export const unconfiguredAssistantModel: AssistantModel = {
  ready: false,
  answer() {
    throw new AssistantModelNotConfiguredError();
  },
};

/** At most this much thinking and writing in one call. */
export const STEP_MAX_OUTPUT_TOKENS = 16_000;
/** Dollars per million tokens, which is also millionths of a dollar each. */
export const INPUT_MICRO_USD_PER_TOKEN = 2;
export const OUTPUT_MICRO_USD_PER_TOKEN = 10;
