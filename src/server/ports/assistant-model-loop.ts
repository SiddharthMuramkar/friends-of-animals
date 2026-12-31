// The answer loop over the AI SDK, shared by the real model and the fake
// one. Loaded only when a question is asked (assistant-model.ts).

import {
  RetryError,
  streamText,
  tool,
  type LanguageModel,
  type LanguageModelUsage,
  type ProviderMetadata,
  type ToolSet,
} from "ai";

import {
  INPUT_MICRO_USD_PER_TOKEN,
  OUTPUT_MICRO_USD_PER_TOKEN,
  STEP_MAX_OUTPUT_TOKENS,
  type AssistantModelEvent,
  type AssistantRun,
  type StepUsage,
} from "./assistant-model";

/**
 * The route may run for 800 seconds. The last tool step may start at 300
 * (the module's rule), so two steps and their tools still end in time to
 * store the answer.
 */
const TIMEOUT = { stepMs: 215_000, toolMs: 15_000, totalMs: 760_000 };

const FINAL_STEP_NOTE =
  "You can't look anything else up now. Answer the person with what you " +
  "have, in their language. If something is missing, say so plainly and say " +
  "what they can do instead.";

/**
 * What a step cost. The gateway says so twice, as text: what it charged and
 * the list price. The larger one counts, because a prepaid pass charges
 * nothing. Without either, the tokens at list price.
 */
export function stepUsage(
  usage: LanguageModelUsage,
  metadata: ProviderMetadata | undefined
): StepUsage {
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? STEP_MAX_OUTPUT_TOKENS;
  const dollars = Math.max(
    ...["cost", "marketCost"].map((key) => {
      const value = Number(metadata?.gateway?.[key]);
      return Number.isFinite(value) ? value : 0;
    })
  );
  return {
    inputTokens,
    cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
    outputTokens,
    reasoningTokens: usage.outputTokenDetails.reasoningTokens ?? 0,
    costMicroUsd:
      dollars > 0
        ? Math.ceil(dollars * 1_000_000)
        : inputTokens * INPUT_MICRO_USD_PER_TOKEN +
          outputTokens * OUTPUT_MICRO_USD_PER_TOKEN,
  };
}

/**
 * Whether the gateway itself said the call failed: with an error status, or,
 * once the stream was open, with an error message in it. That message arrives
 * as plain data. A lost connection or a timeout is an Error of our own side,
 * and says nothing about what the call cost.
 */
function wasRefused(error: unknown): boolean {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (typeof cause !== "object" || cause === null) return false;
  if ("statusCode" in cause && typeof cause.statusCode === "number") {
    return cause.statusCode >= 400;
  }
  return !(cause instanceof Error) && "message" in cause;
}

export async function* runAssistantLoop(
  model: LanguageModel,
  run: AssistantRun,
  options: Pick<Parameters<typeof streamText>[0], "providerOptions"> = {}
): AsyncGenerator<AssistantModelEvent> {
  const steps: StepUsage[] = [];
  const tools: ToolSet = Object.fromEntries(
    Object.entries(run.tools).map(
      ([name, { description, input, run: execute }]) => [
        name,
        tool({
          description,
          inputSchema: input,
          execute: (value) => execute(value),
        }),
      ]
    )
  );
  let calls = 0;
  let last = false;
  // Something of the current call has arrived, so it will be charged for.
  let arrived = false;
  let text = "";
  let stepText = "";
  let truncated = false;
  let error: unknown;

  const result = streamText({
    ...options,
    model,
    reasoning: "max",
    maxOutputTokens: STEP_MAX_OUTPUT_TOKENS,
    maxRetries: 1,
    // Questions and answers must reach no trace, log or error report.
    telemetry: { isEnabled: false },
    onError: () => {},
    instructions: run.instructions,
    messages: run.messages.map(({ role, text: content }) => ({
      role,
      content,
    })),
    tools,
    timeout: TIMEOUT,
    abortSignal: run.signal,
    prepareStep: async ({ steps: finished, messages }) => {
      last =
        (await run.beforeStep(
          finished.map((step) => stepUsage(step.usage, step.providerMetadata))
        )) === "final";
      calls += 1;
      return last
        ? {
            // The tools stay listed, so the cached start of the prompt holds.
            toolChoice: "none",
            messages: [...messages, { role: "user", content: FINAL_STEP_NOTE }],
          }
        : {};
    },
    stopWhen: () => last,
  });

  try {
    for await (const part of result.stream) {
      switch (part.type) {
        case "start-step":
          stepText = "";
          arrived = false;
          yield { type: "thinking" };
          break;
        case "reasoning-delta":
        case "tool-input-delta":
          arrived = true;
          break;
        case "tool-call":
          arrived = true;
          yield { type: "tool", name: part.toolName };
          break;
        case "text-delta":
          if (stepText === "" && part.text.trim()) yield { type: "writing" };
          stepText += part.text;
          arrived = true;
          break;
        case "finish-step":
          arrived = false;
          steps.push(stepUsage(part.usage, part.providerMetadata));
          // Only the newest text: what it wrote on the way to a tool was
          // about to change.
          if (stepText.trim()) text = stepText;
          truncated = part.finishReason === "length";
          stepText = "";
          break;
        case "error":
          error ??= part.error;
          break;
        case "abort":
          error ??= new Error("The answer was stopped");
          break;
      }
    }
  } catch (thrown) {
    error ??= thrown;
  }
  // Cut off while writing: what there is may still help.
  if (error !== undefined && stepText.trim()) {
    text = stepText;
    truncated = true;
  }
  yield {
    type: "end",
    text: text.trim(),
    truncated,
    steps,
    unfinished: calls > steps.length && (arrived || !wasRefused(error)),
    ...(error === undefined ? {} : { error }),
  };
}
