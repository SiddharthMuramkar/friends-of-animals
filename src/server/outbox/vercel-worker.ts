import "server-only";

import { handleCallback, type MessageMetadata } from "@vercel/queue";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/env";
import { workerConfig, type WorkerConfig } from "@/worker/config";
import { workerOutboxDeps } from "@/worker/deps";
import { workerStorage } from "@/worker/storage";
import {
  DATABASE_LOGINS,
  directTls,
  isNeonPooledHost,
  verifiesFullTls,
} from "../db/database-url";
import { freshAfterIdle } from "../db/fresh-after-idle";
import * as schema from "../db/schema";
import { hostInDoubt } from "../seed/target";
import { silentErrorReporter, type ErrorReporter } from "../ports/errors";
import type { QueueMonitoring } from "../observability/queue-monitoring";
import { systemClock } from "../ports/clock";
import { unconfiguredScanner } from "../ports/malware-scanner";
import { unconfiguredMedia, type MediaProcessor } from "../ports/media";
import { threadedImageProcessor } from "../ports/media-thread";
import type { OutboxDeps } from "./handlers";
import type { MediaCapability } from "./queues";
import { queuesEnabled } from "./vercel-wake";

type Part = "default" | "media";
const deps: Partial<Record<Part, OutboxDeps>> = {};
const configs: Partial<Record<Part, WorkerConfig>> = {};

/** The default Worker's or the media consumer's variables, validated once
 * by the Worker's own schema (src/worker/config.ts), its counterpart of
 * env(). The part decides which R2 key pair it reads (#349). */
function productionWorkerConfig(part: Part = "default"): WorkerConfig {
  return (configs[part] ??= workerConfig({
    ...process.env,
    WORKER_QUEUE: part,
  }));
}

/** The role and endpoint are checked before a connection can open. */
export function validateWorkerDatabaseUrl(url: string): void {
  const parsed = new URL(url);
  if (
    hostInDoubt(url) ||
    parsed.hostname.includes(",") ||
    !isNeonPooledHost(url) ||
    decodeURIComponent(parsed.username) !== DATABASE_LOGINS.worker ||
    !verifiesFullTls(url)
  ) {
    throw new Error(
      "WORKER_DATABASE_URL must use the Worker's database login (foa_worker), Neon pooled endpoint and sslmode=verify-full"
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
  return (deps.default ??= workerDepsFor(productionWorkerConfig(), errors));
}

/**
 * The media consumer (/api/queues/media, #349): the same limited Worker
 * database role, its own R2 key, and the processing it has set up. Its
 * Scan, image and certificate runners come with #354, #353 and #358; until
 * then their Deliveries wait, unclaimed and unsignalled.
 */
export function productionMediaDeps(errors: ErrorReporter): {
  deps: OutboxDeps;
  capabilities: ReadonlySet<MediaCapability>;
} {
  const config = productionWorkerConfig("media");
  return {
    deps: (deps.media ??= workerDepsFor(config, errors)),
    capabilities: mediaCapabilities(config),
  };
}

/** What the media consumer can run with `config`. Sandboxes never get a
 * storage key: only the consumer holds R2_MEDIA_*. Images run in the
 * consumer itself, a thread per image (#353), once switched on. */
export function mediaCapabilities(
  config: Pick<WorkerConfig, "r2" | "fileProcessing">
): ReadonlySet<MediaCapability> {
  if (!config.r2) return new Set();
  const capabilities = new Set<MediaCapability>(["storage"]);
  if (config.fileProcessing.includes("images")) capabilities.add("images");
  return capabilities;
}

/** The media consumer's processor: images in a thread with a hard
 * 30-second limit each (#353); nothing else in the pilot. */
export function mediaProcessorFor(
  capabilities: ReadonlySet<MediaCapability>
): MediaProcessor {
  if (!capabilities.has("images")) return unconfiguredMedia;
  return { ...unconfiguredMedia, ...threadedImageProcessor() };
}

function workerDepsFor(
  config: WorkerConfig,
  errors: ErrorReporter
): OutboxDeps {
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
      { schema }
    )
  );
  return workerOutboxDeps(
    db,
    config,
    {
      clock: systemClock,
      errors,
      storage: workerStorage(config),
      scanner: unconfiguredScanner,
    },
    config.queue.name === "media"
      ? mediaProcessorFor(mediaCapabilities(config))
      : unconfiguredMedia
  );
}

/** Vercel's queue trigger authenticates/delivers private callbacks. The
 * SDK manages ack, visibility and retry; local/test HTTP cannot run jobs. */
export function privateQueueCallback(
  kind: "outbox" | "nightly" | "media",
  run: (
    message: unknown,
    monitoring: QueueMonitoring,
    metadata: Pick<MessageMetadata, "topicName">
  ) => Promise<void>
): (request: Request) => Promise<Response> {
  const handle = handleCallback<unknown>(
    async (message, metadata) => {
      let monitoring: QueueMonitoring = { errors: silentErrorReporter };
      try {
        monitoring = await productionMonitoring();
        await run(message, monitoring, { topicName: metadata.topicName });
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
    { visibilityTimeoutSeconds: 60, retry: () => ({ afterSeconds: 60 }) }
  );
  return async (request) =>
    queuesEnabled() ? handle(request) : new Response(null, { status: 404 });
}

/** Unexpected/invalid signals are poison, not infinitely retriable jobs. */
export async function invalidQueueSignal(
  kind: "outbox" | "nightly" | "media",
  errors: ErrorReporter
): Promise<void> {
  errors.report(new Error("Unrecognized queue signal"), {
    where: `queue.${kind}`,
  });
  await errors.flush();
}

let monitoring: Promise<QueueMonitoring> | undefined;
function productionMonitoring(): Promise<QueueMonitoring> {
  return (monitoring ??= (async () => {
    const { sentryDsn, appEnv } = productionWorkerConfig();
    if (!sentryDsn) return { errors: silentErrorReporter };
    const { queueMonitoring } =
      await import("../observability/queue-monitoring");
    return queueMonitoring(sentryDsn, appEnv, env().VERCEL_GIT_COMMIT_SHA);
  })().catch(() => ({ errors: silentErrorReporter })));
}
