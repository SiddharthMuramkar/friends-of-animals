// The single 03:30 IST scheduled wake-up records the seven routine
// maintenance jobs once. The same Outbox relay handles their durable
// steps and finds any delivery whose previous signal was lost, including
// a future delayed one. A retry of the scheduler does not restart jobs.
import { and, eq, sql } from "drizzle-orm";

import { auditLog, outbox } from "../db/schema";
import { recordAudit } from "../audit/record";
import type { OutboxDeps } from "./handlers";
import { emitNightlyStep, scheduledId } from "./nightly-jobs";
import { NIGHTLY_JOBS } from "./nightly-policy";
import { signalNextDelivery } from "./relay";
import type { Wakeup } from "./wake";

export const NIGHTLY_SCHEDULE_DISPOSITION = {
  offsite_copy: "disabled",
  "files.backfill_essay_pdfs": "disabled",
  "ledger.reconcile_payments": "nightly.ledger_reconcile",
  "ledger.expire_approvals": "nightly.ledger_expire_approvals",
  "privacy.retention_sweep": "nightly.privacy_retention",
  "donations.expire_pending": "nightly.donations_expire",
  "donations.expire_abandoned_recurring": "nightly.recurring_expire",
  "privacy.flag_overdue": "nightly.privacy_overdue",
  "reminders.sync": "nightly.reminders_sync",
} as const;

const DAY = 24 * 60 * 60 * 1000;

function occurrenceOf(occurrence: string): Date {
  // 03:30 IST is 22:00 UTC on the previous day. Normalize jittered
  // schedule occurrences to the same slot, not the time delivered.
  const time = new Date(occurrence).getTime();
  if (!Number.isFinite(time)) throw new Error("Invalid nightly occurrence");
  const offset = 22 * 60 * 60 * 1000;
  return new Date(Math.floor((time - offset) / DAY) * DAY + offset);
}

export function nightlyRunId(occurrence: string): string {
  const slot = occurrenceOf(occurrence).toISOString();
  return scheduledId(slot, slot);
}

export async function runNightly(
  deps: OutboxDeps,
  occurrence: string,
  wake: Wakeup
): Promise<void> {
  const slot = occurrenceOf(occurrence);
  const stamp = slot.toISOString();
  const runId = nightlyRunId(occurrence);
  // An occurrence and all of its initial job steps either exist together
  // or do not exist at all. If enqueue fails afterwards the callback
  // retries without creating more steps.
  await deps.db.transaction(async (tx) => {
    // The audit marker survives normal dispatched Outbox retention. A late
    // replay of the same schedule cannot recreate already-retired jobs.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${runId}, 0))`
    );
    const [started] = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "nightly_run"),
          eq(auditLog.entityId, runId),
          eq(auditLog.action, "nightly.started")
        )
      )
      .limit(1);
    if (started) return;
    for (const job of NIGHTLY_JOBS) {
      await emitNightlyStep(
        deps,
        tx,
        job,
        scheduledId(stamp, runId + ":" + job),
        {
          occurrence: stamp,
          runId,
          phase: 0,
        },
        slot
      );
    }
    await recordAudit(
      tx,
      { clock: deps.clock, actor: { kind: "system", process: "worker" } },
      {
        action: "nightly.started",
        entity: { type: "nightly_run", id: runId },
        before: null,
        after: { scheduledAt: stamp },
        actorRole: null,
      }
    );
  });
  await signalNextDelivery(deps, wake);
}

/** Status of the actual durable maintenance jobs, not merely acceptance
 * of the schedule wake-up. Monitoring can use this after a Drain. */
export async function nightlyStatus(
  deps: Pick<OutboxDeps, "db">,
  occurrence: string
): Promise<"missing" | "running" | "failed" | "complete"> {
  const rows = await deps.db
    .select({
      status: outbox.status,
      handler: outbox.handler,
    })
    .from(outbox)
    .where(eq(outbox.aggregateId, nightlyRunId(occurrence)));
  if (rows.length === 0) return "missing";
  if (rows.some(({ status }) => status === "pending")) return "running";
  if (rows.some(({ status }) => status === "failed")) return "failed";
  return NIGHTLY_JOBS.every((job) =>
    rows.some(({ handler }) => handler === job)
  )
    ? "complete"
    : "missing";
}
