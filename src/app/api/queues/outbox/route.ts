import { consumeOutboxWake } from "@/server/outbox/relay";
import { isOutboxSignal, productionWakeup } from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionWorkerDeps,
} from "@/server/outbox/vercel-worker";

// Keep the function's hard deadline below the relay's five-minute lease.
export const maxDuration = 180;
export const POST = privateQueueCallback(
  "outbox",
  async (message, monitoring) => {
    if (!isOutboxSignal(message))
      return invalidQueueSignal("outbox", monitoring.errors);
    const deps = productionWorkerDeps(monitoring.errors);
    await consumeOutboxWake(deps, productionWakeup(deps.clock), {
      errors: monitoring.errors,
      ...(monitoring.monitor ? { monitor: monitoring.monitor } : {}),
    });
  }
);
