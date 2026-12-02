// Optional local Node worker (`pnpm worker:dev`), including local media.
// Production does not start this polling loop; Vercel wakes its worker.

import { readFile } from "node:fs/promises";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { loadEnvFiles } from "../../scripts/load-env";
import { directTls } from "../server/db/database-url";
import * as schema from "../server/db/schema";
import { systemClock } from "../server/ports/clock";
import { malwareScannerFor } from "../server/ports/malware-scanner-clamav";
import {
  withPassword,
  localWorkerConfig,
  type WorkerConfig,
  type WorkerQueue,
} from "./config";
import { exitOnUncaught, startWorkerErrors, type WorkerErrors } from "./errors";
import { summarizeError, type WorkerLog } from "./log";
import { createWorker, type WorkerIo } from "./worker";
import { workerStorage } from "./storage";

const log: WorkerLog = (entry) => {
  process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`
  );
};

/**
 * The Worker's postgres.js connections. On the VPS they are direct; on Neon
 * WORKER_DATABASE_URL is the pooled endpoint (transaction mode), which keeps
 * no prepared statements between transactions, so none are used.
 */
function client(url: string, max: number) {
  return postgres(url, {
    ...directTls(url),
    max,
    prepare: false,
    connect_timeout: 10,
    connection: { application_name: "foa-worker" },
    // Notices (CREATE ... IF NOT EXISTS) are noise in the log.
    onnotice: () => {},
  });
}

function realIo(config: WorkerConfig, errors: WorkerErrors): WorkerIo {
  return {
    onTenantError: errors.tenantFailed,
    errors: errors.reporter,
    clock: systemClock,
    log,
    storage: workerStorage(config),
    // Without clamd, files wait unscanned for a worker that has it.
    scanner: malwareScannerFor(config.clamd),
    async makeMediaProcessor({ timeoutSeconds }) {
      if (!config.r2) {
        throw new Error(
          "Invalid environment: worker-media requires R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET"
        );
      }
      const [
        { processMediaInChild },
        { ffmpegVideoProcessor },
        { popplerPdfProcessor },
        { stampProcessor },
      ] = await Promise.all([
        import("../worker-media/process-media"),
        import("../server/ports/media-ffmpeg"),
        import("../server/ports/media-pdf"),
        import("../server/ports/media-stamp"),
      ]);
      // Images in a child process with a hard deadline; videos in ffmpeg,
      // which has its own per clip (#86).
      const images = processMediaInChild(timeoutSeconds);
      const videos = ffmpegVideoProcessor();
      const pdfs = popplerPdfProcessor();
      const stamps = stampProcessor();
      return {
        processImage: (input) => images.processImage(input),
        processVideo: (input) => videos.processVideo(input),
        processPdf: (input) => pdfs.processPdf(input),
        stampImage: (input) => stamps.stampImage(input),
      };
    },
    openDatabase(url, connections) {
      const sql = client(url, connections);
      return { db: drizzle(sql, { schema }), end: () => sql.end() };
    },
  };
}

/** Started once the configuration parses; reports until the worker exits. */
let errors: WorkerErrors | undefined;

async function main(queue?: WorkerQueue["name"]) {
  loadEnvFiles();
  const source =
    queue === undefined ? process.env : { ...process.env, WORKER_QUEUE: queue };
  const parsed = localWorkerConfig(source);
  const started = await startWorkerErrors({
    dsn: parsed.sentryDsn,
    appEnv: parsed.appEnv,
    version: parsed.identity.version,
    // Loaded only when SENTRY_DSN is set.
    loadSdk: () => import("@sentry/node"),
    log,
  });
  errors = started;
  exitOnUncaught(started.reporter, {
    process,
    exit: (code) => process.exit(code),
    log,
  });
  const config =
    parsed.passwordFile === undefined
      ? parsed
      : withPassword(parsed, await readFile(parsed.passwordFile, "utf8"));
  const worker = createWorker(config, realIo(config, started));

  let stopping = false;
  let wake: (() => void) | undefined;
  const stop = () => {
    stopping = true;
    wake?.();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);

  await worker.start();
  while (!stopping) {
    await worker.tick();
    if (stopping) break;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, config.pollMs);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    wake = undefined;
  }
  await worker.stop();
  await started.flush();
}

export function runWorker(queue?: WorkerQueue["name"]): void {
  void main(queue).catch((error: unknown) => {
    // A configuration error names variables only, never their values.
    const message =
      error instanceof Error && error.message.startsWith("Invalid environment")
        ? error.message
        : summarizeError(error);
    log({ level: "error", event: "worker.failed", error: message });
    // A failure after error tracking started (a database that
    // won't start) reaches Sentry too, before the exit.
    errors?.reporter.report(error, { where: "worker.main" });
    void (errors?.flush() ?? Promise.resolve(true)).finally(() =>
      process.exit(1)
    );
  });
}
