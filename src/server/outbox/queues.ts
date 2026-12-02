// Which relay runs which handlers. The default local drain handles scans
// and ordinary work; the local media queue handles derivatives, certificate
// rendering/archives and stamps. The production on-demand Worker additionally
// excludes scans until the managed media path is activated (#318).
// The Seam 1 harness drains every queue.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import type { HandlerName } from "./events";

export const DEDICATED_QUEUES = {
  media: [
    "files.process_image",
    "files.process_video",
    "files.process_pdf",
    "certificate.render",
    "certificates.build_archive",
    "stamping.render",
  ],
} as const satisfies Record<string, readonly HandlerName[]>;

export type DedicatedQueue = keyof typeof DEDICATED_QUEUES;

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
  };

/** A queue a relay drains; "all" is every handler (the Seam 1 harness). */
export type QueueName = "default" | "on-demand" | DedicatedQueue | "all";

const DEDICATED: ReadonlySet<string> = new Set(
  Object.values(DEDICATED_QUEUES).flat()
);

/** The handlers among `known` that a relay draining `queue` claims. */
export function handlersInQueue(
  queue: QueueName,
  known: readonly string[]
): string[] {
  if (queue === "all") return [...known];
  if (queue === "default" || queue === "on-demand")
    return known.filter(
      (name) =>
        !DEDICATED.has(name) &&
        (queue !== "on-demand" || name !== "files.scan_file")
    );
  const listed: readonly string[] = DEDICATED_QUEUES[queue];
  return known.filter((name) => listed.includes(name));
}
