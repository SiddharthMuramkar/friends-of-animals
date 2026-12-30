import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/messages";
import type { Actor } from "@/server/actor";
import {
  assistantChat,
  assistantTopicDay,
  assistantUsage,
} from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

import { RESERVED_MICRO_USD } from "./domain/money";
import { ask, usageOf } from "./testing";

let h: Harness;
let actor: Actor;

beforeEach(async () => {
  h = await createHarness();
  await h.settings.set("assistant.access", "everyone");
  actor = await h.signIn(await h.seed.member());
});

describe("asking a question", () => {
  it("looks something up, answers and keeps the answer", async () => {
    h.assistantModel.script(
      { tools: [{ name: "searchSite", input: { query: "bird in string" } }] },
      {
        text: "Don't pull the string.\n[page:/awareness]\n[topic:hurt_animal]",
      }
    );

    const { events, outcome, answer } = await ask(h, actor, "A bird is stuck");

    expect(
      events.map((event) =>
        event.type === "activity" ? event.activity : event.type
      )
    ).toEqual(["thinking", "reading_site", "thinking", "writing", "done"]);
    expect(outcome).toBe("answered");
    expect(answer).toEqual({
      text: "Don't pull the string.",
      lang: "en-IN",
      cards: [{ kind: "page", href: "/awareness", label: "Awareness" }],
    });
    expect(await h.as(actor).myHelperChat()).toEqual({
      ok: true,
      chat: {
        owner: expect.any(String),
        turns: [
          { role: "person", text: "A bird is stuck" },
          { role: "helper", outcome: "answered", answer },
        ],
        answering: null,
      },
    });
    expect(await h.db.select().from(assistantTopicDay)).toEqual([
      { day: "2027-01-15", topic: "hurt_animal", result: "answered", count: 1 },
    ]);
  });

  it("remembers the conversation and never sends a raw path or an id", async () => {
    await ask(h, actor, "My name is a secret word: mango");
    await ask(
      h,
      actor,
      "And now?",
      "/institution/registrations/PAWS27-I-Q2W9R"
    );

    const [, second] = h.assistantModel.calls;
    expect(second?.prompt).toContain("mango");
    expect(second?.prompt).toContain(
      "They are on the page: /institution/registrations/[ref]"
    );
    expect(second?.prompt).not.toContain("Q2W9R");
    const [run] = h.assistantModel.runs;
    if (actor.kind !== "user") throw new Error("unreachable");
    expect(run?.user).not.toContain(actor.userId);
    expect(JSON.stringify(run?.instructions)).not.toContain(actor.userId);
  });

  it("encrypts the conversation", async () => {
    await ask(h, actor, "A very private question");

    const [row] = await h.db.select().from(assistantChat);
    expect(row?.turnsCiphertext).toMatch(/^v1:/);
    expect(JSON.stringify(row)).not.toContain("private question");
  });

  it("shows a help card when the model writes nothing", async () => {
    h.assistantModel.script({ text: "  " });

    const { outcome, answer } = await ask(h, actor, "Hello?");

    expect(outcome).toBe("empty");
    expect(answer.text).toBe(messages.helperAnswers.empty);
    expect(answer.cards.map((card) => card.kind)).toEqual([
      "page",
      "page",
      "page",
    ]);
  });

  it("answers kindly when the gateway refuses, at no cost, and lets them ask again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = Object.assign(new Error("secret prompt text"), {
      statusCode: 402,
    });
    h.assistantModel.script({ error: refused });

    const { outcome, answer } = await ask(h, actor, "Hello?");

    expect(outcome).toBe("failed");
    expect(answer.text).toBe(messages.helperAnswers.failed);
    // The gateway said no before any work: nothing was spent.
    expect(await usageOf(h, actor)).toMatchObject([
      { status: "settled", outcome: "failed", costMicroUsd: 0 },
    ]);
    expect(h.errors.reported).toHaveLength(1);
    expect((await ask(h, actor, "Again?")).outcome).toBe("answered");
  });

  it("marks an answer that ran out of room", async () => {
    h.assistantModel.script({ text: "The rule is", finishReason: "length" });

    const { outcome, answer } = await ask(h, actor, "Tell me the rules");

    expect(outcome).toBe("partial");
    expect(answer.text).toBe(
      `The rule is\n\n${messages.helperAnswers.partial}`
    );
  });

  it("answers without tools in the last step, and stops there", async () => {
    const look = {
      tools: [{ name: "competitions", input: {} }],
    };
    h.assistantModel.script(look, look, look, look, { text: "Here it is." });

    const { answer } = await ask(h, actor, "Which competitions are there?");

    expect(answer.text).toBe("Here it is.");
    expect(h.assistantModel.calls.map(({ toolChoice }) => toolChoice)).toEqual([
      "auto",
      "auto",
      "auto",
      "auto",
      "none",
    ]);
  });

  it("shows the help card without a call, a row or a crash where no model is set up", async () => {
    h.assistantModel.ready = false;

    const { outcome, answer } = await ask(h, actor, "Hello?");

    expect(outcome).toBe("empty");
    expect(answer.text).toBe(messages.helperAnswers.empty);
    expect(h.assistantModel.runs).toEqual([]);
    expect(await h.db.select().from(assistantUsage)).toEqual([]);
  });

  it.each([
    ["no message", { path: "/" }, "invalid"],
    ["an empty message", { message: "   ", path: "/" }, "invalid"],
    [
      "a whole address as the path",
      { message: "Hi", path: "https://x.test" },
      "invalid",
    ],
    ["history of its own", { message: "Hi", path: "/", turns: [] }, "invalid"],
    ["a long message", { message: "a".repeat(1001), path: "/" }, "too_long"],
  ])("refuses %s before the model", async (_, input, error) => {
    expect(await h.as(actor).askHelper(input)).toEqual({ ok: false, error });
    expect(h.assistantModel.runs).toEqual([]);
  });
});

