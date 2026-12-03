// Native Vercel scheduling lives outside use cases and the relay. Queue
// notifications intentionally carry no Outbox IDs or business data.
import { send } from "@vercel/queue";
import { Schedules, SchedulesApiError } from "@vercel/schedules";
import { z } from "zod";

import { buildEnv, type BuildEnv } from "@/env";
import type { Clock } from "../ports/clock";
import type { WakeQueue, Wakeup } from "./wake";

export const OUTBOX_TOPIC = "foa-outbox";
export const NIGHTLY_TOPIC = "foa-nightly";
/** The media consumer's topics (#349): one per dedicated queue. */
export const SCAN_TOPIC = "foa-scan";
export const MEDIA_TOPIC = "foa-media";
const OUTBOX_NAMESPACE = "foa-outbox";

const TOPICS = {
  default: OUTBOX_TOPIC,
  scan: SCAN_TOPIC,
  media: MEDIA_TOPIC,
} as const satisfies Record<WakeQueue, string>;

/** The Queue topic, and one-time schedule namespace, of a queue. */
export function topicOf(queue: WakeQueue): string {
  return TOPICS[queue];
}
/** The static schedule's name in vercel.json. */
export const NIGHTLY_SCHEDULE = "nightly-repair";
const RETENTION_SECONDS = 7 * 24 * 60 * 60;
// Leave at least one day of retention for redelivery after the delay.
const DELAY_LIMIT = 6 * 24 * 60 * 60;

/** The default queue's message is unchanged since #317; a Scan or media
 * message names its queue, never an Outbox ID or business data. */
export type WakeMessage =
  | { kind: "wake"; dueAt: string }
  | { kind: "wake"; queue: "scan" | "media"; dueAt: string };
export type WakeTransport = {
  send: (message: WakeMessage, delaySeconds: number) => Promise<void>;
  schedule: (utcMinute: string, queue?: "scan" | "media") => Promise<void>;
};

function wakeMessage(dueAt: string, queue: WakeQueue): WakeMessage {
  return queue === "default"
    ? { kind: "wake", dueAt }
    : { kind: "wake", queue, dueAt };
}

export function vercelWakeup(clock: Clock, transport: WakeTransport): Wakeup {
  return async (at, queue = "default") => {
    const delay = Math.max(
      0,
      Math.ceil((at.getTime() - clock.now().getTime()) / 1000)
    );
    if (delay <= DELAY_LIMIT) {
      await transport.send(wakeMessage(at.toISOString(), queue), delay);
    } else {
      // Schedules has minute resolution. A wake before the exact due time
      // will recheck the Outbox and publish the remaining short delay.
      const minute = at.toISOString().slice(0, 16);
      await (queue === "default"
        ? transport.schedule(minute)
        : transport.schedule(minute, queue));
    }
  };
}

const transport: WakeTransport = {
  async send(message, delaySeconds) {
    // Do not deduplicate a whole minute of direct sends: an earlier signal
    // may already have been acknowledged *before* a later write commits.
    await send(
      topicOf("queue" in message ? message.queue : "default"),
      message,
      { retentionSeconds: RETENTION_SECONDS, delaySeconds }
    );
  },
  async schedule(utcMinute, queue?: "scan" | "media") {
    // One-time schedules are named per topic: a Scan or media long wait
    // never wakes the default Worker.
    const name = `wake-${utcMinute.replace(/\D/g, "")}`;
    const topic = topicOf(queue ?? "default");
    const namespace = topic;
    try {
      await Schedules.create({
        name,
        namespace,
        expression: { type: "single", at: utcMinute },
        timezone: "UTC",
        jitter: 1,
        target: { topic },
        payload: wakeMessage(`${utcMinute}:00.000Z`, queue ?? "default"),
      });
    } catch (error) {
      // Concurrent commits targeting the same minute intentionally share a
      // schedule. Do not hide a collision with a different/disabled one.
      if (
        !(error instanceof SchedulesApiError) ||
        error.code !== "schedule_already_exists"
      )
        throw error;
      const existing = await Schedules.get({ name, namespace });
      if (
        existing.expression.type !== "single" ||
        existing.expression.at.slice(0, 16) !== utcMinute ||
        existing.timezone !== "UTC" ||
        existing.jitter !== 1 ||
        existing.target.type !== "queue" ||
        existing.target.topic !== topic ||
        existing.state !== "active"
      )
        throw error;
    }
  },
};

export function productionWakeup(clock: Clock): Wakeup {
  return vercelWakeup(clock, transport);
}

/**
 * Build, local development and CI's ci server must not enqueue production
 * work: only a hosted (VERCEL) deployment with APP_ENV=production may, and
 * the env schema lets a Vercel deployment run only as production. A
 * candidate deployed with --prod --skip-domain is safe before promotion:
 * Vercel delivers a Queue message only to the deployment that published it,
 * and Schedules fire only on the environment's current deployment.
 */
export function queuesEnabled(
  variables: Pick<BuildEnv, "APP_ENV" | "VERCEL"> = buildEnv()
): boolean {
  return variables.VERCEL === "1" && variables.APP_ENV === "production";
}

const isoTime = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)));

// Strict: a Scan or media message (which names its queue) is not a default
// queue signal.
const defaultWake = z.strictObject({
  kind: z.literal("wake"),
  dueAt: isoTime,
});

const outboxSignal = z.union([
  defaultWake,
  z.object({
    namespace: z.literal(OUTBOX_NAMESPACE),
    source: z.literal("dynamic"),
    payload: defaultWake,
  }),
]);

const nightlyRun = z.object({
  name: z.literal(NIGHTLY_SCHEDULE),
  source: z.literal("static"),
  scheduledAt: isoTime,
});

export function isOutboxSignal(message: unknown): boolean {
  return outboxSignal.safeParse(message).success;
}

function dedicatedSignal(queue: "scan" | "media") {
  const direct = z.object({
    kind: z.literal("wake"),
    queue: z.literal(queue),
    dueAt: isoTime,
  });
  return z.union([
    direct,
    z.object({
      namespace: z.literal(topicOf(queue)),
      source: z.literal("dynamic"),
      payload: direct,
    }),
  ]);
}

const DEDICATED_SIGNALS = {
  [SCAN_TOPIC]: ["scan", dedicatedSignal("scan")],
  [MEDIA_TOPIC]: ["media", dedicatedSignal("media")],
} as const;

/** The queue a media consumer signal is for: its topic must be the Scan or
 * media topic, and the message must name that same queue. */
export function queueSignal(
  topic: string,
  message: unknown
): "scan" | "media" | undefined {
  if (!Object.hasOwn(DEDICATED_SIGNALS, topic)) return undefined;
  const [queue, schema] =
    DEDICATED_SIGNALS[topic as keyof typeof DEDICATED_SIGNALS];
  return schema.safeParse(message).success ? queue : undefined;
}

/** The static schedule's nominal occurrence, stable across retries/jitter. */
export function nightlyOccurrence(message: unknown): string | undefined {
  const run = nightlyRun.safeParse(message);
  return run.success ? new Date(run.data.scheduledAt).toISOString() : undefined;
}
