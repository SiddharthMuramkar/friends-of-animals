// The helper (Myna): what each answer cost, the short-lived conversation it
// belongs to, and daily counts of what people ask about.
//
// No question or answer is readable here. A conversation is one encrypted
// value, kept for minutes so an answer survives a page change or a lost
// signal, and removed on sign-out or by the next question after it expires
// (src/server/modules/assistant). The usage rows hold numbers only, and the
// topic counts name nobody.
//
// While `assistant.access` is off, nothing reads or writes these tables:
// a deployment goes live before its migration runs.
//
// Loads under plain Node (drizzle-kit, the seed script): relative imports
// only, no "server-only".

import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { encryptedText } from "../types/encrypted-text";
import { user } from "./identity";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

/**
 * One row per question. It is written at the full reservation before the
 * model is called and settled to the real cost afterwards, so parallel
 * questions can't pass the budget together. Amounts are millionths of a US
 * dollar, the gateway's currency.
 */
export const assistantUsage = pgTable(
  "assistant_usage",
  {
    id: uuid().primaryKey(),
    /**
     * Who asked. Cleared, not cascaded, when the account goes: the month's
     * spend must not shrink because someone left.
     */
    userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
    status: text({ enum: ["running", "settled"] }).notNull(),
    /** How it ended; null while running. */
    outcome: text({
      enum: ["answered", "partial", "empty", "stopped", "failed"],
    }),
    reservedMicroUsd: integer("reserved_micro_usd").notNull(),
    /** Spent so far, updated after every step, so a crash still counts. */
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    reasoningTokens: integer("reasoning_tokens").notNull().default(0),
    steps: integer().notNull().default(0),
    webSearches: integer("web_searches").notNull().default(0),
    startedAt: timestamptz("started_at").notNull(),
    /** When an unsettled reservation stops blocking the next question. */
    reservedUntil: timestamptz("reserved_until").notNull(),
    settledAt: timestamptz("settled_at"),
  },
  (table) => [
    index("assistant_usage_started_at_idx").on(table.startedAt),
    index("assistant_usage_user_started_at_idx").on(
      table.userId,
      table.startedAt
    ),
    // One question at a time for each person.
    uniqueIndex("assistant_usage_one_running_idx")
      .on(table.userId)
      .where(sql`${table.status} = 'running'`),
    check(
      "assistant_usage_settled_complete",
      sql`(${table.status} = 'settled') = (${table.settledAt} IS NOT NULL) AND (${table.status} = 'settled') = (${table.outcome} IS NOT NULL)`
    ),
    check(
      "assistant_usage_amounts_not_negative",
      sql`${table.reservedMicroUsd} >= 0 AND ${table.costMicroUsd} >= 0 AND ${table.inputTokens} >= 0 AND ${table.cachedInputTokens} >= 0 AND ${table.outputTokens} >= 0 AND ${table.reasoningTokens} >= 0 AND ${table.steps} >= 0 AND ${table.webSearches} >= 0`
    ),
    check(
      "assistant_usage_reserved_after_start",
      sql`${table.reservedUntil} > ${table.startedAt}`
    ),
  ]
);

/**
 * One person's current conversation. The browser sends only its new
 * message: what was said before is read from here, so it can't be forged.
 */
export const assistantChat = pgTable(
  "assistant_chat",
  {
    id: uuid().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The turns as JSON, encrypted for purpose "assistant_chat.turns". */
    turnsCiphertext: encryptedText("turns_ciphertext").notNull(),
    status: text({ enum: ["idle", "answering"] }).notNull(),
    /** What the helper is doing now, such as "searching_web"; never content. */
    activity: text(),
    /** The question being answered, or the last one. */
    usageId: uuid("usage_id").references(() => assistantUsage.id, {
      onDelete: "set null",
    }),
    createdAt: timestamptz("created_at").notNull(),
    updatedAt: timestamptz("updated_at").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
  },
  (table) => [
    uniqueIndex("assistant_chat_user_idx").on(table.userId),
    index("assistant_chat_expires_at_idx").on(table.expiresAt),
    check(
      "assistant_chat_expires_after_update",
      sql`${table.expiresAt} > ${table.updatedAt}`
    ),
  ]
);

/**
 * How often each topic came up in a day and how it went: how FOA learns
 * what to explain better without keeping or reading anyone's words.
 */
export const assistantTopicDay = pgTable(
  "assistant_topic_day",
  {
    day: date({ mode: "string" }).notNull(),
    /** From the assistant module's fixed list, never the person's words. */
    topic: text().notNull(),
    result: text({
      enum: ["answered", "partial", "unanswered", "helpful", "unhelpful"],
    }).notNull(),
    count: integer().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.day, table.topic, table.result] }),
    check("assistant_topic_day_count_positive", sql`${table.count} > 0`),
  ]
);
