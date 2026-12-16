// Off-site copy scheduled job (R2 to B2), gated by OFFSITE_COPY_ENABLED
// (default off). When enabled in production, nightly schedules
// `nightly.offsite_copy`; missing settings fail with
// OffsiteCopyNotConfiguredError rather than skipping silently.
//
// Plain Node: no "server-only", no "@/env", so the worker can import it.

import type { CopyBucket } from "../../ports/copy-bucket";
import { s3CopyBucket, type S3BucketConfig } from "../../ports/copy-bucket-s3";
import type {
  ScheduleDefinition,
  ScheduleDeps,
  ScheduleJob,
} from "../../outbox/schedules";
import { readOffsiteSettings } from "./config";
import {
  OffsiteCopyIncompleteError,
  OffsiteCopyNotConfiguredError,
} from "./errors";
import { OFFSITE_COPY_JOB, runOffsiteCopy } from "./run-copy";

export type OffsiteBucketConnector = (settings: {
  r2: S3BucketConfig;
  b2: S3BucketConfig;
}) => {
  source: CopyBucket;
  target: CopyBucket;
};

/** R2 and B2 through the S3 API. */
const connectS3: OffsiteBucketConnector = ({ r2, b2 }) => ({
  source: s3CopyBucket(r2),
  target: s3CopyBucket(b2),
});

/**
 * One scheduled run: nothing when OFFSITE_COPY_ENABLED is off or outside
 * production; when enabled in production, the copy with the buckets `env`
 * names, or a failure naming each missing or wrong setting. Without `job`
 * (the caller gave no attempt details) the attempt counts as the final one,
 * so a failure is reported rather than lost.
 */
export async function runScheduledOffsiteCopy(
  deps: ScheduleDeps,
  job: ScheduleJob | undefined,
  {
    env,
    connect = connectS3,
  }: {
    env: Record<string, string | undefined>;
    connect?: OffsiteBucketConnector;
  }
): Promise<void> {
  const attempt = { finalAttempt: job?.finalAttempt ?? true };
  const settings = readOffsiteSettings(env);
  if (settings.kind === "disabled" || settings.kind === "not_production") {
    return;
  }
  if (settings.kind === "invalid") {
    const error = new OffsiteCopyNotConfiguredError(settings.problems);
    if (attempt.finalAttempt) {
      deps.errors.report(error, {
        where: OFFSITE_COPY_JOB,
        tags: { job: OFFSITE_COPY_JOB },
        extra: { problems: settings.problems },
      });
    }
    throw error;
  }
  try {
    await runOffsiteCopy(
      {
        db: deps.db,
        clock: deps.clock,
        errors: deps.errors,
        ...connect({ r2: settings.r2, b2: settings.b2 }),
        config: settings.config,
      },
      attempt
    );
  } catch (error) {
    // An incomplete run has reported itself. Anything else (a database
    // error, a listing naming a key twice) would otherwise leave the
    // copy going stale without anyone told.
    if (
      attempt.finalAttempt &&
      !(error instanceof OffsiteCopyIncompleteError)
    ) {
      deps.errors.report(error, {
        where: OFFSITE_COPY_JOB,
        tags: { job: OFFSITE_COPY_JOB },
      });
    }
    throw error;
  }
}

export const offsiteCopySchedule: ScheduleDefinition = {
  name: OFFSITE_COPY_JOB,
  // Controlled by OFFSITE_COPY_ENABLED (default off). The copy stops
  // starting new objects after two hours (RUN_BUDGET_MS); on Vercel's
  // default outbox consumer (maxDuration = 180s), large runs resume
  // idempotently on retry via the offsite_copy manifest.
  run: (deps, job) => runScheduledOffsiteCopy(deps, job, { env: process.env }),
};
