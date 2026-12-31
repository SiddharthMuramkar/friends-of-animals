// The budget under real parallel questions: PGlite has one connection, so
// only PostgreSQL shows two of them being counted at the same moment.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Actor } from "@/server/actor";
import { assistantChat, assistantUsage } from "@/server/db/schema";
import { createPgWorld, type PgWorld } from "@/test/pg";

import { ask, usageOf } from "./testing";

let world: PgWorld;
beforeAll(() => {
  world = createPgWorld();
});
beforeEach(async () => {
  world.clock.set(new Date());
  world.assistantModel.runs.length = 0;
  await world.db.delete(assistantChat);
  await world.db.delete(assistantUsage);
  await world.deps.settings.set("assistant.access", "everyone");
  await world.deps.settings.set("assistant.dailyShares", 31);
  await world.deps.settings.set("assistant.personMonthlyDollars", 50);
});
afterAll(async () => {
  await world.deps.settings.set("assistant.access", "off");
  await world.close();
});

const person = async (): Promise<Actor> =>
  world.signedIn(await world.seed.member({ email: world.uniqueEmail() }));

const asking = async (actor: Actor) => {
  const asked = await world
    .as(actor)
    .askHelper({ message: "Hello", path: "/" });
  return asked.ok ? "reserved" : asked.error;
};

/**
 * Starts every question at once: each waits for the budget's own lock. Up
 * to five, so the check for waiters still finds a free connection.
 */
async function together(actors: Actor[]) {
  let pending!: Promise<string[]>;
  await world.sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(581, 1)`;
    pending = Promise.all(actors.map(asking));
    await world.waitForLockWaiters(2);
  });
  return (await pending).toSorted();
}

describe("questions asked at the same moment", () => {
  it("can't pass the month's budget together", async () => {
    await world.deps.settings.set("assistant.monthlyBudgetDollars", 1);
    expect(await together([await person(), await person()])).toEqual([
      "crowded",
      "reserved",
    ]);
  });

  it("fill the budget exactly, however many there are", async () => {
    // $3 holds five questions of $0.60, on a day that may use it all.
    await world.deps.settings.set("assistant.dailyShares", 31);
    await world.deps.settings.set("assistant.monthlyBudgetDollars", 3);
    // More than the pool holds: a question that needed a second connection
    // while it held the lock would wait here for ever.
    const crowd = await Promise.all(Array.from({ length: 9 }, person));
    expect((await Promise.all(crowd.map(asking))).toSorted()).toEqual([
      ...Array.from({ length: 4 }, () => "crowded"),
      ...Array.from({ length: 5 }, () => "reserved"),
    ]);
  });

  it("are one at a time for each person, whose own limit holds too", async () => {
    await world.deps.settings.set("assistant.monthlyBudgetDollars", 50);
    const actor = await person();
    expect(await together([actor, actor, actor])).toEqual([
      "busy",
      "busy",
      "reserved",
    ]);
    expect(await usageOf(world, actor)).toHaveLength(1);
  });

  it("count a crashed question once, in full, and let one new one in", async () => {
    await world.deps.settings.set("assistant.monthlyBudgetDollars", 50);
    const actor = await person();
    expect(await asking(actor)).toBe("reserved");
    // Its server dies: nothing settles it.
    world.clock.advance({ minutes: 15 });

    expect(await together([actor, actor])).toEqual(["busy", "reserved"]);
    expect(await usageOf(world, actor)).toMatchObject([
      { status: "settled", outcome: "failed", costMicroUsd: 600_000 },
      { status: "running" },
    ]);
  });

  it("answer side by side and settle to what each one cost", async () => {
    await world.deps.settings.set("assistant.monthlyBudgetDollars", 50);
    const people = await Promise.all(Array.from({ length: 5 }, person));
    const answers = await Promise.all(
      people.map((actor) => ask(world, actor, "Hello"))
    );
    expect(answers.map(({ outcome }) => outcome)).toEqual(
      people.map(() => "answered")
    );
    const rows = await world.db.select().from(assistantUsage);
    expect(rows).toHaveLength(5);
    expect(rows.every(({ status }) => status === "settled")).toBe(true);
  });

  it("leave no conversation behind when the helper is turned off meanwhile", async () => {
    await world.deps.settings.set("assistant.monthlyBudgetDollars", 50);
    const actor = await person();
    let pending!: Promise<string>;
    await world.sql.begin(async (tx) => {
      await tx`update setting set value = '"off"' where key = 'assistant.access'`;
      pending = asking(actor);
      await world.waitForLockWaiters(1);
      await tx`delete from assistant_chat`;
    });
    expect(await pending).toBe("closed");
    expect(await world.db.select().from(assistantChat)).toEqual([]);
    expect(world.assistantModel.runs).toHaveLength(0);
  });
});
