// How often each topic came up in a day and how it went: how FOA learns
// what to explain better without keeping anyone's words or name.

import { sql } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import { assistantTopicDay } from "../../db/schema";
import { istDateOf } from "../ledger/domain/period";
import type { Topic } from "./domain/topics";

export async function countTopic(
  db: AppDb,
  topic: Topic,
  result: typeof assistantTopicDay.$inferInsert.result,
  now: Date
): Promise<void> {
  await db
    .insert(assistantTopicDay)
    .values({ day: istDateOf(now), topic, result, count: 1 })
    .onConflictDoUpdate({
      target: [
        assistantTopicDay.day,
        assistantTopicDay.topic,
        assistantTopicDay.result,
      ],
      set: { count: sql`${assistantTopicDay.count} + 1` },
    });
}
