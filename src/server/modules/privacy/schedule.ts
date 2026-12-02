// Manual retention sweep (#114). Production runs the sweep's bounded
// durable Outbox pages nightly; the historical metadata stays here for
// manual runs and the disposition test.

// Plain Node: no "server-only", no "@/env", so the worker can import it.

import type { Actor } from "../../actor";
import type { ScheduleDefinition } from "../../outbox/schedules";
import { runRetentionSweep, SWEEP_EXPIRY_SECONDS } from "./sweep";

export const RETENTION_SWEEP_JOB = "privacy.retention_sweep";

const WORKER: Actor = { kind: "system", process: "worker" };

export const retentionSweepSchedule: ScheduleDefinition = {
  name: RETENTION_SWEEP_JOB,
  cron: "15 2 * * *",
  tz: "Asia/Kolkata",
  retryLimit: 2,
  retryDelay: 15 * 60,
  retryBackoff: true,
  expireInSeconds: SWEEP_EXPIRY_SECONDS,
  async run(deps, job) {
    try {
      await runRetentionSweep({
        db: deps.db,
        clock: deps.clock,
        settings: deps.settings,
        storage: deps.storage,
        blindIndex: deps.blindIndex,
        cipher: deps.cipher,
        actor: WORKER,
      });
    } catch (error) {
      // Without `job` (a manual run) the attempt counts as the final one.
      if (job?.finalAttempt ?? true) {
        deps.errors.report(error, {
          where: RETENTION_SWEEP_JOB,
          tags: { job: RETENTION_SWEEP_JOB },
        });
      }
      throw error;
    }
  },
};
