import { beforeEach, describe, expect, it } from "vitest";

import type { Actor } from "@/server/actor";
import { assistantUsage } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { createHarness, type Harness } from "@/test/harness";

import { ask, usageOf } from "./testing";
import { QUESTIONS_PER_HOUR } from "./usage";

let h: Harness;
let actor: Actor;

// 17 January 2027, 10:00 in India: 15 days of the month left, today included.
const NOW = new Date("2027-01-17T04:30:00Z");

beforeEach(async () => {
  h = await createHarness({ now: NOW });
  await h.settings.set("assistant.access", "everyone");
  await h.settings.set("assistant.monthlyBudgetDollars", 100);
  await h.settings.set("assistant.personMonthlyDollars", 15);
  await h.settings.set("assistant.dailyShares", 3);
  actor = await h.signIn(await h.seed.member());
});

const userIdOf = (person: Actor) => {
  if (person.kind !== "user") throw new Error("Needs a signed-in user");
  return person.userId;
};

/** A question that already happened. */
async function row(person: Actor, dollars: number, startedAt: Date) {
  await h.db.insert(assistantUsage).values({
    id: uuidv7(startedAt),
    userId: userIdOf(person),
    status: "settled",
    outcome: "answered",
    reservedMicroUsd: 750_000,
    costMicroUsd: dollars * 1_000_000,
    startedAt,
    reservedUntil: new Date(startedAt.getTime() + 14 * 60_000),
    settledAt: startedAt,
  });
}

const stranger = async () => h.signIn(await h.seed.member());
const asking = () => h.as(actor).askHelper({ message: "Hello", path: "/" });

describe("what a question costs", () => {
  it("settles to the larger of the two prices the gateway gives", async () => {
    h.assistantModel.script({ text: "Hi", cost: "0", marketCost: "0.0421" });
    await ask(h, actor, "Hello");

    expect(await usageOf(h, actor)).toMatchObject([
      {
        status: "settled",
        outcome: "answered",
        costMicroUsd: 42_100,
        steps: 1,
        settledAt: NOW,
      },
    ]);
  });

  it("falls back on the tokens, and adds up every step and web search", async () => {
    h.webSearch.hits = [];
    h.assistantModel.script(
      { tools: [{ name: "webSearch", input: { query: "monsoon dogs" } }] },
      { text: "Hi", inputTokens: 2000, outputTokens: 500 }
    );
    await ask(h, actor, "Hello");

    // 1000 × $2 + 100 × $10, then 2000 × $2 + 500 × $10, a million; and
    // one search.
    const [settled] = await usageOf(h, actor);
    expect(settled).toMatchObject({
      steps: 2,
      webSearches: 1,
      inputTokens: 3000,
      outputTokens: 600,
    });
    expect(settled?.costMicroUsd).toBeGreaterThan(3000 + 9000);
  });
});

const strangerAsks = async () =>
  h.as(await stranger()).askHelper({ message: "Hi", path: "/" });

describe("the limits", () => {
  it("stops the whole site at the month's budget, counting what is only reserved", async () => {
    const other = await stranger();
    await row(other, 98.9, new Date("2027-01-02T10:00:00Z"));
    expect(await asking()).toMatchObject({ ok: true });

    // $98.90 spent and $0.60 reserved leaves less than one more question.
    // It comes back when that answer is done, so they may try again.
    expect(await strangerAsks()).toEqual({ ok: false, error: "crowded" });
    await row(other, 0.6, new Date("2027-01-02T11:00:00Z"));
    expect(await strangerAsks()).toEqual({ ok: false, error: "month_limit" });
    expect(h.assistantModel.runs).toHaveLength(0);
  });

  it("starts again with the month in India", async () => {
    await row(await stranger(), 200, new Date("2027-01-10T10:00:00Z"));
    expect(await asking()).toEqual({ ok: false, error: "month_limit" });

    // 1 February, 00:01 in India; still January in London.
    h.clock.set(new Date("2027-01-31T18:31:00Z"));
    actor = await h.signIn(await h.seed.member());
    expect(await asking()).toMatchObject({ ok: true });
  });

  it("spreads what is left over the month: three days' share a day", async () => {
    // $75 left on the morning of the 17th, 15 days to go: $15 a day.
    const other = await stranger();
    await row(other, 25, new Date("2027-01-05T10:00:00Z"));
    await row(other, 14.9, new Date("2027-01-17T01:00:00Z"));
    expect(await asking()).toMatchObject({ ok: true });

    await row(other, 0.1, new Date("2027-01-17T02:00:00Z"));
    expect(await strangerAsks()).toEqual({ ok: false, error: "day_limit" });
  });

  it("keeps a crowd that asks at one moment inside the day's share", async () => {
    // $15 a day, $13 of it spent: room for three reservations of $0.60.
    const other = await stranger();
    await row(other, 25, new Date("2027-01-05T10:00:00Z"));
    await row(other, 13, new Date("2027-01-17T01:00:00Z"));

    const answers = [];
    for (let n = 0; n < 5; n++) answers.push(await strangerAsks());

    expect(answers).toMatchObject([
      { ok: true },
      { ok: true },
      { ok: true },
      { ok: false, error: "crowded" },
      { ok: false, error: "crowded" },
    ]);
  });

  it("stops one person at their own monthly limit, and nobody else", async () => {
    await row(actor, 14.5, new Date("2027-01-03T10:00:00Z"));

    expect(await asking()).toEqual({ ok: false, error: "person_limit" });
    expect((await ask(h, await stranger(), "Hi")).outcome).toBe("answered");
  });

  it("slows down someone who asks far too often", async () => {
    for (let index = 0; index < QUESTIONS_PER_HOUR; index++) {
      await row(actor, 0.001, new Date(NOW.getTime() - index * 60_000));
    }
    expect(await asking()).toEqual({ ok: false, error: "too_many" });

    h.clock.advance({ minutes: 61 });
    expect(await asking()).toMatchObject({ ok: true });
  });

  it("answers one question at a time for each person", async () => {
    expect(await asking()).toMatchObject({ ok: true });
    expect(await asking()).toEqual({ ok: false, error: "busy" });
    expect((await ask(h, await stranger(), "Hi")).outcome).toBe("answered");
  });

  it("counts a question whose server died at its whole reservation, for good", async () => {
    for (let index = 0; index < 3; index++) {
      expect(await asking()).toMatchObject({ ok: true });
      h.clock.advance({ minutes: 15 });
    }
    await ask(h, actor, "Hello");

    const costs = (await usageOf(h, actor)).map((usage) => usage.costMicroUsd);
    expect(costs.slice(0, 3)).toEqual([600_000, 600_000, 600_000]);
  });
});

describe("one question's own limit", () => {
  const look = {
    tools: [{ name: "competitions", input: {} }],
  };

  it("makes the next step the last when two more could pass the reservation", async () => {
    h.assistantModel.script(
      { ...look, marketCost: "0.30" },
      { text: "Here is what I found." }
    );
    const { answer } = await ask(h, actor, "Tell me everything");

    expect(answer.text).toBe("Here is what I found.");
    expect(h.assistantModel.calls.map(({ toolChoice }) => toolChoice)).toEqual([
      "auto",
      "none",
    ]);
  });

  it("starts no step with tools after five minutes", async () => {
    h.assistantModel.script(() => {
      h.clock.advance({ minutes: 5 });
      return look;
    });
    await ask(h, actor, "Tell me everything");

    expect(h.assistantModel.calls.map(({ toolChoice }) => toolChoice)).toEqual([
      "auto",
      "none",
    ]);
  });
});
