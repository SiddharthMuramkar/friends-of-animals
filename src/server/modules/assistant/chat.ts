// One person's current conversation: a single encrypted value, kept for
// minutes so an answer survives a page change or a lost signal. An expired
// one is never read back; the first thing that meets it deletes it.
//
// Loads under plain Node: relative imports only.

import { and, eq, gt, inArray, lte, ne } from "drizzle-orm";

import type {
  HelperActivity,
  HelperAnswer,
  HelperOutcome,
  HelperTurn,
} from "../../../lib/helper/protocol";
import { HELPER_ACTIVITIES } from "../../../lib/helper/protocol";
import type { AppDb } from "../../db/app-db";
import { assistantChat, assistantUsage } from "../../db/schema";
import { errorSummaryForLogs } from "../../errors";
import { uuidv7 } from "../../ids";
import type { UseCaseContext } from "../../use-cases";
import { readSetting } from "../settings/read";
import type { Topic } from "./domain/topics";
import { ASSISTANT_ACCESS_KEY } from "./access";
import { ASSISTANT_TURNS } from "./fields";

export const CHAT_MINUTES = 30;
/** What is kept, and so what the model is reminded of. */
const MAX_TURNS = 12;
const MAX_LETTERS = 12_000;

/** `activity` while Stop waits for the running answer to notice it. */
const STOPPING = "stopping";

type Stored = {
  turns: HelperTurn[];
  /** What the last answer was about, for a thumbs up or down. */
  topic?: Topic;
  /** The last answer has had its thumb. */
  rated?: boolean;
};

export type Chat = Stored & {
  usageId: string | null;
  answering: { activity: HelperActivity; startedAt: Date } | null;
};

type ChatContext = Pick<UseCaseContext, "db" | "clock" | "cipher">;

const lettersOf = (turn: HelperTurn) =>
  turn.role === "person" ? turn.text.length : turn.answer.text.length;

/** The newest turns that fit, starting with something the person said. */
export function boundTurns(turns: readonly HelperTurn[]): HelperTurn[] {
  let letters = 0;
  const kept: HelperTurn[] = [];
  for (const turn of turns.slice(-MAX_TURNS).toReversed()) {
    letters += lettersOf(turn);
    if (kept.length > 0 && letters > MAX_LETTERS) break;
    kept.unshift(turn);
  }
  while (kept[0]?.role === "helper") kept.shift();
  return kept;
}

const expiryFrom = (now: Date) =>
  new Date(now.getTime() + CHAT_MINUTES * 60 * 1000);

const isActivity = (value: string | null): value is HelperActivity =>
  (HELPER_ACTIVITIES as readonly (string | null)[]).includes(value);

/**
 * The person's conversation, or null. An answer whose server died shows as
 * failed once its reservation is over.
 */
export async function readChat(
  ctx: ChatContext,
  userId: string,
  failed: () => HelperAnswer
): Promise<Chat | null> {
  const now = ctx.clock.now();
  const [row] = await ctx.db
    .select({
      turnsCiphertext: assistantChat.turnsCiphertext,
      status: assistantChat.status,
      activity: assistantChat.activity,
      usageId: assistantChat.usageId,
      expiresAt: assistantChat.expiresAt,
      startedAt: assistantUsage.startedAt,
      reservedUntil: assistantUsage.reservedUntil,
      usageStatus: assistantUsage.status,
    })
    .from(assistantChat)
    .leftJoin(assistantUsage, eq(assistantUsage.id, assistantChat.usageId))
    .where(eq(assistantChat.userId, userId));
  if (!row) return null;
  if (row.expiresAt <= now) {
    await forgetExpiredChats(ctx.db, now, userId);
    return null;
  }
  const stored = JSON.parse(
    ctx.cipher.decrypt(ASSISTANT_TURNS, row.turnsCiphertext)
  ) as Stored;
  if (row.status === "idle") {
    return { ...stored, usageId: row.usageId, answering: null };
  }
  if (
    row.startedAt &&
    row.usageStatus === "running" &&
    row.reservedUntil &&
    row.reservedUntil > now
  ) {
    return {
      ...stored,
      usageId: row.usageId,
      answering: {
        activity: isActivity(row.activity) ? row.activity : "thinking",
        startedAt: row.startedAt,
      },
    };
  }
  return {
    turns: [
      ...stored.turns,
      { role: "helper", outcome: "failed", answer: failed() },
    ],
    usageId: row.usageId,
    answering: null,
  };
}

/** Stores the new question and that it is being answered. */
export async function startAnswering(
  ctx: ChatContext,
  {
    userId,
    usageId,
    turns,
  }: { userId: string; usageId: string; turns: readonly HelperTurn[] }
): Promise<void> {
  const now = ctx.clock.now();
  const values = {
    turnsCiphertext: ctx.cipher.encrypt(
      ASSISTANT_TURNS,
      JSON.stringify({ turns } satisfies { turns: readonly HelperTurn[] })
    ),
    status: "answering",
    activity: "thinking",
    usageId,
    updatedAt: now,
    expiresAt: expiryFrom(now),
  } as const;
  await ctx.db
    .insert(assistantChat)
    .values({ id: uuidv7(now), userId, createdAt: now, ...values })
    .onConflictDoUpdate({ target: assistantChat.userId, set: values });
}