describe("while an answer is being written", () => {
  /** Starts a question whose first step waits until `release` is called. */
  async function startSlowAnswer() {
    const { promise: until, resolve: release } = Promise.withResolvers<void>();
    h.assistantModel.script({ text: "Slow", until });
    const asked = await h.as(actor).askHelper({ message: "Wait", path: "/" });
    if (!asked.ok) throw new Error(asked.error);
    const { promise: outcome, resolve } = Promise.withResolvers<string>();
    const finished = asked.run((event) => {
      if (event.type === "done") resolve(event.outcome);
    });
    await vi.waitFor(() => expect(h.assistantModel.calls).toHaveLength(1));
    return { release, finished, outcome };
  }

  it("shows it to another tab, and refuses a second question", async () => {
    const slow = await startSlowAnswer();

    await vi.waitFor(async () =>
      expect(await h.as(actor).myHelperChat()).toMatchObject({
        chat: {
          turns: [{ role: "person", text: "Wait" }],
          answering: { activity: "writing", startedAt: expect.any(String) },
        },
      })
    );
    expect(
      await h.as(actor).askHelper({ message: "Another", path: "/" })
    ).toEqual({ ok: false, error: "busy" });

    slow.release();
    await slow.finished;
    expect(await slow.outcome).toBe("answered");
  });

  it("stops when they press Stop, and counts the cut call in full", async () => {
    const slow = await startSlowAnswer();

    await h.as(actor).stopHelperAnswer();
    await slow.finished;

    expect(await slow.outcome).toBe("stopped");
    expect(await usageOf(h, actor)).toMatchObject([
      { status: "settled", outcome: "stopped", costMicroUsd: 240_000 },
    ]);
    expect(await h.as(actor).myHelperChat()).toMatchObject({
      chat: { answering: null, turns: [{}, { outcome: "stopped" }] },
    });
  });

  it("stops when they sign out, and what they wrote stays deleted", async () => {
    const slow = await startSlowAnswer();

    await h.as(actor).signOutEverywhere();
    await slow.finished;

    expect(await slow.outcome).toBe("stopped");
    expect(await h.db.select().from(assistantChat)).toEqual([]);
    expect(await usageOf(h, actor)).toMatchObject([{ status: "settled" }]);
  });

  it("shows a crashed answer as failed once its reservation is over, at full cost", async () => {
    await startSlowAnswer();
    // The server dies here: nothing settles.
    h.clock.advance({ minutes: 15 });

    expect(await h.as(actor).myHelperChat()).toMatchObject({
      chat: {
        answering: null,
        turns: [{ text: "Wait" }, { outcome: "failed" }],
      },
    });
    expect((await ask(h, actor, "Again?")).outcome).toBe("answered");
    expect(await usageOf(h, actor)).toMatchObject([
      {
        status: "settled",
        outcome: "failed",
        costMicroUsd: RESERVED_MICRO_USD,
      },
      { status: "settled", outcome: "answered" },
    ]);
  });
});

