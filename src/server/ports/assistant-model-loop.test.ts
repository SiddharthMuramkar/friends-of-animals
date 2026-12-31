import type { LanguageModelUsage } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { AssistantModelEvent, AssistantRun } from "./assistant-model";
import {
  FAKE_ANSWER,
  fakeAssistantModel,
  scriptedLanguageModel,
  type FakeStep,
} from "./assistant-model-fake";
import { ASSISTANT_HOSTS, gatewayOptions } from "./assistant-model-gateway";
import { runAssistantLoop, stepUsage } from "./assistant-model-loop";

type Options = Parameters<
  ReturnType<typeof scriptedLanguageModel>["doStream"]
>[0];

/** Plays `steps`; returns the events and what the provider was sent. */
async function play(steps: FakeStep[], over: Partial<AssistantRun> = {}) {
  const sent: Options[] = [];
  const events: AssistantModelEvent[] = [];
  const run: AssistantRun = {
    user: "someone",
    instructions: "Be kind.",
    messages: [{ role: "user", text: "Hello" }],
    tools: {
      look: {
        description: "Looks.",
        input: z.strictObject({ at: z.string() }),
        run: async (input) => ({ saw: input }),
      },
    },
    signal: new AbortController().signal,
    beforeStep: async (finished) => (finished.length < 4 ? "tools" : "final"),
    ...over,
  };
  const model = scriptedLanguageModel((options, call) => {
    sent.push(options);
    return steps[call] ?? { text: "Done." };
  });
  for await (const event of runAssistantLoop(model, run, {
    providerOptions: gatewayOptions(run.user),
  })) {
    events.push(event);
  }
  const end = events.at(-1);
  if (end?.type !== "end") throw new Error("No end");
  return { sent, events, end };
}

const look = (at = "a bird"): FakeStep => ({
  tools: [{ name: "look", input: { at } }],
});

describe("what the provider is sent", () => {
  it("is the highest effort, 16k tokens, and only the hosts that were tested", async () => {
    const { sent } = await play([{ text: "Hi." }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      reasoning: "max",
      maxOutputTokens: 16_000,
      providerOptions: {
        gateway: {
          only: ["token-pass", "wafer"],
          order: ["token-pass", "wafer"],
          zeroDataRetention: true,
          disallowPromptTraining: true,
          user: "someone",
        },
      },
    });
    // No list of other models to fall back on.
    expect(sent[0]?.providerOptions?.gateway).not.toHaveProperty("models");
    expect(ASSISTANT_HOSTS).toEqual(["token-pass", "wafer"]);
  });
});

