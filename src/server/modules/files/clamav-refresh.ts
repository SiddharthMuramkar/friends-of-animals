// Scheduled ClamAV sandbox snapshot refresh, gated by
// SANDBOX_CLAMAV_AUTO_REFRESH (default off). When enabled in production,
// nightly refreshes the immutable ClamAV signatures snapshot before the
// 48-hour signature max-age elapses and stores the active snapshot ID in
// `clamav_snapshot` so the media worker scanner picks it up at scan time.
//
// Plain Node: no "server-only", no "@/env", so the worker can import it.

import { eq } from "drizzle-orm";
import { z } from "zod";

import type { AppDb } from "../../db/app-db";
import { clamavSnapshot } from "../../db/schema";
import type { ScheduleDeps, ScheduleJob } from "../../outbox/schedules";
import {
  REFRESH_TIMEOUT_MS,
  refreshClamavSignatures,
  SNAPSHOT_EXPIRATION_MS,
  type SignaturesBuilder,
} from "../../ports/clamav-signatures";
import { SIGNATURE_MAX_AGE_DAYS } from "../../ports/malware-scanner-sandbox";
import {
  SANDBOX_REGIONS,
  type SandboxRegion,
} from "../../ports/sandbox-runner";
import { vercelSignaturesBuilder } from "../../ports/sandbox-vercel";

export const CLAMAV_REFRESH_JOB = "clamav_refresh";

const APP_ENVS = ["local", "ci", "production"] as const;
type AppEnv = (typeof APP_ENVS)[number];

/** Refresh daily, well before the 48-hour SIGNATURE_MAX_AGE_DAYS expiry. */
export const CLAMAV_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SIGNATURE_MAX_AGE_MS = SIGNATURE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

const SNAPSHOT_ID_RE = /^snap_[a-zA-Z0-9_-]+$/;

type Env = Record<string, string | undefined>;

export type ClamavRefreshBuilderFactory = (params: {
  region: SandboxRegion;
  previousSnapshotId?: string;
}) => SignaturesBuilder;

export type ClamavRefreshSettings =
  | { kind: "disabled" }
  | { kind: "not_production"; appEnv: Exclude<AppEnv, "production"> }
  | { kind: "invalid"; problems: string[] }
  | {
      kind: "ready";
      region: SandboxRegion;
      fallbackSnapshotId?: string;
    };

export class ClamavRefreshNotConfiguredError extends Error {
  override name = "ClamavRefreshNotConfiguredError";
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`ClamAV snapshot refresh is misconfigured: ${problems.join("; ")}`);
    this.problems = [...problems];
  }
}

const enabledSchema = z
  .enum(["true", "false"], { error: 'must be "true" or "false"' })
  .transform((value) => value === "true");

const regionSchema = z.enum(SANDBOX_REGIONS, {
  error: `must be one of ${SANDBOX_REGIONS.join(", ")}`,
});

const snapshotSchema = z.string().regex(SNAPSHOT_ID_RE, {
  error: "must be a snapshot id (snap_...)",
});

function rawEnv(env: Env, name: string): string | undefined {
  return env[name]?.trim() || undefined;
}

/** Whether nightly ClamAV snapshot refresh is switched on (default off). */
export function isClamavAutoRefreshEnabled(env: Env): boolean {
  return rawEnv(env, "SANDBOX_CLAMAV_AUTO_REFRESH") === "true";
}

/** Validate the environment settings needed to refresh the ClamAV snapshot. */
export function readClamavRefreshSettings(env: Env): ClamavRefreshSettings {
  const problems: string[] = [];
  const rawEnabled = rawEnv(env, "SANDBOX_CLAMAV_AUTO_REFRESH");
  if (rawEnabled === undefined) return { kind: "disabled" };
  const parsedEnabled = enabledSchema.safeParse(rawEnabled);
  if (!parsedEnabled.success) {
    problems.push(
      `SANDBOX_CLAMAV_AUTO_REFRESH ${parsedEnabled.error.issues[0]?.message ?? "is wrong"}`
    );
    return { kind: "invalid", problems };
  }
  if (!parsedEnabled.data) return { kind: "disabled" };

  const rawAppEnv = rawEnv(env, "APP_ENV");
  const appEnvParsed =
    rawAppEnv === undefined
      ? ({ success: true, data: "local" as const } as const)
      : z
          .enum(APP_ENVS, { error: `must be one of ${APP_ENVS.join(", ")}` })
          .safeParse(rawAppEnv);
  if (!appEnvParsed.success) {
    problems.push(
      `APP_ENV ${appEnvParsed.error.issues[0]?.message ?? "is wrong"}`
    );
    return { kind: "invalid", problems };
  }
  if (appEnvParsed.data !== "production") {
    return { kind: "not_production", appEnv: appEnvParsed.data };
  }

  const rawRegion = rawEnv(env, "SANDBOX_REGION");
  let region: SandboxRegion | undefined;
  if (rawRegion === undefined) {
    problems.push("SANDBOX_REGION is not set");
  } else {
    const parsedRegion = regionSchema.safeParse(rawRegion);
    if (parsedRegion.success) region = parsedRegion.data;
    else
      problems.push(
        `SANDBOX_REGION ${parsedRegion.error.issues[0]?.message ?? "is wrong"}`
      );
  }

  const rawFallback = rawEnv(env, "SANDBOX_CLAMAV_SNAPSHOT_ID");
  let fallbackSnapshotId: string | undefined;
  if (rawFallback !== undefined) {
    const parsedFallback = snapshotSchema.safeParse(rawFallback);
    if (parsedFallback.success) fallbackSnapshotId = parsedFallback.data;
    else
      problems.push(
        `SANDBOX_CLAMAV_SNAPSHOT_ID ${parsedFallback.error.issues[0]?.message ?? "is wrong"}`
      );
  }

  if (problems.length > 0 || !region) {
    return { kind: "invalid", problems };
  }
  return {
    kind: "ready",
    region,
    ...(fallbackSnapshotId ? { fallbackSnapshotId } : {}),
  };
}

