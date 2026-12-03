import { hostedImageProcessor } from "@/worker-media/hosted-image";
import { consumeOutboxWake } from "@/server/outbox/relay";
import { productionWakeup, queueSignal } from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionMediaDeps,
} from "@/server/outbox/vercel-worker";

// The media consumer (#349): only Vercel's private triggers for the Scan
// and media topics (vercel.json) can call it, and a signal must name the
// queue of the topic it came on. It drains that one queue in bounded
// passes, claiming only the work whose processing is set up.
//
// The hard deadline stays below every lease it can hold: 5 minutes for
// media work (DEFAULT_RETRY_POLICY), 10 for a Scan (HANDLER_LEASE_MS).
// New claims stop after a minute, leaving the rest for one run each.
export const maxDuration = 240;
export const POST = privateQueueCallback(
  "media",
  async (message, monitoring, { topicName }) => {
    const queue = queueSignal(topicName, message);
    if (!queue) return invalidQueueSignal("media", monitoring.errors);
    const { deps, capabilities } = productionMediaDeps(
      monitoring.errors,
      hostedImageProcessor()
    );
    await consumeOutboxWake(deps, productionWakeup(deps.clock), {
      ...monitoring,
      queue,
      capabilities,
      maxPasses: 4,
      claimBudgetMs: 60_000,
    });
  }
);
