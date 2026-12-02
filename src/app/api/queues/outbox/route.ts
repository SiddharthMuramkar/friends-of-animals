import { consumeOutboxWake } from "@/server/outbox/relay";
import { isOutboxSignal, productionWakeup } from "@/server/outbox/vercel-wake";
import {
  invalidQueueSignal,
  privateQueueCallback,
  productionWorkerDeps,
} from "@/server/outbox/vercel-worker";
import { serverErrorReporter } from "@/server/observability/server-reporter";

// Keep the function's hard deadline below the relay's five-minute lease.
export const maxDuration = 180;
export const POST = privateQueueCallback("outbox", async (message) => {
  if (!isOutboxSignal(message)) return invalidQueueSignal("outbox");
  const deps = productionWorkerDeps();
  await consumeOutboxWake(deps, productionWakeup(deps.clock), {
    errors: serverErrorReporter,
  });
});