/**
 * Look up the active ClamAV snapshot for `region`: returns the persisted
 * refreshed snapshot while it is within both its provider expiration and the
 * 48-hour signature max-age, otherwise falls back to `fallbackSnapshotId`.
 */
export async function resolveClamavSnapshot(
  db: AppDb,
  {
    region,
    fallbackSnapshotId,
    now,
  }: {
    region: SandboxRegion;
    fallbackSnapshotId?: string | null;
    now: Date;
  }
): Promise<string | null> {
  const [row] = await db
    .select({
      snapshotId: clamavSnapshot.snapshotId,
      refreshedAt: clamavSnapshot.refreshedAt,
      expiresAt: clamavSnapshot.expiresAt,
    })
    .from(clamavSnapshot)
    .where(eq(clamavSnapshot.region, region))
    .limit(1);
  if (row) {
    const ageMs = now.getTime() - row.refreshedAt.getTime();
    if (
      ageMs >= 0 &&
      ageMs < SIGNATURE_MAX_AGE_MS &&
      row.expiresAt.getTime() > now.getTime()
    ) {
      return row.snapshotId;
    }
  }
  return fallbackSnapshotId ?? null;
}

const defaultBuilderFactory: ClamavRefreshBuilderFactory = ({
  region,
  previousSnapshotId,
}) =>
  vercelSignaturesBuilder({
    region,
    ...(previousSnapshotId ? { previousSnapshotId } : {}),
    expirationMs: SNAPSHOT_EXPIRATION_MS,
    timeoutMs: REFRESH_TIMEOUT_MS,
  });

/**
 * Scheduled ClamAV snapshot refresh: skips when disabled or outside
 * production; refreshes before expiry when due, rebuilding from the base
 * image if the previous snapshot has already expired; reports failures
 * loudly on the final attempt and rethrows.
 */
export async function runScheduledClamavRefresh(
  deps: Pick<ScheduleDeps, "db" | "clock" | "errors">,
  job: ScheduleJob | undefined,
  {
    env,
    builder = defaultBuilderFactory,
  }: {
    env: Env;
    builder?: ClamavRefreshBuilderFactory;
  }
): Promise<void> {
  const attempt = { finalAttempt: job?.finalAttempt ?? true };
  const settings = readClamavRefreshSettings(env);
  if (settings.kind === "disabled" || settings.kind === "not_production") {
    return;
  }
  if (settings.kind === "invalid") {
    const error = new ClamavRefreshNotConfiguredError(settings.problems);
    if (attempt.finalAttempt) {
      deps.errors.report(error, {
        where: CLAMAV_REFRESH_JOB,
        tags: { job: CLAMAV_REFRESH_JOB },
        extra: { problems: settings.problems },
      });
    }
    throw error;
  }

  const now = deps.clock.now();
  const [existing] = await deps.db
    .select({
      snapshotId: clamavSnapshot.snapshotId,
      refreshedAt: clamavSnapshot.refreshedAt,
      expiresAt: clamavSnapshot.expiresAt,
    })
    .from(clamavSnapshot)
    .where(eq(clamavSnapshot.region, settings.region))
    .limit(1);

  if (
    existing &&
    now.getTime() - existing.refreshedAt.getTime() <
      CLAMAV_REFRESH_INTERVAL_MS &&
    existing.expiresAt.getTime() > now.getTime() + CLAMAV_REFRESH_INTERVAL_MS
  ) {
    return;
  }

  const previousSnapshotId =
    existing?.snapshotId ?? settings.fallbackSnapshotId;

  let refreshed: { snapshotId: string };
  try {
    try {
      refreshed = await refreshClamavSignatures(
        builder({
          region: settings.region,
          ...(previousSnapshotId ? { previousSnapshotId } : {}),
        })
      );
    } catch (error) {
      // If the previous snapshot has already expired or been deleted,
      // rebuild from the base image once before failing.
      if (
        previousSnapshotId &&
        error instanceof Error &&
        error.message === "ClamAV signatures refresh failed: start"
      ) {
        refreshed = await refreshClamavSignatures(
          builder({ region: settings.region })
        );
      } else {
        throw error;
      }
    }
  } catch (error) {
    if (attempt.finalAttempt) {
      deps.errors.report(error, {
        where: CLAMAV_REFRESH_JOB,
        tags: { job: CLAMAV_REFRESH_JOB },
      });
    }
    throw error;
  }

  const savedAt = deps.clock.now();
  const expiresAt = new Date(savedAt.getTime() + SNAPSHOT_EXPIRATION_MS);
  await deps.db
    .insert(clamavSnapshot)
    .values({
      region: settings.region,
      snapshotId: refreshed.snapshotId,
      refreshedAt: savedAt,
      expiresAt,
      updatedAt: savedAt,
    })
    .onConflictDoUpdate({
      target: clamavSnapshot.region,
      set: {
        snapshotId: refreshed.snapshotId,
        refreshedAt: savedAt,
        expiresAt,
        updatedAt: savedAt,
      },
    });
}
