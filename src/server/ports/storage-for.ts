// Storage selection shared by the app and the preview seed command.
// Loads under plain Node without reading the deployment environment.

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  sandboxMediaEnvSchema,
  STORAGE_KEYS,
  type Env,
  type FileProcessingStep,
  type StorageKeyName,
  type StoragePart,
} from "../../env.schema";
import {
  canProcess,
  type FileProcessingConfig,
} from "../modules/files/domain/capabilities";
import { systemClock } from "./clock";
import {
  StorageNotConfiguredError,
  unconfiguredStorage,
  type ObjectStorage,
} from "./storage";
import { diskStorage, signingKeyFor, type DiskStorage } from "./storage-disk";
import { r2Storage, type R2Config } from "./storage-r2";

/** The website's R2 variables (src/env.schema.ts). */
export type StorageEnv = {
  R2_ACCOUNT_ID?: string | undefined;
  R2_JURISDICTION?: string | undefined;
  R2_WEB_ACCESS_KEY_ID?: string | undefined;
  R2_WEB_SECRET_ACCESS_KEY?: string | undefined;
  R2_BUCKET?: string | undefined;
  PUBLIC_ASSET_BASE_URL?: string | undefined;
  FILE_PROCESSING?: readonly FileProcessingStep[] | undefined;
  SANDBOX_REGION?: string | undefined;
  SANDBOX_MEDIA_SNAPSHOT_ID?: string | undefined;
};

export type LocalStorageEnv = {
  APP_ENV: Env["APP_ENV"];
  /** The app's base URL, where the disk store's signed URLs point. */
  APP_URL: string;
};

const PART_NAMES = {
  website: "the website",
  worker: "the Worker",
  media: "the media consumer",
} as const satisfies Record<StoragePart, string>;

/** Storage for a part whose own key pair is unset: refuses every call,
 * naming the variables to set (names only, never values). */
export function unconfiguredStorageFor(part: StoragePart): ObjectStorage {
  const [keyId, secret] = STORAGE_KEYS[part];
  const refuse = () =>
    Promise.reject(
      new StorageNotConfiguredError(
        `Object storage is not set up for ${PART_NAMES[part]}: set ` +
          `R2_ACCOUNT_ID, R2_BUCKET, ${keyId} and ${secret}. Another ` +
          "part's key is never used."
      )
    );
  return {
    presignPut: refuse,
    presignGet: refuse,
    head: refuse,
    read: refuse,
    write: refuse,
    move: refuse,
    delete: refuse,
    deletePrefix: refuse,
  };
}

/**
 * `part`'s R2 config: the shared account and that part's own key pair, or
 * null. Never another part's pair.
 */
export function r2ConfigFor(
  part: StoragePart,
  env: Readonly<
    Partial<
      Record<"R2_ACCOUNT_ID" | "R2_JURISDICTION" | StorageKeyName, unknown>
    >
  >
): R2Config | null {
  const [keyId, secret] = STORAGE_KEYS[part];
  const accountId = env.R2_ACCOUNT_ID;
  const accessKeyId = env[keyId];
  const secretAccessKey = env[secret];
  if (
    typeof accountId !== "string" ||
    typeof accessKeyId !== "string" ||
    typeof secretAccessKey !== "string" ||
    !accountId ||
    !accessKeyId ||
    !secretAccessKey
  )
    return null;
  const jurisdiction = env.R2_JURISDICTION;
  return {
    accountId,
    ...(typeof jurisdiction === "string" && jurisdiction && { jurisdiction }),
    accessKeyId,
    secretAccessKey,
  };
}

/** The website's R2 config (R2_WEB_*), or null. */
export function r2ConfigOf(env: StorageEnv): R2Config | null {
  return r2ConfigFor("website", env);
}

/** The website can accept scanned uploads only with its own credentials and bucket. */
export function websiteFileProcessing(
  env: StorageEnv & { APP_ENV: Env["APP_ENV"] }
): FileProcessingConfig {
  if (env.APP_ENV !== "production") return { appEnv: env.APP_ENV };
  const sandbox = sandboxMediaEnvSchema.safeParse({
    SANDBOX_REGION: env.SANDBOX_REGION || undefined,
    SANDBOX_MEDIA_SNAPSHOT_ID: env.SANDBOX_MEDIA_SNAPSHOT_ID || undefined,
  });
  const sandboxMedia = Boolean(
    sandbox.success &&
    sandbox.data.SANDBOX_REGION &&
    sandbox.data.SANDBOX_MEDIA_SNAPSHOT_ID
  );
  return {
    appEnv: env.APP_ENV,
    processing: {
      storage: !!env.R2_BUCKET && r2ConfigOf(env) !== null,
      steps: env.FILE_PROCESSING ?? [],
      ...(sandboxMedia ? { sandboxMedia: true } : {}),
    },
  };
}

/** The website's storage, with its own R2 key or the offline local disk store. */
export function storageFor(env: StorageEnv & LocalStorageEnv): ObjectStorage {
  const r2 = r2ConfigOf(env);
  if (
    env.APP_ENV === "production" &&
    !canProcess(websiteFileProcessing(env), "uploads")
  ) {
    return unconfiguredStorage;
  }
  if (r2) return r2Storage(r2, systemClock);
  return localDiskStorageFor(env) ?? unconfiguredStorageFor("website");
}

/** Where a local run's disk store keeps files: outside any worktree. */
export const LOCAL_STORAGE_ROOT = join(tmpdir(), "foa-local-storage");

/** The disk store used by the local-only signed upload and delivery route. */
export function localDiskStorageFor(
  env: StorageEnv & LocalStorageEnv,
  root: string = LOCAL_STORAGE_ROOT
): DiskStorage | null {
  if (env.APP_ENV !== "local" || r2ConfigOf(env)) return null;
  return diskStorage(
    {
      root,
      baseUrl: new URL("/api/local-storage/", env.APP_URL).href,
      // This installation's own random key, never a shared or public one.
      secret: signingKeyFor(root),
    },
    systemClock
  );
}
