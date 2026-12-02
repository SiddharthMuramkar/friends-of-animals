// Manual full reminder repair (#84). Production runs the same planning
// logic in bounded Outbox pages nightly (or after a setting change).
// The historic schedule metadata remains for the disposition test.

// Plain Node: no "server-only", no "@/env", so the worker can import it.

import type { Actor } from "../../actor";
import type { ScheduleDefinition } from "../../outbox/schedules";
import { syncReminders } from "./schedule-reminders";

export const REMINDERS_SYNC_JOB = "reminders.sync";

const WORKER: Actor = { kind: "system", process: "worker" };

export const remindersSyncSchedule: ScheduleDefinition = {
  name: REMINDERS_SYNC_JOB,
  cron: "5 * * * *",
  tz: "Asia/Kolkata",
  retryLimit: 2,
  retryDelay: 5 * 60,
  expireInSeconds: 15 * 60,
  async run(deps, job) {
    try {
      await syncReminders({
        db: deps.db,
        clock: deps.clock,
        settings: deps.settings,
        actor: WORKER,
      });
    } catch (error) {
      // Without `job` (a manual run) the attempt counts as the final one.
      if (job?.finalAttempt ?? true) {
        deps.errors.report(error, {
          where: REMINDERS_SYNC_JOB,
          tags: { job: REMINDERS_SYNC_JOB },
        });
      }
      throw error;
    }
  },
};
