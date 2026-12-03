import { systemClock } from "../server/ports/clock";
import { type ObjectStorage } from "../server/ports/storage";
import {
  localDiskStorageFor,
  unconfiguredStorageFor,
} from "../server/ports/storage-for";
import { r2Storage } from "../server/ports/storage-r2";
import type { WorkerConfig } from "./config";

/**
 * The default Worker's or the media consumer's storage: R2 with its own
 * key pair (config.r2, #349), a local run's disk store, or none, which
 * refuses every call naming the missing variables. Never another part's key.
 */
export function workerStorage(
  config: Pick<WorkerConfig, "appEnv" | "r2" | "siteUrl" | "queue">,
  root?: string
): ObjectStorage {
  if (config.r2) return r2Storage(config.r2, systemClock);
  return (
    (config.appEnv !== "production" &&
      config.siteUrl &&
      localDiskStorageFor(
        { APP_ENV: config.appEnv, APP_URL: config.siteUrl },
        root
      )) ||
    unconfiguredStorageFor(config.queue.name === "media" ? "media" : "worker")
  );
}
