// What the helper costs and what it is asked about, for the super admin who
// sets its limits. Counts and sums only: it names nobody.

import { gte, sql } from "drizzle-orm";

import { assistantTopicDay, assistantUsage } from "../../db/schema";
import { authorize } from "../../access/can";
import type { UseCaseContext } from "../../use-cases";
import { istDateOf } from "../ledger/domain/period";
import { readSetting } from "../settings/read";
import { ASSISTANT_ACCESS_KEY } from "./access";
import { indianMonthAt } from "./domain/money";
import { topicOf, type Topic } from "./domain/topics";
import { counted } from "./usage";

/** How far back the topics are counted. */
export const TOPIC_DAYS = 30;

export type HelperReport = {
  /** In millionths of a US dollar, answers still being written included. */
  monthMicroUsd: number;
  todayMicroUsd: number;
  /** Finished this month; null while there is none. */
  answers: {
    count: number;
    averageMicroUsd: number;
    mostMicroUsd: number;
  } | null;
  /** Of the last TOPIC_DAYS days, the most asked first. */
  topics: {
    topic: Topic;
    answered: number;
    unanswered: number;
    helpful: number;
    unhelpful: number;
  }[];
};

/** Null while the helper is off: its tables may not be there yet. */
export async function helperReport(
  ctx: UseCaseContext
): Promise<HelperReport | null> {
  await authorize(ctx, "setting.view");
  if ((await readSetting(ctx.db, ASSISTANT_ACCESS_KEY)) === "off") return null;
  const now = ctx.clock.now();
  const { start, dayStart } = indianMonthAt(now);
  const from = new Date(now.getTime() - (TOPIC_DAYS - 1) * 24 * 60 * 60 * 1000);
  const answered = sql`${assistantUsage.status} = 'settled' and ${assistantUsage.outcome} in ('answered', 'partial')`;
  const cost = assistantUsage.costMicroUsd;
  const number = (value: ReturnType<typeof sql>) =>
    sql<number>`coalesce(${value}, 0)`.mapWith(Number);
  const [[money], rows] = await Promise.all([
    ctx.db
      .select({
        month: number(sql`sum(${counted})`),
        today: number(
          sql`sum(${counted}) filter (where ${assistantUsage.startedAt} >= ${dayStart.toISOString()}::timestamptz)`
        ),
        count: number(sql`count(*) filter (where ${answered})`),
        average: number(sql`avg(${cost}) filter (where ${answered})`),
        most: number(sql`max(${cost}) filter (where ${answered})`),
      })
      .from(assistantUsage)
      .where(gte(assistantUsage.startedAt, start)),
    ctx.db
      .select({
        topic: assistantTopicDay.topic,
        result: assistantTopicDay.result,
        count: number(sql`sum(${assistantTopicDay.count})`),
      })
      .from(assistantTopicDay)
      .where(gte(assistantTopicDay.day, istDateOf(from)))
      .groupBy(assistantTopicDay.topic, assistantTopicDay.result),
  ]);
  if (!money) throw new Error("A sum always answers one row");

  const topics = new Map<Topic, HelperReport["topics"][number]>();
  for (const { topic: name, result, count } of rows) {
    const topic = topicOf(name);
    const row = topics.get(topic) ?? {
      topic,
      answered: 0,
      unanswered: 0,
      helpful: 0,
      unhelpful: 0,
    };
    row[result === "partial" ? "unanswered" : result] += count;
    topics.set(topic, row);
  }
  const asked = (row: HelperReport["topics"][number]) =>
    row.answered + row.unanswered;
  return {
    monthMicroUsd: money.month,
    todayMicroUsd: money.today,
    answers:
      money.count > 0
        ? {
            count: money.count,
            averageMicroUsd: money.average,
            mostMicroUsd: money.most,
          }
        : null,
    topics: [...topics.values()].toSorted((a, b) => asked(b) - asked(a)),
  };
}
