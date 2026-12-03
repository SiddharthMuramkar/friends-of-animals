import { runNightly } from "@/server/outbox/nightly";
import {
  productionWakeup,
  nightlyOccurrence,
} from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionWorkerDeps,
  productionHandlerEnabled,
} from "@/server/outbox/vercel-worker";

export const maxDuration = 180;
export const POST = privateQueueCallback(
  "nightly",
  async (message, monitoring) => {
    const occurrence = nightlyOccurrence(message);
    if (!occurrence) return invalidQueueSignal("nightly", monitoring.errors);
    const deps = productionWorkerDeps(monitoring.errors);
    await runNightly(
      deps,
      occurrence,
      productionWakeup(deps.clock),
      productionHandlerEnabled()
    );
  }
);
