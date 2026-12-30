// The money: one row a question, reserved before the model is called and
// settled to what it really cost.
//
// Every reservation takes one lock for the whole site, so two questions at
// the same moment are counted one after the other and can't pass a limit
// together. A question whose server died keeps its whole reservation: what
// it spent is unknown, so it counts as the most it could be.
//
// Loads under plain Node: relative imports only.

import { and, eq, gte, lte, sql } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import { assistantUsage } from "../../db/schema";
import { uuidv7 } from "../../ids";
import type { HelperError, HelperOutcome } from "../../../lib/helper/protocol";
import type { StepUsage } from "../../ports/assistant-model";
import { WEB_SEARCH_MICRO_USD } from "../../ports/assistant-web-search";
import { readSetting } from "../settings/read";
import {
  dayLimitMicroUsd,
  indianMonthAt,
  MICRO_USD,
  RESERVED_FOR_MS,
  RESERVED_MICRO_USD,
  worstStepMicroUsd,
} from "./domain/money";

/** Far above what anyone needs, and far below what a script would do. */
export const QUESTIONS_PER_HOUR = 20;

export type Spent = {
  steps: readonly StepUsage[];
  webSearches: number;
  /** A call was cut off: count it as the most it could have cost. */
  unfinished?: boolean;
};

export function spentMicroUsd({ steps, webSearches, unfinished }: Spent) {
  return (
    steps.reduce((sum, step) => sum + step.costMicroUsd, 0) +
    webSearches * WEB_SEARCH_MICRO_USD +
    (unfinished ? worstStepMicroUsd(steps.at(-1)) : 0)
  );
}

function columnsOf(spent: Spent) {
  const total = (key: Exclude<keyof StepUsage, "costMicroUsd">) =>
    spent.steps.reduce((sum, step) => sum + step[key], 0);
  return {
    costMicroUsd: spentMicroUsd(spent),
    inputTokens: total("inputTokens"),
    cachedInputTokens: total("cachedInputTokens"),
    outputTokens: total("outputTokens"),
    reasoningTokens: total("reasoningTokens"),
    steps: spent.steps.length,
    webSearches: spent.webSearches,
  };
}

const settled = eq(assistantUsage.status, "settled");
const running = eq(assistantUsage.status, "running");

/** What a row counts for: its cost once settled, else its reservation. */
export const counted = sql<number>`case when ${settled} then ${assistantUsage.costMicroUsd} else ${assistantUsage.reservedMicroUsd} end`;

export type Reservation =
  | { ok: true; usageId: string }
  | {
      ok: false;
      error: Extract<
        HelperError,
        | "busy"
        | "too_many"
        | "crowded"
        | "person_limit"
        | "day_limit"
        | "month_limit"
      >;
    };

/**
 * Sets the money for one question aside, or says which limit stands in the
 * way. Call it inside a transaction: the lock holds until that ends.
 */
export async function reserve(
  tx: AppDb,
  { userId, now }: { userId: string; now: Date }
): Promise<Reservation> {
  await tx.execute(sql`select pg_advisory_xact_lock(581, 1)`);
  await tx
    .update(assistantUsage)
    .set({
      status: "settled",
      outcome: "failed",
      costMicroUsd: sql`greatest(${assistantUsage.costMicroUsd}, ${assistantUsage.reservedMicroUsd})`,
      settledAt: now,
    })
    .where(and(running, lte(assistantUsage.reservedUntil, now)));

  const refused = (error: Extract<Reservation, { ok: false }>["error"]) =>
    ({ ok: false, error }) as const;
  const mine = eq(assistantUsage.userId, userId);
  const [open] = await tx
    .select({ id: assistantUsage.id })
    .from(assistantUsage)
    .where(and(mine, running));
  if (open) return refused("busy");

  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  if (
    (await tx.$count(
      assistantUsage,
      and(mine, gte(assistantUsage.startedAt, hourAgo))
    )) >= QUESTIONS_PER_HOUR
  ) {
    return refused("too_many");
  }

  const { start, dayStart, daysLeft } = indianMonthAt(now);
  const budget =
    (await readSetting(tx, "assistant.monthlyBudgetDollars")) * MICRO_USD;
  const personBudget =
    (await readSetting(tx, "assistant.personMonthlyDollars")) * MICRO_USD;
  const shares = await readSetting(tx, "assistant.dailyShares");
  const sum = (amount: unknown, condition: unknown) =>
    sql<number>`coalesce(sum(${amount}) filter (where ${condition}), 0)`.mapWith(
      Number
    );
  const [month] = await tx
    .select({
      everyone: sum(counted, sql`true`),
      person: sum(counted, mine),
      beforeToday: sum(
        assistantUsage.costMicroUsd,
        sql`${settled} and ${assistantUsage.startedAt} < ${dayStart.toISOString()}::timestamptz`
      ),
      today: sum(
        assistantUsage.costMicroUsd,
        sql`${settled} and ${assistantUsage.startedAt} >= ${dayStart.toISOString()}::timestamptz`
      ),
      running: sum(assistantUsage.reservedMicroUsd, running),
    })
    .from(assistantUsage)
    .where(gte(assistantUsage.startedAt, start));
  if (!month) throw new Error("A sum always answers one row");

  if (month.person + RESERVED_MICRO_USD > personBudget) {
    return refused("person_limit");
  }
  if (month.everyone + RESERVED_MICRO_USD > budget) {
    // Most of what is set aside comes back when those answers are done.
    return refused(
      month.everyone - month.running + RESERVED_MICRO_USD > budget
        ? "month_limit"
        : "crowded"
    );
  }
  const dayLimit = dayLimitMicroUsd({
    budgetMicroUsd: budget,
    spentBeforeTodayMicroUsd: month.beforeToday,
    daysLeft,
    shares,
  });
  if (month.today >= dayLimit) return refused("day_limit");
  // Everyone at once can't pass the day's limit either. One question may
  // always run below it, however small the budget is.
  if (
    month.running > 0 &&
    month.today + month.running + RESERVED_MICRO_USD > dayLimit
  ) {
    return refused("crowded");
  }

  const usageId = uuidv7(now);
  await tx.insert(assistantUsage).values({
    id: usageId,
    userId,
    status: "running",
    reservedMicroUsd: RESERVED_MICRO_USD,
    startedAt: now,
    reservedUntil: new Date(now.getTime() + RESERVED_FOR_MS),
  });
  return { ok: true, usageId };
}

/** Records what is spent so far; false once the reservation is over. */
export async function recordSpent(
  db: AppDb,
  usageId: string,
  spent: Spent
): Promise<boolean> {
  const rows = await db
    .update(assistantUsage)
    .set(columnsOf(spent))
    .where(and(eq(assistantUsage.id, usageId), running))
    .returning({ id: assistantUsage.id });
  return rows.length > 0;
}

/** Ends the reservation at what the question really cost. */
export async function settle(
  db: AppDb,
  usageId: string,
  { outcome, spent, now }: { outcome: HelperOutcome; spent: Spent; now: Date }
): Promise<void> {
  await db
    .update(assistantUsage)
    .set({
      ...columnsOf(spent),
      status: "settled",
      outcome,
      settledAt: now,
    })
    .where(and(eq(assistantUsage.id, usageId), running));
}