const beingAnswered = (usageId: string) =>
  and(
    eq(assistantChat.usageId, usageId),
    eq(assistantChat.status, "answering")
  );

export async function showActivity(
  db: AppDb,
  usageId: string,
  activity: HelperActivity
): Promise<void> {
  await db
    .update(assistantChat)
    .set({ activity })
    .where(and(beingAnswered(usageId), ne(assistantChat.activity, STOPPING)));
}

/**
 * Whether the answer is still wanted. Not after Stop, and not once the
 * conversation is gone: cleared, or the person signed out.
 */
export async function isWanted(db: AppDb, usageId: string): Promise<boolean> {
  const [row] = await db
    .select({ activity: assistantChat.activity })
    .from(assistantChat)
    .where(beingAnswered(usageId));
  return row !== undefined && row.activity !== STOPPING;
}

export async function askToStop(db: AppDb, userId: string): Promise<void> {
  await db
    .update(assistantChat)
    .set({ activity: STOPPING })
    .where(
      and(
        eq(assistantChat.userId, userId),
        eq(assistantChat.status, "answering")
      )
    );
}

/**
 * Stores the finished answer. Only an update: a conversation deleted
 * meanwhile stays deleted.
 */
export async function storeAnswer(
  ctx: ChatContext,
  {
    usageId,
    turns,
    outcome,
    answer,
    topic,
  }: {
    usageId: string;
    turns: readonly HelperTurn[];
    outcome: HelperOutcome;
    answer: HelperAnswer;
    topic: Topic;
  }
): Promise<void> {
  const now = ctx.clock.now();
  const stored: Stored = {
    turns: boundTurns([...turns, { role: "helper", outcome, answer }]),
    topic,
  };
  await ctx.db
    .update(assistantChat)
    .set({
      turnsCiphertext: ctx.cipher.encrypt(
        ASSISTANT_TURNS,
        JSON.stringify(stored)
      ),
      status: "idle",
      activity: null,
      updatedAt: now,
      expiresAt: expiryFrom(now),
    })
    .where(beingAnswered(usageId));
}

/**
 * Takes the last answer's one thumb: what it was about, or null when there
 * is no answer to rate or it was rated before.
 */
export async function takeRating(
  ctx: ChatContext,
  userId: string
): Promise<Topic | null> {
  const [row] = await ctx.db
    .select({
      id: assistantChat.id,
      turnsCiphertext: assistantChat.turnsCiphertext,
    })
    .from(assistantChat)
    .where(
      and(
        eq(assistantChat.userId, userId),
        eq(assistantChat.status, "idle"),
        gt(assistantChat.expiresAt, ctx.clock.now())
      )
    )
    .for("update");
  if (!row) return null;
  const stored = JSON.parse(
    ctx.cipher.decrypt(ASSISTANT_TURNS, row.turnsCiphertext)
  ) as Stored;
  if (stored.rated || !stored.topic) return null;
  await ctx.db
    .update(assistantChat)
    .set({
      turnsCiphertext: ctx.cipher.encrypt(
        ASSISTANT_TURNS,
        JSON.stringify({ ...stored, rated: true } satisfies Stored)
      ),
    })
    .where(eq(assistantChat.id, row.id));
  return stored.topic;
}

export async function forgetChat(db: AppDb, userId: string): Promise<void> {
  await db.delete(assistantChat).where(eq(assistantChat.userId, userId));
}

export async function forgetExpiredChats(
  db: AppDb,
  now: Date,
  userId?: string
): Promise<void> {
  await db
    .delete(assistantChat)
    .where(
      and(
        lte(assistantChat.expiresAt, now),
        userId ? eq(assistantChat.userId, userId) : undefined
      )
    );
}

/**
 * Deletes conversations while something else is being saved: people signing
 * out, or the helper being turned off. In a savepoint, because neither may
 * fail over it: a conversation nobody can read expires by itself.
 */
export async function forgetChatsWithin(
  tx: AppDb,
  userIds: readonly string[] | "everyone"
): Promise<void> {
  try {
    await tx.transaction(async (savepoint) => {
      if ((await readSetting(savepoint, ASSISTANT_ACCESS_KEY)) === "off")
        return;
      await savepoint
        .delete(assistantChat)
        .where(
          userIds === "everyone"
            ? undefined
            : inArray(assistantChat.userId, [...userIds])
        );
    });
  } catch (error) {
    console.error(
      `Helper: could not delete conversations: ${errorSummaryForLogs(error)}`
    );
  }
}

/** The nightly sweep. The table may not exist yet while the helper is off. */
export async function forgetOldChats(db: AppDb, now: Date): Promise<void> {
  if ((await readSetting(db, ASSISTANT_ACCESS_KEY)) === "off") return;
  await forgetExpiredChats(db, now);
}
