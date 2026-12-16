import "server-only";

import type { ImageProcessor, StampProcessor } from "../ports/media";
import type { DedicatedQueue } from "./queues";
import { consumeOutboxWake } from "./relay";
import { productionWakeup, queueSignal } from "./vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionMediaDeps,
} from "./vercel-worker";

// Vercel requires a separate trigger route per topic. Both routes keep the
// same media worker permissions, capability gates, and drain limits.
export function mediaQueueCallback(
  queue: DedicatedQueue,
  imageProcessor?: () => ImageProcessor | undefined,
  stampProcessor?: () => StampProcessor | undefined
) {
  return privateQueueCallback(
    "media",
    async (message, monitoring, { topicName, deliveryCount }) => {
      if (queueSignal(topicName, message) !== queue)
        return invalidQueueSignal("media", monitoring.errors);
      const { deps, capabilities } = productionMediaDeps(
        monitoring.errors,
        imageProcessor?.(),
        stampProcessor?.()
      );
      await consumeOutboxWake(deps, productionWakeup(deps.clock), {
        ...monitoring,
        queue,
        capabilities,
        maxPasses: 4,
        claimBudgetMs: 60_000,
        redelivered: deliveryCount > 1,
      });
    }
  );
}
