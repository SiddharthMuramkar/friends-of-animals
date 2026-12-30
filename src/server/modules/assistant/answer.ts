// One question, from asking to the stored answer.
//
//   askHelper(ctx, question) → a refusal, or `run`, which does the work
//
// Everything that can refuse happens before `run`, so nothing is spent on a
// question that won't be answered. `run` finishes by itself: whoever asked
// may have gone, and the answer waits in their conversation.

import { z } from "zod";

import {
  MESSAGE_MAX_LENGTH,
  type HelperActivity,
  type HelperAnswer,
  type HelperError,
  type HelperEvent,
  type HelperOutcome,
  type HelperTurn,
} from "../../../lib/helper/protocol";
import { ANIMAL_SHORT_CODE } from "../../../content/awareness/helplines";
import { EMERGENCY_CARDS } from "../../../content/help/emergency";
import { HELP_GUIDE } from "../../../content/help/guide";
import { isPlaceholder } from "../../../lib/site";
import { grantsOf } from "../../access/grants";
import { errorSummaryForLogs } from "../../errors";
import type { AssistantModelEvent } from "../../ports/assistant-model";
import type { UseCaseContext } from "../../use-cases";
import { getOrgFacts } from "../cms/facts";
import { nextStepsUseCases } from "../next-steps";
import {
  boundTurns,
  forgetExpiredChats,
  isWanted,
  readChat,
  showActivity,
  startAnswering,
  storeAnswer,
} from "./chat";
import { languageOf } from "./domain/language";
import { nextStep, RESERVED_MICRO_USD } from "./domain/money";
import type { Topic } from "./domain/topics";
import { renderGuide } from "./guide";
import { helpPages } from "./instant";
import { signedInUserId } from "./own-state";
import { routeTemplateOf } from "./place";
import { describeSituation, instructionsFor, type Situation } from "./prompt";
import { isStillOn } from "./readiness";
import { noFindings, readReply, type Findings } from "./reply";
import { siteCapabilities } from "./site-capabilities";
import { countTopic } from "./topic-counts";
import { newDesk } from "./tools/toolbox";
import { TOOL_ACTIVITY, toolsFor, type ToolName } from "./tools";
import {
  recordSpent,
  reserve,
  settle,
  spentMicroUsd,
  type Spent,
} from "./usage";
import { helperWords } from "./words";

const question = z.strictObject({
  message: z.string().trim().min(1),
  path: z.string().startsWith("/").max(2000),
});

/** The purpose of the hash that stands for a person at the gateway. */
const GATEWAY_USER = "assistant.gateway_user";

/** How often a running answer looks whether it is still wanted. */
const STOP_CHECK_MS = 2000;

export type AskResult =
  | { ok: false; error: HelperError }
  | {
      ok: true;
      /** Never rejects. */
      run: (emit: (event: HelperEvent) => void) => Promise<void>;
    };

const ownAnswer = (
  words: "empty" | "failed" | "stopped",
  findings: Findings = noFindings()
): HelperAnswer => ({
  text: helperWords(words),
  lang: "en-IN",
  cards: [
    ...findings.cards.filter(({ kind }) => kind === "emergency"),
    ...(words === "stopped" ? [] : helpPages()),
  ],
});

export const failedAnswer = () => ownAnswer("failed");

async function situationOf(
  ctx: UseCaseContext,
  path: string
): Promise<Situation> {
  const [open, grants, nextSteps, facts] = await Promise.all([
    siteCapabilities(ctx),
    grantsOf(ctx.db, signedInUserId(ctx)),
    nextStepsUseCases(ctx)
      .myNextSteps()
      .catch((error: unknown) => {
        console.error(`Helper: next steps: ${errorSummaryForLogs(error)}`);
        return null;
      }),
    getOrgFacts(ctx),
  ]);
  return {
    now: ctx.clock.now(),
    page: routeTemplateOf(path),
    roles: [...new Set(grants.map(({ role }) => role))],
    open,
    nextSteps,
    canSearchWeb: ctx.assistantWebSearch !== null,
    contact: {
      email: isPlaceholder(facts.email) ? null : facts.email,
      phone: isPlaceholder(facts.phone) ? null : facts.phone,
    },
  };
}

