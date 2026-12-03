import { consumeOutboxWake } from "@/server/outbox/relay";
import { isOutboxSignal, productionWakeup } from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionHandlerEnabled,
  productionWorkerDeps,
} from "@/server/outbox/vercel-worker";

// One claim per invocation; hard deadline below the five-minute DB lease.
export const maxDuration = 180;
export const POST = privateQueueCallback(
  "media",
  async (message, monitoring) => {
    if (!isOutboxSignal(message, "media"))
      return invalidQueueSignal("media", monitoring.errors);
    const deps = productionWorkerDeps(monitoring.errors, "media");
    await consumeOutboxWake(deps, productionWakeup(deps.clock), {
      ...monitoring,
      queue: "media",
      handlerEnabled: productionHandlerEnabled(),
    });
  }
);
