import { runNightly } from "@/server/outbox/nightly";
import {
  productionWakeup,
  nightlyOccurrence,
} from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionWorkerDeps,
} from "@/server/outbox/vercel-worker";

export const maxDuration = 180;
export const POST = privateQueueCallback("nightly", async (message) => {
  const occurrence = nightlyOccurrence(message);
  if (!occurrence) return invalidQueueSignal("nightly");
  const deps = productionWorkerDeps();
  await runNightly(deps, occurrence, productionWakeup(deps.clock));
});