export async function askHelper(
  ctx: UseCaseContext,
  input: unknown
): Promise<AskResult> {
  const parsed = question.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { message, path } = parsed.data;
  if (message.length > MESSAGE_MAX_LENGTH) {
    return { ok: false, error: "too_long" };
  }
  if (!ctx.assistantModel.ready) {
    return {
      ok: true,
      async run(emit) {
        emit({ type: "done", outcome: "empty", answer: ownAnswer("empty") });
      },
    };
  }
  const userId = signedInUserId(ctx);
  const situation = await situationOf(ctx, path);
  const reserved = await ctx.db.transaction(async (tx) => {
    if (!(await isStillOn(tx))) return { ok: false, error: "closed" } as const;
    const reservation = await reserve(tx, { userId, now: ctx.clock.now() });
    if (!reservation.ok) return reservation;
    const within = { ...ctx, db: tx };
    await forgetExpiredChats(tx, ctx.clock.now());
    const chat = await readChat(within, userId, failedAnswer);
    const turns = boundTurns([
      ...(chat?.turns ?? []),
      { role: "person", text: message },
    ]);
    const { usageId } = reservation;
    await startAnswering(within, { userId, usageId, turns });
    return { ok: true, usageId, turns } as const;
  });
  if (!reserved.ok) return reserved;
  return {
    ok: true,
    run: (emit) =>
      answerQuestion(ctx, { ...reserved, userId, situation, emit }),
  };
}

type Question = {
  usageId: string;
  userId: string;
  /** The conversation, ending with this question. */
  turns: readonly HelperTurn[];
  situation: Situation;
  emit: (event: HelperEvent) => void;
};

function messagesOf({ turns, situation }: Question) {
  return turns.map((turn, index) =>
    turn.role === "helper"
      ? ({ role: "assistant", text: turn.answer.text } as const)
      : ({
          role: "user",
          text:
            index === turns.length - 1
              ? `${describeSituation(situation)}\n\n${turn.text}`
              : turn.text,
        } as const)
  );
}

