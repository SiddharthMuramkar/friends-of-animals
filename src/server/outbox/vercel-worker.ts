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
import { sandboxScanner } from "../ports/malware-scanner-sandbox";
import { unconfiguredPdfRenderer } from "../ports/pdf";
import { sandboxPdfRenderer } from "../ports/pdf-sandbox";
import { boundedSandboxRunner } from "../ports/sandbox-runner";
import {
  latestSnapshotOf,
  vercelSandboxProvider,
  vercelSignaturesBuilder,
} from "../ports/sandbox-vercel";
import {
  REFRESH_TIMEOUT_MS,
  refreshClamavSignatures,
  SIGNATURE_MIRRORS,
  SNAPSHOT_EXPIRATION_MS,
  type SignaturesBuilder,
} from "../ports/clamav-signatures";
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
 * database role, its own R2 key, and the processing it has set up: the
 * Sandbox scan (#354) when SANDBOX_REGION is set, and certificate PDFs
 * (#358) when SANDBOX_CERTIFICATE_PDF_NAME is also set. Work it can't do
 * waits, unclaimed and unsignalled.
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
 * storage key: only the consumer holds R2_MEDIA_*. Scanning (#354) needs
 * that key and a Sandbox region; images (#353) run in the consumer itself,
 * a thread per image, once switched on. */
export function mediaCapabilities(
  config: Pick<WorkerConfig, "r2" | "sandbox" | "fileProcessing">
): ReadonlySet<MediaCapability> {
  if (!config.r2) return new Set();
  return new Set<MediaCapability>([
    "storage",
    ...(config.sandbox ? (["scan"] as const) : []),
    ...(config.fileProcessing.includes("images") ? (["images"] as const) : []),
    // Certificate PDFs (#358): once the owner has built the snapshot.
    ...(config.sandbox?.certificatePdfName ? (["certificates"] as const) : []),
  ]);
}

/** The media consumer's PDF renderer: Chromium in a Sandbox (#358), or none. */
function pdfFor(config: WorkerConfig, errors: ErrorReporter) {
  const sandbox = config.sandbox;
  const name = sandbox?.certificatePdfName;
  if (config.queue.name !== "media" || !sandbox || !name || !config.r2)
    return unconfiguredPdfRenderer;
  return sandboxPdfRenderer({
    runner: boundedSandboxRunner(vercelSandboxProvider()),
    region: sandbox.region,
    snapshot: () => latestSnapshotOf(name),
    errors,
  });
}

/** The media consumer's processor: images in a thread with a hard
 * 30-second limit each (#353); nothing else in the pilot. */
export function mediaProcessorFor(
  capabilities: ReadonlySet<MediaCapability>
): MediaProcessor {
  if (!capabilities.has("images")) return unconfiguredMedia;
  return { ...unconfiguredMedia, ...threadedImageProcessor() };
}

/**
 * The nightly ClamAV signatures refresh (#354), when scanning is set up.
 * It never throws: a failure is reported, and scans keep using the last
 * good snapshot until it is too old, when they fail closed.
 */
export async function refreshScanSignatures(
  errors: ErrorReporter,
  config: Pick<WorkerConfig, "sandbox"> = productionWorkerConfig(),
  refresh: (
    builder: SignaturesBuilder
  ) => Promise<unknown> = refreshClamavSignatures
): Promise<void> {
  const sandbox = config.sandbox;
  if (!sandbox) return;
  try {
    await refresh(
      vercelSignaturesBuilder({
        name: sandbox.clamavName,
        region: sandbox.region,
        allow: SIGNATURE_MIRRORS,
        expirationMs: SNAPSHOT_EXPIRATION_MS,
        timeoutMs: REFRESH_TIMEOUT_MS,
      })
    );
  } catch (error) {
    errors.report(
      error instanceof Error && error.name === "RefreshError"
        ? error
        : new Error("ClamAV signatures refresh failed: start"),
      { where: "scan.signatures" }
    );
  }
}

/** The media consumer's scanner: ClamAV in a Sandbox (#354), or none. */
function scannerFor(config: WorkerConfig, errors: ErrorReporter) {
  const sandbox = config.sandbox;
  if (config.queue.name !== "media" || !sandbox || !config.r2)
    return unconfiguredScanner;
  return sandboxScanner({
    runner: boundedSandboxRunner(vercelSandboxProvider()),
    region: sandbox.region,
    snapshot: () => latestSnapshotOf(sandbox.clamavName),
    errors,
  });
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
  return {
    ...workerOutboxDeps(
      db,
      config,
      {
        clock: systemClock,
        errors,
        storage: workerStorage(config),
        scanner: scannerFor(config, errors),
      },
      config.queue.name === "media"
        ? mediaProcessorFor(mediaCapabilities(config))
        : unconfiguredMedia
    ),
    pdf: pdfFor(config, errors),
  };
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
