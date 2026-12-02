import "server-only";

import { handleCallback } from "@vercel/queue";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { workerConfig } from "@/worker/config";
import { workerOutboxDeps } from "@/worker/deps";
import { directTls, isNeonPooledHost } from "../db/database-url";
import { freshAfterIdle } from "../db/fresh-after-idle";
import * as schema from "../db/schema";
import { hostInDoubt } from "../seed/target";
import { silentErrorReporter, type ErrorReporter } from "../ports/errors";
import type { QueueMonitoring } from "../observability/queue-monitoring";
import { systemClock } from "../ports/clock";
import { unconfiguredScanner } from "../ports/malware-scanner";
import { unconfiguredStorage } from "../ports/storage";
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
      "WORKER_DATABASE_URL must use the restricted foa_worker role, Neon pooled endpoint and sslmode=verify-full",
    );
  }
}

// The pool's idle_timeout, in ms (below): after that long unused, start a
// new pool rather than trust connections a frozen instance left behind.
const IDLE_MS = 20_000;

/**
 * The Worker's database, with the website's stale-connection protection
 * (src/server/db/index.ts): a Queue callback after a quiet spell gets a new
 * pool, not connections that timed out while the instance was frozen
 * (#324). Each use picks the current pool.
 */
export function freshWorkerDb<
  Db extends object & {
    $client: { end: (options: { timeout: number }) => Promise<unknown> };
  },
>(create: () => Db, now: () => number = () => performance.now()): Db {
  const current = freshAfterIdle<Db>({
    create,
    end: (old) => {
      void old.$client.end({ timeout: 30 }).catch(() => {});
    },
    now,
    idleMs: IDLE_MS,
  });
  return new Proxy({} as Db, {
    get(_target, prop) {
      const target = current();
      const value: unknown = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** No lazy fallback to the app's database, migration role or direct URL. */
export function productionWorkerDeps(errors: ErrorReporter): OutboxDeps {
  if (deps) return deps;
  const config = workerConfig({
    ...process.env,
    WORKER_QUEUE: "default",
  });
  if (config.appEnv !== "production")
    throw new Error("Queue worker is not configured for production");
  const url = config.databaseUrl;
  validateWorkerDatabaseUrl(url);
  const db = freshWorkerDb(() =>
    drizzle(
      postgres(url, {
        ...directTls(url),
        max: 2,
        prepare: false,
        connect_timeout: 5,
        idle_timeout: IDLE_MS / 1000,
        query_timeout: 65, // role's 60s statement limit fires first
        connection: { application_name: "foa-worker" },
      }),
      { schema },
    ),
  );
  deps = workerOutboxDeps(db, config, {
    clock: systemClock,
    errors,
    storage: unconfiguredStorage,
    scanner: unconfiguredScanner,
  });
  return deps;
}

/** Vercel's queue trigger authenticates/delivers private callbacks. The
 * SDK manages ack, visibility and retry; local/test HTTP cannot run jobs. */
export function privateQueueCallback(
  kind: "outbox" | "nightly",
  run: (message: unknown, monitoring: QueueMonitoring) => Promise<void>,
): (request: Request) => Promise<Response> {
  const handle = handleCallback<unknown>(
    async (message) => {
      let monitoring: QueueMonitoring = { errors: silentErrorReporter };
      try {
        monitoring = await productionMonitoring();
        await run(message, monitoring);
        await monitoring.errors.flush();
        console.info(JSON.stringify({ event: `worker.${kind}_handled` }));
      } catch {
        // Queue SDK errors can be printed in function logs. Never pass raw
        // query parameters, message payloads or provider errors on retry.
        const failure = new Error("Worker queue callback failed");
        monitoring.errors.report(failure, { where: `queue.${kind}` });
        await monitoring.errors.flush();
        console.error(JSON.stringify({ event: `worker.${kind}_failed` }));
        throw failure;
      }
    },
    { visibilityTimeoutSeconds: 60, retry: () => ({ afterSeconds: 60 }) },
  );
  return async (request) =>
    queuesEnabled() ? handle(request) : new Response(null, { status: 404 });
}

/** Unexpected/invalid signals are poison, not infinitely retriable jobs. */
export async function invalidQueueSignal(
  kind: "outbox" | "nightly",
  errors: ErrorReporter,
): Promise<void> {
  errors.report(new Error("Unrecognized queue signal"), {
    where: `queue.${kind}`,
  });
  await errors.flush();
}

let monitoring: Promise<QueueMonitoring> | undefined;
function productionMonitoring(): Promise<QueueMonitoring> {
  return (monitoring ??= process.env.SENTRY_DSN?.trim()
    ? import("../observability/queue-monitoring")
        .then(({ queueMonitoring }) =>
          queueMonitoring(
            process.env.SENTRY_DSN,
            process.env.APP_ENV,
            process.env.VERCEL_GIT_COMMIT_SHA,
          ),
        )
        .catch(() => ({ errors: silentErrorReporter }))
    : Promise.resolve({ errors: silentErrorReporter }));
}
