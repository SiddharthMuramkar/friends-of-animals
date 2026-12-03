import { runNightly } from "@/server/outbox/nightly";
import {
  productionWakeup,
  nightlyOccurrence,
} from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionWorkerDeps,
  refreshScanSignatures,
} from "@/server/outbox/vercel-worker";

export const maxDuration = 180;
export const POST = privateQueueCallback(
  "nightly",
  async (message, monitoring) => {
    const occurrence = nightlyOccurrence(message);
    if (!occurrence) return invalidQueueSignal("nightly", monitoring.errors);
    const deps = productionWorkerDeps(monitoring.errors);
    // The signatures refresh (#354, at most 150 s) runs alongside and
    // never fails the callback.
    await Promise.all([
      runNightly(deps, occurrence, productionWakeup(deps.clock)),
      refreshScanSignatures(monitoring.errors),
    ]);
  }
);
