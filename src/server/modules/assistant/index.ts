// The helper: a signed-in person's guide to the site.
//
// While `assistant.access` is off nothing here reads or writes a table of
// its own: this release goes live before its migration runs.

import { z } from "zod";

import {
  INSTANT_TOPICS,
  type HelperAnswer,
  type HelperChat,
  type HelperError,
} from "../../../lib/helper/protocol";
import { authorize } from "../../access/can";
import type { UseCaseContext } from "../../use-cases";
import type { AssistantAccess } from "./access";
import { askHelper, failedAnswer, type AskResult } from "./answer";
import { askToStop, forgetChat, readChat, takeRating } from "./chat";
import { instantAnswer } from "./instant";
import { signedInUserId } from "./own-state";
import { isOpenTo, openAccess } from "./readiness";
import { helperReport } from "./report";
import { siteCapabilities } from "./site-capabilities";
import { countTopic } from "./topic-counts";

export type { AskResult } from "./answer";
export type { HelperReport } from "./report";

type Refused = { ok: false; error: HelperError };

const now = (ctx: UseCaseContext) => ({
  appEnv: ctx.appEnv,
  now: ctx.clock.now(),
});

/** Who the helper is open to now. */
async function assistantAccess(ctx: UseCaseContext): Promise<AssistantAccess> {
  await authorize(ctx, "assistant.read-access");
  return openAccess(ctx.db, now(ctx));
}

/** Runs `work` for someone the helper is open to; "closed" for others. */
async function whenOpen<Result>(
  ctx: UseCaseContext,
  work: (userId: string) => Promise<Result>
): Promise<Result | Refused> {
  await authorize(ctx, "assistant.ask");
  const userId = signedInUserId(ctx);
  return (await isOpenTo(ctx.db, userId, now(ctx)))
    ? work(userId)
    : { ok: false, error: "closed" };
}

const DONE = { ok: true } as const;
const INVALID = { ok: false, error: "invalid" } as const;

/** The purpose of the hash that tells one person's chat from the next's. */
const CHAT_OWNER = "assistant.chat_owner";

async function myHelperChat(
  ctx: UseCaseContext,
  userId: string
): Promise<{ ok: true; chat: HelperChat }> {
  const chat = await readChat(ctx, userId, failedAnswer);
  return {
    ok: true,
    chat: {
      owner: ctx.blindIndex.of(CHAT_OWNER, userId),
      turns: chat?.turns ?? [],
      answering: chat?.answering
        ? {
            activity: chat.answering.activity,
            startedAt: chat.answering.startedAt.toISOString(),
          }
        : null,
    },
  };
}

const instantInput = z.strictObject({ topic: z.enum(INSTANT_TOPICS) });

async function answerAtOnce(
  ctx: UseCaseContext,
  input: unknown
): Promise<{ ok: true; answer: HelperAnswer } | Refused> {
  const parsed = instantInput.safeParse(input);
  if (!parsed.success) return INVALID;
  return { ok: true, answer: await instantAnswer(ctx, parsed.data.topic) };
}

const ratingInput = z.strictObject({ helpful: z.boolean() });

async function rate(
  ctx: UseCaseContext,
  userId: string,
  input: unknown
): Promise<{ ok: true } | Refused> {
  const parsed = ratingInput.safeParse(input);
  if (!parsed.success) return INVALID;
  await ctx.db.transaction(async (tx) => {
    const topic = await takeRating({ ...ctx, db: tx }, userId);
    if (topic) {
      const result = parsed.data.helpful ? "helpful" : "unhelpful";
      await countTopic(tx, topic, result, ctx.clock.now());
    }
  });
  return DONE;
}

export const assistantUseCases = (ctx: UseCaseContext) => ({
  assistantAccess: () => assistantAccess(ctx),
  siteCapabilities: () => siteCapabilities(ctx),
  helperReport: () => helperReport(ctx),
  /** Whether the helper would answer this person, before reading a word. */
  canAskHelper: () => whenOpen(ctx, async () => DONE),
  askHelper: (input: unknown): Promise<AskResult> =>
    whenOpen(ctx, () => askHelper(ctx, input)),
  answerAtOnce: (input: unknown) =>
    whenOpen(ctx, () => answerAtOnce(ctx, input)),
  myHelperChat: () => whenOpen(ctx, (userId) => myHelperChat(ctx, userId)),
  forgetHelperChat: () =>
    whenOpen(ctx, async (userId) => {
      await forgetChat(ctx.db, userId);
      return DONE;
    }),
  stopHelperAnswer: () =>
    whenOpen(ctx, async (userId) => {
      await askToStop(ctx.db, userId);
      return DONE;
    }),
  rateHelperAnswer: (input: unknown) =>
    whenOpen(ctx, (userId) => rate(ctx, userId, input)),
});
