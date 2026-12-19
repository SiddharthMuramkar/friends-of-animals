// Which relay runs which handlers. Three queues, each with its own
// Queue topic and consumer:
//   - default: sign-ups, reminders, email and the rest (the Worker's
//     /api/queues/outbox);
//   - scan: the malware Scan, alone, so scanning never shares a queue with
//     sign-ups and email;
//   - media: Derivatives, certificate renders, the Institution certificate
//     ZIP and stamps.
// Scan and media are drained by the media worker's private routes,
// which claims only the handlers whose processing is set up
// (runnableHandlers). Local drains: /api/preview/drain takes default and
// scan; the local media worker takes scan and media. The unit-test harness
// drains every queue.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import type { HandlerName } from "./events";

export const DEDICATED_QUEUES = {
  scan: ["files.scan_file"],
  media: [
    "files.process_image",
    "files.process_video",
    "files.process_pdf",
    "certificate.render",
    "certificates.build_archive",
    "certificates.sweep_output",
    "stamping.render",
  ],
} as const satisfies Record<string, readonly HandlerName[]>;

export type DedicatedQueue = keyof typeof DEDICATED_QUEUES;

/** A queue with its own topic: the queues a Wake-up can name. */
export type WakeQueue = "default" | DedicatedQueue;
export const WAKE_QUEUES: readonly WakeQueue[] = ["default", "scan", "media"];

const MINUTE = 60 * 1000;

/**
 * Handlers one run of which can outlast the default lease (5 minutes,
 * ./retry-policy.ts), and the lease a claim of theirs gets instead, so no
 * relay takes a delivery over while it is still running.
 */
export const HANDLER_LEASE_MS: Readonly<Partial<Record<HandlerName, number>>> =
  {
    // ffmpeg's deadline for a 3-minute clip is 13 minutes
    // (planVideoTranscode), plus a minute each for the probe and poster.
    "files.process_video": 20 * MINUTE,
    // Placeholder measures a Sandbox Scan (cold start, signature
    // load, the scan itself). It must stay above the media consumer's
    // maxDuration (src/app/api/queues/scan/route.ts).
    "files.scan_file": 10 * MINUTE,
  };

/** A queue a relay drains, several at once, or "all" (the unit-test harness).*/
export type QueueName = WakeQueue | "all";

const DEDICATED: ReadonlySet<string> = new Set(
  Object.values(DEDICATED_QUEUES).flat()
);

/** The queue whose consumer runs `handler`. */
export function queueOf(handler: string): WakeQueue {
  for (const queue of ["scan", "media"] as const) {
    if ((DEDICATED_QUEUES[queue] as readonly string[]).includes(handler))
      return queue;
  }
  return "default";
}

/** The handlers among `known` that a relay draining `queue` claims. */
export function handlersInQueue(
  queue: QueueName | readonly QueueName[],
  known: readonly string[]
): string[] {
  const queues: readonly QueueName[] =
    typeof queue === "string" ? [queue] : queue;
  if (queues.includes("all")) return [...known];
  return known.filter((name) =>
    queues.includes(DEDICATED.has(name) ? queueOf(name) : "default")
  );
}

/**
 * What the media consumer's processing needs. A handler runs only when all
 * of its needs are set up; otherwise its Deliveries stay pending, unclaimed
 * and unsignalled (fail closed, no loop), until a later deployment has them.
 */
export type MediaCapability =
  | "storage"
  | "scan"
  | "images"
  | "certificates"
  // Off by default in production; gated by FILE_PROCESSING (and
  // SANDBOX_MEDIA_SNAPSHOT_ID for video and essay_pdf).
  | "video"
  | "essay_pdf"
  | "stamping";

const NEEDS: Record<
  (typeof DEDICATED_QUEUES)[DedicatedQueue][number],
  readonly MediaCapability[]
> = {
  "files.scan_file": ["storage", "scan"],
  "files.process_image": ["storage", "images"],
  "files.process_video": ["storage", "video"],
  "files.process_pdf": ["storage", "essay_pdf"],
  "certificate.render": ["storage", "certificates"],
  // Plain JavaScript in the consumer itself, no Sandbox.
  "certificates.build_archive": ["storage"],
  "certificates.sweep_output": ["storage"],
  "stamping.render": ["storage", "stamping"],
};

/** The handlers of a dedicated queue that `capabilities` can run. */
export function runnableHandlers(
  queue: DedicatedQueue,
  capabilities: ReadonlySet<MediaCapability>
): HandlerName[] {
  return DEDICATED_QUEUES[queue].filter((handler) =>
    NEEDS[handler].every((need) => capabilities.has(need))
  );
}