async function answerQuestion(
  ctx: UseCaseContext,
  asked: Question
): Promise<void> {
  const { usageId, situation, emit } = asked;
  const startedAt = ctx.clock.now().getTime();
  const stop = new AbortController();
  const findings = noFindings();
  findings.known.push(
    renderGuide(HELP_GUIDE, situation.open),
    ...Object.values(EMERGENCY_CARDS).flatMap(({ lines }) =>
      lines.map(({ number }) => number)
    ),
    ANIMAL_SHORT_CODE.number,
    situation.contact.email ?? "",
    situation.contact.phone ?? ""
  );
  const desk = newDesk({
    ctx,
    open: situation.open,
    findings,
    signal: stop.signal,
  });
  let spent: Spent = { steps: [], webSearches: 0 };
  let end: Extract<AssistantModelEvent, { type: "end" }> | undefined;
  let shown: HelperActivity | undefined;

  const stopIfUnwanted = async () => {
    if (!(await isWanted(ctx.db, usageId))) stop.abort();
  };
  // A read that fails says nothing about what the person wants.
  const watch = setInterval(() => {
    stopIfUnwanted().catch(() => {});
  }, STOP_CHECK_MS);

  try {
    for await (const event of ctx.assistantModel.answer({
      user: ctx.blindIndex.of(GATEWAY_USER, asked.userId),
      instructions: instructionsFor(situation.open),
      messages: messagesOf(asked),
      tools: toolsFor(desk),
      signal: stop.signal,
      async beforeStep(steps) {
        spent = { steps, webSearches: desk.webSearches };
        if (!(await recordSpent(ctx.db, usageId, spent))) {
          throw new Error("The question's reservation is over");
        }
        await stopIfUnwanted();
        stop.signal.throwIfAborted();
        return nextStep({
          finished: steps,
          spentMicroUsd: spentMicroUsd(spent),
          elapsedMs: ctx.clock.now().getTime() - startedAt,
        });
      },
    })) {
      if (event.type === "end") {
        end = event;
        continue;
      }
      const activity =
        event.type === "tool"
          ? TOOL_ACTIVITY[event.name as ToolName]
          : event.type;
      if (activity === shown) continue;
      shown = activity;
      emit({ type: "activity", activity });
      await showActivity(ctx.db, usageId, activity).catch(() => {});
    }
  } catch (error) {
    end ??= {
      type: "end",
      text: "",
      truncated: false,
      steps: spent.steps,
      unfinished: true,
      error,
    };
  } finally {
    clearInterval(watch);
  }

  const stopped = stop.signal.aborted;
  if (end?.error !== undefined && !stopped) {
    ctx.errors.report(end.error, { where: "askHelper" });
    console.error(
      `Helper: the model failed: ${errorSummaryForLogs(end.error)}`
    );
  }
  spent = {
    steps: end?.steps ?? spent.steps,
    webSearches: desk.webSearches,
    unfinished: end?.unfinished ?? true,
  };
  const result = conclude(end, findings, stopped);
  await finish(ctx, asked, { ...result, spent });
  emit({ type: "done", outcome: result.outcome, answer: result.answer });
}

type Result = {
  outcome: HelperOutcome;
  answer: HelperAnswer;
  topic: Topic;
  unanswered: boolean;
};

function conclude(
  end: Extract<AssistantModelEvent, { type: "end" }> | undefined,
  findings: Findings,
  stopped: boolean
): Result {
  const reply = readReply(end?.text ?? "", findings, {
    link: helperWords("leftOut.link"),
    contact: helperWords("leftOut.contact"),
  });
  const { topic, unanswered, cards } = reply;
  if (!reply.text) {
    const outcome = stopped
      ? "stopped"
      : end?.error === undefined
        ? "empty"
        : "failed";
    return {
      outcome,
      answer: ownAnswer(outcome, findings),
      topic,
      unanswered: true,
    };
  }
  const outcome = stopped
    ? "stopped"
    : end?.truncated || end?.error !== undefined || reply.cut
      ? "partial"
      : "answered";
  return {
    outcome,
    answer: {
      text:
        outcome === "partial"
          ? `${reply.text}\n\n${helperWords("partial")}`
          : reply.text,
      lang: languageOf(reply.text),
      cards,
    },
    topic,
    unanswered,
  };
}

/**
 * Settles the money and stores the answer, together. If that fails, the
 * person still gets the answer they are waiting for, and the reservation
 * counts in full until it runs out.
 */
async function finish(
  ctx: UseCaseContext,
  { usageId, turns }: Question,
  { outcome, answer, topic, unanswered, spent }: Result & { spent: Spent }
): Promise<void> {
  const now = ctx.clock.now();
  try {
    await ctx.db.transaction(async (tx) => {
      await settle(tx, usageId, { outcome, spent, now });
      await storeAnswer(
        { ...ctx, db: tx },
        { usageId, turns, outcome, answer, topic }
      );
      if (outcome !== "stopped") {
        await countTopic(
          tx,
          topic,
          unanswered
            ? "unanswered"
            : outcome === "partial"
              ? "partial"
              : "answered",
          now
        );
      }
    });
  } catch (error) {
    ctx.errors.report(error, { where: "askHelper.finish" });
    console.error(
      `Helper: could not store an answer worth at most ${RESERVED_MICRO_USD} millionths of a dollar: ${errorSummaryForLogs(error)}`
    );
  }
}