describe("the loop", () => {
  it("reads with tools, then answers", async () => {
    const { events, sent } = await play([look(), { text: "A bird." }]);
    expect(events).toMatchObject([
      { type: "thinking" },
      { type: "tool", name: "look" },
      { type: "thinking" },
      { type: "writing" },
      { type: "end", text: "A bird.", truncated: false, unfinished: false },
    ]);
    expect(JSON.stringify(sent[1]?.prompt)).toContain("a bird");
  });

  it("makes the fifth call the last, without tools but with the same start", async () => {
    const { sent, end } = await play([
      look(),
      look(),
      look(),
      look(),
      { text: "That is all." },
      { text: "Never asked." },
    ]);
    expect(sent.map(({ toolChoice }) => toolChoice?.type)).toEqual([
      "auto",
      "auto",
      "auto",
      "auto",
      "none",
    ]);
    expect(sent[4]?.tools).toEqual(sent[0]?.tools);
    expect(JSON.stringify(sent[4]?.prompt)).toContain(
      "can't look anything else up now"
    );
    expect(end).toMatchObject({ text: "That is all.", steps: { length: 5 } });
  });

  it("ends even if the last call asks for a tool", async () => {
    const { end, sent } = await play([look(), look()], {
      beforeStep: async (finished) => (finished.length < 1 ? "tools" : "final"),
    });
    expect(sent).toHaveLength(2);
    expect(end).toMatchObject({ text: "", unfinished: false });
  });

  it("tells the model when it asks for a tool wrongly, and carries on", async () => {
    const { sent, end } = await play([
      { tools: [{ name: "look", input: { at: "x", school: "y" } }] },
      { tools: [{ name: "deleteEverything", input: {} }] },
      { text: "Sorry." },
    ]);
    expect(JSON.stringify(sent[1]?.prompt)).toContain("Invalid input");
    expect(JSON.stringify(sent[2]?.prompt)).toContain("deleteEverything");
    expect(end.text).toBe("Sorry.");
  });

  it("keeps what was written when a call breaks off, and says it may have cost", async () => {
    const stop = new AbortController();
    const { end } = await play(
      [{ text: "Half of", until: new Promise(() => {}) }],
      {
        signal: stop.signal,
        beforeStep: async () => {
          setTimeout(() => stop.abort(), 20);
          return "tools";
        },
      }
    );
    expect(end).toMatchObject({
      text: "Half of",
      truncated: true,
      unfinished: true,
      steps: [],
    });
    expect(end.error).toBeDefined();
  });

  it("costs nothing when the gateway refuses the call", async () => {
    const error = Object.assign(new Error("402"), { statusCode: 402 });
    expect((await play([{ error }])).end).toMatchObject({
      text: "",
      unfinished: false,
      steps: [],
      error,
    });
    // Said inside the stream, as plain data, when the host could not start.
    const said = { type: "internal_server_error", message: "No host" };
    expect((await play([{ error: said }])).end).toMatchObject({
      unfinished: false,
      steps: [],
    });
    // A lost connection says nothing about the money.
    expect((await play([{ error: new Error("reset") }])).end).toMatchObject({
      unfinished: true,
    });
  });

  it("stops before a call when the question may not go on", async () => {
    const { end, sent } = await play([], {
      beforeStep: async () => {
        throw new Error("over");
      },
    });
    expect(sent).toEqual([]);
    expect(end.text).toBe("");
    expect(end.error).toBeDefined();
  });
});

describe("what a call cost", () => {
  const usage = {
    inputTokens: 3000,
    outputTokens: 500,
    totalTokens: 3500,
    inputTokenDetails: {
      noCacheTokens: 1000,
      cacheReadTokens: 2000,
      cacheWriteTokens: 0,
    },
    outputTokenDetails: { textTokens: 100, reasoningTokens: 400 },
  } satisfies LanguageModelUsage;

  it.each([
    ["the charge", { cost: "0.012", marketCost: "0.010" }, 12_000],
    [
      "the list price under a prepaid pass",
      { cost: "0", marketCost: "0.0099001" },
      9_901,
    ],
    ["the tokens when both are missing", {}, 11_000],
    ["the tokens when both are unreadable", { cost: "n/a" }, 11_000],
  ])("is %s", (_, gateway, costMicroUsd) => {
    expect(stepUsage(usage, { gateway })).toEqual({
      inputTokens: 3000,
      cachedInputTokens: 2000,
      outputTokens: 500,
      reasoningTokens: 400,
      costMicroUsd,
    });
  });
});

it("the practice model answers the same way each time, through the real loop", async () => {
  const run = async () => {
    const events: AssistantModelEvent[] = [];
    for await (const event of fakeAssistantModel.answer({
      user: "someone",
      instructions: "",
      messages: [{ role: "user", text: "Hello" }],
      tools: {
        searchSite: {
          description: "Searches.",
          input: z.object({ query: z.string() }),
          run: async () => "nothing",
        },
      },
      signal: new AbortController().signal,
      beforeStep: async () => "tools",
    })) {
      events.push(event);
    }
    return events;
  };
  const events = await run();
  expect(events.at(-1)).toMatchObject({ type: "end", text: FAKE_ANSWER });
  expect(await run()).toEqual(events);
});
