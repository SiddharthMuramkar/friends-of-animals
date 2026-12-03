// Which relay runs which handlers. On-demand queues isolate slow Scans
// and media work from ordinary jobs. Local/CI drains may combine queues.
import type { HandlerName } from "./events";

export const DEDICATED_QUEUES = {
  scan: ["files.scan_file"],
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
export const HOSTED_QUEUES = ["default", "scan", "media"] as const;
export type HostedQueue = (typeof HOSTED_QUEUES)[number];

/** "local" combines Default and Scan for the manual local drain; "all"
 * drains every handler in the Seam 1 harness. */
export type QueueName = HostedQueue | "local" | "all";

const MINUTE = 60 * 1000;
export const HANDLER_LEASE_MS: Readonly<Partial<Record<HandlerName, number>>> =
  {
    // The local ffmpeg deadline exceeds the standard five-minute lease.
    "files.process_video": 20 * MINUTE,
  };

export function queueForHandler(handler: string): HostedQueue {
  for (const queue of ["scan", "media"] as const) {
    if ((DEDICATED_QUEUES[queue] as readonly string[]).includes(handler))
      return queue;
  }
  return "default";
}

export function handlersInQueue(
  queue: QueueName,
  known: readonly string[]
): string[] {
  return known.filter((handler) => {
    const actual = queueForHandler(handler);
    return (
      queue === "all" ||
      queue === actual ||
      (queue === "local" && actual !== "media")
    );
  });
}

/** Which handlers this deployment has providers for. Disabled deliveries
 * remain durable, without spending attempts or continually rescheduling. */
export type HandlerEnabled = (handler: string) => boolean;
