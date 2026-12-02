import "server-only";

import { handleCallback } from "@vercel/queue";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { workerConfig } from "@/worker/config";
import { workerOutboxDeps } from "@/worker/deps";
import { workerStorage } from "@/worker/storage";
import { directTls, isNeonPooledHost } from "../db/database-url";
import * as schema from "../db/schema";
import { hostInDoubt } from "../seed/target";
import { serverErrorReporter } from "../observability/server-reporter";
import { systemClock } from "../ports/clock";
import { malwareScannerFor } from "../ports/malware-scanner-clamav";
import type { OutboxDeps } from "./handlers";
import { queuesEnabled } from "./vercel-wake";

let deps: OutboxDeps | undefined;

/** The role and endpoint are checked before a connection can open. */
export function validateWorkerDatabaseUrl(url: string): void {
  const parsed = new URL(url);
  if (
    hostInDoubt(url) ||
    parsed.hostname.includes(",") ||
    !isNeonPooledHost(url) ||
    decodeURIComponent(parsed.username) !== "foa_worker" ||
    parsed.searchParams.getAll("sslmode").length !== 1 ||
    parsed.searchParams.get("sslmode") !== "verify-full"
  ) {
    throw new Error(
      "WORKER_DATABASE_URL must use the restricted foa_worker role, Neon pooled endpoint and sslmode=verify-full"
    );
  }
}

/** No lazy fallback to the app's database, migration role or direct URL. */
export function productionWorkerDeps(): OutboxDeps {
  if (deps) return deps;
  const config = workerConfig({
    ...process.env,
    WORKER_MODE: "single",
    WORKER_QUEUE: "default",
  });
  if (config.appEnv !== "production" || config.mode !== "single")
    throw new Error("Queue worker is not configured for production");
  const url = config.databaseUrl;
  validateWorkerDatabaseUrl(url);
  const sql = postgres(url, {
    ...directTls(url),
    max: 2,
    prepare: false,
    connect_timeout: 5,
    idle_timeout: 20,
    query_timeout: 65, // role's 60s statement limit fires first
    connection: { application_name: "foa-worker" },
  });
  deps = workerOutboxDeps(drizzle(sql, { schema }), config, {
    clock: systemClock,
    errors: serverErrorReporter,
    storage: workerStorage(config),
    scanner: malwareScannerFor(config.clamd),
  });
  return deps;
}

/** Vercel's queue trigger authenticates/delivers private callbacks. The
 * SDK manages ack, visibility and retry; local/test HTTP cannot run jobs. */
export function privateQueueCallback(
  kind: "outbox" | "nightly",
  run: (message: unknown) => Promise<void>
): (request: Request) => Promise<Response> {
  const handle = handleCallback<unknown>(
    async (message) => {
      try {
        await run(message);
        console.info(JSON.stringify({ event: `worker.${kind}_handled` }));
      } catch {
        // Queue SDK errors can be printed in function logs. Never pass raw
        // query parameters, message payloads or provider errors on retry.
        const failure = new Error("Worker queue callback failed");
        serverErrorReporter.report(failure, { where: `queue.${kind}` });
        await serverErrorReporter.flush();
        console.error(JSON.stringify({ event: `worker.${kind}_failed` }));
        throw failure;
      }
    },
    { visibilityTimeoutSeconds: 60, retry: () => ({ afterSeconds: 60 }) }
  );
  return async (request) =>
    queuesEnabled() ? handle(request) : new Response(null, { status: 404 });
}

/** Unexpected/invalid signals are poison, not infinitely retriable jobs. */
export async function invalidQueueSignal(
  kind: "outbox" | "nightly"
): Promise<void> {
  serverErrorReporter.report(new Error("Unrecognized queue signal"), {
    where: `queue.${kind}`,
  });
  await serverErrorReporter.flush();
}