describe("the conversation's end", () => {
  it("is gone after 30 minutes, deleted by whoever looks first", async () => {
    await ask(h, actor, "Remember me");
    h.clock.advance({ minutes: 31 });

    expect(await h.as(actor).myHelperChat()).toMatchObject({
      chat: { turns: [], answering: null },
    });
    expect(await h.db.select().from(assistantChat)).toEqual([]);
  });

  it("is deleted by the next question anyone asks", async () => {
    await ask(h, actor, "Remember me");
    h.clock.advance({ minutes: 31 });
    const other = await h.signIn(await h.seed.member());
    await ask(h, other, "Hello");

    const rows = await h.db.select().from(assistantChat);
    expect(rows).toHaveLength(1);
    expect(other).toMatchObject({ userId: rows[0]?.userId });
  });

  it("is deleted when they clear it, and when the helper is turned off", async () => {
    await ask(h, actor, "One");
    await h.as(actor).forgetHelperChat();
    expect(await h.db.select().from(assistantChat)).toEqual([]);

    await ask(h, actor, "Two");
    const admin = h.as(await h.signIn(await h.seed.superAdmin()));
    expect(
      await admin.changeSetting({ key: "assistant.access", value: "off" })
    ).toMatchObject({ ok: true });
    expect(await h.db.select().from(assistantChat)).toEqual([]);
  });

  it("belongs to one person only", async () => {
    await ask(h, actor, "Mine");
    const other = await h.signIn(await h.seed.member());

    expect(await h.as(other).myHelperChat()).toMatchObject({
      chat: { turns: [] },
    });
    await h.as(other).forgetHelperChat();
    await h.as(other).stopHelperAnswer();
    expect(await h.as(actor).myHelperChat()).toMatchObject({
      chat: { turns: [{ text: "Mine" }, {}] },
    });
  });

  it("keeps the newest turns only", async () => {
    for (let index = 0; index < 8; index++) {
      await ask(h, actor, `Question ${index}`);
      h.clock.advance({ minutes: 4 });
    }

    const read = await h.as(actor).myHelperChat();
    if (!read.ok) throw new Error(read.error);
    expect(read.chat.turns).toHaveLength(12);
    expect(read.chat.turns[0]).toEqual({ role: "person", text: "Question 2" });
  });
});

describe("a thumb up or down", () => {
  it("counts once for an answer, by its topic, with no name", async () => {
    h.assistantModel.script({ text: "It is free.\n[topic:fees]" });
    await ask(h, actor, "What does it cost?");

    await h.as(actor).rateHelperAnswer({ helpful: false });
    await h.as(actor).rateHelperAnswer({ helpful: true });

    expect(
      await h.db
        .select()
        .from(assistantTopicDay)
        .where(eq(assistantTopicDay.topic, "fees"))
        .orderBy(assistantTopicDay.result)
    ).toEqual([
      { day: "2027-01-15", topic: "fees", result: "answered", count: 1 },
      { day: "2027-01-15", topic: "fees", result: "unhelpful", count: 1 },
    ]);
  });

  it("does nothing without an answer to rate", async () => {
    expect(await h.as(actor).rateHelperAnswer({ helpful: true })).toEqual({
      ok: true,
    });
    expect(await h.as(actor).rateHelperAnswer({ helpful: "yes" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await h.db.select().from(assistantTopicDay)).toEqual([]);
  });
});
