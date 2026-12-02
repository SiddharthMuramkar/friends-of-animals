// Native Vercel scheduling lives outside use cases and the relay. Queue
// notifications intentionally carry no Outbox IDs or business data.
import { send } from "@vercel/queue";
import { Schedules, SchedulesApiError } from "@vercel/schedules";
import { z } from "zod";

import { buildEnv, type BuildEnv } from "@/env";
import type { Clock } from "../ports/clock";
import type { Wakeup } from "./wake";

export const OUTBOX_TOPIC = "foa-outbox";
export const NIGHTLY_TOPIC = "foa-nightly";
const OUTBOX_NAMESPACE = "foa-outbox";
/** The static schedule's name in vercel.json. */
export const NIGHTLY_SCHEDULE = "nightly-repair";
const RETENTION_SECONDS = 7 * 24 * 60 * 60;
// Leave at least one day of retention for redelivery after the delay.
const DELAY_LIMIT = 6 * 24 * 60 * 60;

export type WakeMessage = { kind: "wake"; dueAt: string };
export type WakeTransport = {
  send: (message: WakeMessage, delaySeconds: number) => Promise<void>;
  schedule: (utcMinute: string) => Promise<void>;
};

export function vercelWakeup(clock: Clock, transport: WakeTransport): Wakeup {
  return async (at) => {
    const delay = Math.max(
      0,
      Math.ceil((at.getTime() - clock.now().getTime()) / 1000)
    );
    if (delay <= DELAY_LIMIT) {
      await transport.send({ kind: "wake", dueAt: at.toISOString() }, delay);
    } else {
      // Schedules has minute resolution. A wake before the exact due time
      // will recheck the Outbox and publish the remaining short delay.
      await transport.schedule(at.toISOString().slice(0, 16));
    }
  };
}

const transport: WakeTransport = {
  async send(message, delaySeconds) {
    // Do not deduplicate a whole minute of direct sends: an earlier signal
    // may already have been acknowledged *before* a later write commits.
    await send(OUTBOX_TOPIC, message, {
      retentionSeconds: RETENTION_SECONDS,
      delaySeconds,
    });
  },
  async schedule(utcMinute) {
    const name = `wake-${utcMinute.replace(/\D/g, "")}`;
    const namespace = OUTBOX_NAMESPACE;
    try {
      await Schedules.create({
        name,
        namespace,
        expression: { type: "single", at: utcMinute },
        timezone: "UTC",
        jitter: 1,
        target: { topic: OUTBOX_TOPIC },
        payload: { kind: "wake", dueAt: `${utcMinute}:00.000Z` },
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
        existing.target.topic !== OUTBOX_TOPIC ||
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

const wakeMessage = z.object({ kind: z.literal("wake"), dueAt: isoTime });

const outboxSignal = z.union([
  wakeMessage,
  z.object({
    namespace: z.literal(OUTBOX_NAMESPACE),
    source: z.literal("dynamic"),
    payload: wakeMessage,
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

/** The static schedule's nominal occurrence, stable across retries/jitter. */
export function nightlyOccurrence(message: unknown): string | undefined {
  const run = nightlyRun.safeParse(message);
  return run.success ? new Date(run.data.scheduledAt).toISOString() : undefined;
}
