import type { Instrumentation } from "next";

/**
 * Next.js calls `register` once when a server instance starts, before it
 * serves a request: `next start`, the standalone server, `next dev`, and each
 * Vercel Function instance. `next build` doesn't call it (checked on Next
 * 16.4), so the build still needs no database.
 */
export async function register() {
  // The Node.js-only half lives in its own module so the Edge build of this
  // file never sees Node APIs.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateEnvOrExit, errorReporter } =
      await import("./instrumentation-node");
    validateEnvOrExit();
    const { installLatencyTrace, logInstanceReady } =
      await import("./server/db/latency-trace");
    installLatencyTrace({
      FOA_LATENCY_TRACE: process.env.FOA_LATENCY_TRACE,
      APP_ENV: process.env.APP_ENV,
    });
    // Starting the Sentry SDK takes about 230 ms of a Vercel cold start
    // (#324 round 2), so the first request doesn't wait for it: reports
    // made meanwhile are kept and sent once it has started, and
    // onRequestError waits for it before it reports.
    const reporterStart = performance.now();
    void errorReporter().then(() =>
      logInstanceReady(performance.now() - reporterStart)
    );
  }
}

/**
 * Next.js calls this for every error it catches on the server: in a page,
 * a route handler, a server action or the proxy. The error goes to Sentry,
 * scrubbed, with the route but without the request's headers (#66).
 */
export const onRequestError: Instrumentation.onRequestError = async (
  ...args
) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { onRequestError } = await import("./instrumentation-node");
    await onRequestError(...args);
  }
};
