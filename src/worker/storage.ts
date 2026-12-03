import { systemClock } from "../server/ports/clock";
import {
  unconfiguredStorage,
  type ObjectStorage,
} from "../server/ports/storage";
import { localDiskStorageFor } from "../server/ports/storage-for";
import { r2Storage } from "../server/ports/storage-r2";
import type { WorkerConfig } from "./config";

export function workerStorage(
  config: Pick<WorkerConfig, "appEnv" | "r2" | "siteUrl">,
  root?: string
): ObjectStorage {
  if (config.appEnv === "production") return unconfiguredStorage;
  if (config.r2) return r2Storage(config.r2, systemClock);
  return (
    (config.siteUrl &&
      localDiskStorageFor(
        { APP_ENV: config.appEnv, APP_URL: config.siteUrl },
        root
      )) ||
    unconfiguredStorage
  );
}
