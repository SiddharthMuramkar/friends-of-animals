// An ErrorReporter for while the real one is still starting (#324 round 2).
// Loading and starting the Sentry SDK takes about 230 ms of a Vercel
// Function's cold start; the server no longer waits for it before its first
// request (src/instrumentation.ts). Reports made in that window are kept and
// sent once the SDK has started, so none is lost, and a flush waits for the
// start within its own timeout.
//
// Plain Node: no `server-only`, no "@/env".

import type { ErrorContext, ErrorReporter } from "./errors";

/** Reports kept while starting; a burst beyond this is dropped. */
const MAX_QUEUED = 100;

export function deferredErrorReporter(
  started: Promise<ErrorReporter>,
  { maxQueued = MAX_QUEUED }: { maxQueued?: number } = {}
): ErrorReporter {
  let ready: ErrorReporter | undefined;
  const queued: [unknown, ErrorContext | undefined][] = [];
  const start = started.then((reporter) => {
    ready = reporter;
    for (const [error, context] of queued.splice(0)) {
      reporter.report(error, context);
    }
    return reporter;
  });

  return {
    report(error, context) {
      if (ready !== undefined) {
        ready.report(error, context);
      } else if (queued.length < maxQueued) {
        queued.push([error, context]);
      }
    },
    async flush(timeoutMs) {
      if (ready !== undefined) return ready.flush(timeoutMs);
      const begin = performance.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs ?? 2000);
      });
      try {
        const reporter = await Promise.race([start, timedOut]);
        if (reporter === undefined) return false;
        const left =
          timeoutMs === undefined
            ? undefined
            : Math.max(1, timeoutMs - (performance.now() - begin));
        return reporter.flush(left);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
