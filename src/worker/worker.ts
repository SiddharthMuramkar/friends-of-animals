// The optional local/background worker. It serves one explicitly named
// database; no scheduler, database discovery or heartbeats. Production
// invokes its shared Outbox adapters from private Vercel Queue routes.
import type { AppDb } from "../server/db/app-db";
import { drainOutbox, drainUntilIdle, type OutboxDeps } from "../server/outbox";
import type { Clock } from "../server/ports/clock";
import type { SesTransport } from "../server/ports/email-ses";
import type { ErrorReporter } from "../server/ports/errors";
import type { MalwareScanner } from "../server/ports/malware-scanner";
import { unconfiguredMedia, type MediaProcessor } from "../server/ports/media";
import type { ObjectStorage } from "../server/ports/storage";
import type { WorkerConfig } from "./config";
import { workerOutboxDeps } from "./deps";
import { summarizeError, type WorkerLog } from "./log";

export type OpenedDatabase = { db: AppDb; end: () => Promise<void> };
export type WorkerIo = {
  clock: Clock;
  log: WorkerLog;
  storage: ObjectStorage;
  scanner: MalwareScanner;
  sesTransport?: SesTransport;
  msg91Fetch?: typeof fetch;
  makeMediaProcessor: (options: {
    timeoutSeconds: number;
  }) => Promise<MediaProcessor>;
  openDatabase: (url: string, connections: number) => OpenedDatabase;
  onTenantError: (error: unknown, where: { tenant: string }) => void;
  errors: ErrorReporter;
};
export type Worker = {
  start(): Promise<void>;
  tick(): Promise<void>;
  stop(): Promise<void>;
};

export function createWorker(config: WorkerConfig, io: WorkerIo): Worker {
  let opened: OpenedDatabase | undefined;
  let deps: OutboxDeps | undefined;
  let failure: string | undefined;
  return {
    async start() {
      if (config.mode !== "single")
        throw new Error("Preview database discovery is retired");
      const media =
        config.queue.name === "media"
          ? await io.makeMediaProcessor({
              timeoutSeconds: config.queue.timeoutSeconds,
            })
          : unconfiguredMedia;
      opened = io.openDatabase(
        config.databaseUrl,
        config.connectionsPerDatabase
      );
      deps = workerOutboxDeps(opened.db, config, io, media);
      io.log({
        level: "info",
        event: "worker.started",
        worker: config.identity.worker,
        version: config.identity.version,
      });
    },
    async tick() {
      if (!deps || config.mode !== "single")
        throw new Error("Start the worker before ticking it");
      try {
        const report =
          config.queue.name === "media"
            ? await drainOutbox(deps, {
                queue: "media",
                limit: 1,
                errors: io.errors,
              })
            : await drainUntilIdle(deps, { errors: io.errors });
        failure = undefined;
        if (report.dispatched + report.retried + report.failed > 0)
          io.log({ level: "info", event: "tenant.drained", ...report });
      } catch (error) {
        const summary = summarizeError(error);
        if (failure !== summary) {
          io.log({
            level: "error",
            event: "tenant.tick_failed",
            error: summary,
          });
          io.onTenantError(error, { tenant: config.database });
        }
        failure = summary;
      }
    },
    async stop() {
      deps = undefined;
      await opened?.end();
      opened = undefined;
      io.log({ level: "info", event: "worker.stopped" });
    },
  };
}
