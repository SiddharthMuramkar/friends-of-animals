import { recurringExpirySchedule } from "../modules/donations/recurring/cancel";
// Schedule registry: the independently callable jobs, for manual runs and
// unit-test tests. Production registers no per-job timing and polls no
// schedule queue. nightly.ts records the enabled jobs as
// bounded durable Outbox steps, on a single managed nightly schedule;
// compare its disposition to this registry when changing either.

// Loads under plain Node (the worker): no "server-only", no Next imports.

import { essayPdfBackfillSchedule } from "../modules/files/backfill-essay-pdfs";
import { offsiteCopySchedule } from "../modules/offsite-copy/schedule";
import { reconcileLedgerSchedule } from "../modules/ledger/backfill";
import { expireFinanceRequestsSchedule } from "../modules/ledger/approvals";
import { retentionSweepSchedule } from "../modules/privacy/schedule";
import { expireDonationsSchedule } from "../modules/donations/expire";
import { flagOverdueSchedule } from "../modules/privacy/requests/overdue";
import { remindersSyncSchedule } from "../modules/reminders/schedule";
import type { ErrorReporter } from "../ports/errors";
import type { OutboxDeps } from "./handlers";

/** What a scheduled run gets: the relay's deps plus error reporting. */
export type ScheduleDeps = OutboxDeps & { errors: ErrorReporter };

/** What a manual or test caller says about this attempt at a run. */
export type ScheduleJob = {
  /** No retry follows if this attempt fails: report the failure now. */
  finalAttempt: boolean;
};

export type ScheduleDefinition = {
  /** Former schedule name: lower case, digits, "_" and "." only. */
  name: string;
  /** `job` is absent when the caller can't tell (a test, a manual run). */
  run(deps: ScheduleDeps, job?: ScheduleJob): Promise<void>;
};

export const SCHEDULES: readonly ScheduleDefinition[] = [
  offsiteCopySchedule,
  essayPdfBackfillSchedule,
  reconcileLedgerSchedule,
  expireFinanceRequestsSchedule,
  retentionSweepSchedule,
  expireDonationsSchedule,
  recurringExpirySchedule,
  flagOverdueSchedule,
  remindersSyncSchedule,
];

const NAME = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/;

/** Legacy registry validation; empty when fine. */
export function scheduleProblems(
  schedules: readonly ScheduleDefinition[]
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { name } of schedules) {
    if (!NAME.test(name)) {
      problems.push(
        `"${name}" is not a schedule name (lower case, digits, "_" and "." only)`
      );
    }
    if (seen.has(name)) problems.push(`${name} is declared more than once`);
    seen.add(name);
  }
  return problems;
}
