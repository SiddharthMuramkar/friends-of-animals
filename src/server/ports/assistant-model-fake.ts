// The helper's model everywhere but production: costs nothing, needs no
// network and always answers the same way, through the real loop. It looks
// one thing up on the site and then says what it is, so the whole path from
// the panel to the stored answer can be tried and tested in a browser.
//
// Loads under plain Node: relative imports only.

import { setTimeout as sleep } from "node:timers/promises";

import type { LanguageModel } from "ai";

import type { AssistantModel } from "./assistant-model";

type FakeLanguageModel = Extract<LanguageModel, { specificationVersion: "v4" }>;
type StreamResult = Awaited<ReturnType<FakeLanguageModel["doStream"]>>;
type StreamPart =
  StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;
type CallOptions = Parameters<FakeLanguageModel["doStream"]>[0];

/** What a scripted step says, asks for, or fails with. */
export type FakeStep = {
  text?: string;
  tools?: { name: string; input: unknown }[];
  error?: unknown;
  /** Waits here, after the text, before the step ends. */
  until?: Promise<unknown>;
  /** What the gateway says it cost, in dollars. */
  cost?: string;
  marketCost?: string;
  inputTokens?: number;
  outputTokens?: number;
  finishReason?: "stop" | "length";
};

export const FAKE_ANSWER =
  "This is a practice answer. The helper gives real answers only on the " +
  "live site.";

/** In a question, makes the answer slow, so a browser can leave or stop it. */
export const TAKE_YOUR_TIME = "Take your time.";
const SLOW_MS = 6_000;

function partsOf(step: FakeStep, call: number): StreamPart[] {
  const toolCalls = step.tools ?? [];
  return [
    { type: "stream-start", warnings: [] },
    ...(step.text
      ? ([
          { type: "text-start", id: "1" },
          { type: "text-delta", id: "1", delta: step.text },
          { type: "text-end", id: "1" },
        ] satisfies StreamPart[])
      : []),
    ...toolCalls.map(({ name, input }, index): StreamPart => ({
      type: "tool-call",
      toolCallId: `call-${call}-${index}`,
      toolName: name,
      input: JSON.stringify(input),
    })),
    {
      type: "finish",
      finishReason: {
        unified:
          toolCalls.length > 0 ? "tool-calls" : (step.finishReason ?? "stop"),
        raw: undefined,
      },
      usage: {
        inputTokens: {
          total: step.inputTokens ?? 1000,
          noCache: step.inputTokens ?? 1000,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: {
          total: step.outputTokens ?? 100,
          text: step.outputTokens ?? 100,
          reasoning: 0,
        },
      },
      ...(step.cost || step.marketCost
        ? {
            providerMetadata: {
              gateway: {
                ...(step.cost ? { cost: step.cost } : {}),
                ...(step.marketCost ? { marketCost: step.marketCost } : {}),
              },
            },
          }
        : {}),
    },
  ];
}

/** A language model that plays `next(options)` for each call it gets. */
export function scriptedLanguageModel(
  next: (options: CallOptions, call: number) => FakeStep
): FakeLanguageModel {
  let calls = 0;
  return {
    specificationVersion: "v4",
    provider: "fake",
    modelId: "fake",
    supportedUrls: {},
    doGenerate() {
      throw new Error("The helper only streams");
    },
    async doStream(options) {
      const call = calls++;
      const step = next(options, call);
      if (step.error !== undefined) throw step.error;
      const parts = partsOf(step, call);
      const finish = parts.pop();
      return {
        stream: new ReadableStream<StreamPart>({
          async start(controller) {
            for (const part of parts) controller.enqueue(part);
            const aborted = new Promise<never>((_resolve, reject) => {
              options.abortSignal?.addEventListener("abort", () =>
                reject(options.abortSignal?.reason as Error)
              );
            });
            try {
              await Promise.race([step.until, aborted]);
              if (finish) controller.enqueue(finish);
              controller.close();
            } catch (error) {
              controller.error(error);
            }
          },
        }),
      };
    },
  };
}

export const fakeAssistantModel: AssistantModel = {
  ready: true,
  async *answer(run) {
    const { runAssistantLoop } = await import("./assistant-model-loop");
    const query = run.messages.at(-1)?.text ?? "";
    yield* runAssistantLoop(
      scriptedLanguageModel((options) =>
        options.prompt.some(({ role }) => role === "tool")
          ? {
              text: FAKE_ANSWER,
              ...(query.includes(TAKE_YOUR_TIME)
                ? { until: sleep(SLOW_MS) }
                : {}),
            }
          : { tools: [{ name: "searchSite", input: { query } }] }
      ),
      run
    );
  },
};
