// Only the real scheduled run has a durable nightly.started audit marker.
// Observations happen as a consequence of normal Delivery work, never from
// an independent health poll. Operational notifications cannot fail work.
import { and, eq, inArray, sql } from "drizzle-orm";

import { recordAudit } from "../audit/record";
import type { DbWithClock } from "../db/app-db";
import { auditLog, outbox } from "../db/schema";
import type { OutboxRow } from "../db/schema";
import {
  ALL_NIGHTLY_JOBS,
  NIGHTLY_JOBS,
  scheduledDeliveryPolicy,
} from "./nightly-policy";

export type NightlyCheckIn = (
  runId: string,
  status: "in_progress" | "ok" | "error"
) => void;

export async function nightlyRunStatus(
  deps: Pick<DbWithClock, "db">,
  runId: string
): Promise<"missing" | "running" | "failed" | "complete"> {
  // Group in Postgres instead of fetching one row for each bounded page
  // on every settlement. Seven jobs × three statuses is at most 21 rows.
  const rows = await deps.db
    .select({ status: outbox.status, handler: outbox.handler })
    .from(outbox)
    .where(
      and(
        eq(outbox.aggregateType, "nightly_run"),
        eq(outbox.aggregateId, runId),
        inArray(outbox.handler, ALL_NIGHTLY_JOBS)
      )
    )
    .groupBy(outbox.status, outbox.handler);
  if (!NIGHTLY_JOBS.every((job) => rows.some(({ handler }) => handler === job)))
    return "missing";
  if (rows.some(({ status }) => status === "pending")) return "running";
  if (rows.some(({ status }) => status === "failed")) return "failed";
  return "complete";
}

/** Serialize markers across concurrent queue invocations. A duplicate
 * delivery or a reminder replan is not a second scheduled Cron run. */
export async function observeNightly(
  deps: DbWithClock,
  row: Pick<OutboxRow, "aggregateId" | "aggregateType" | "handler">,
  monitor: NightlyCheckIn | undefined,
  phase: "start" | "end"
): Promise<void> {
  if (
    !monitor ||
    row.aggregateType !== "nightly_run" ||
    !scheduledDeliveryPolicy(row.handler)
  )
    return;
  try {
    const runId = row.aggregateId;
    const status = await deps.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${runId}, 0))`
      );
      const markers = await tx
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, "nightly_run"),
            eq(auditLog.entityId, runId)
          )
        );
      const has = (action: string) => markers.some((m) => m.action === action);
      if (!has("nightly.started") || has("nightly.monitor_finished")) return;
      const action =
        phase === "start"
          ? "nightly.monitor_started"
          : "nightly.monitor_finished";
      if (has(action)) return;
      let checkIn: "in_progress" | "ok" | "error" = "in_progress";
      if (phase === "end") {
        const result = await nightlyRunStatus({ db: tx }, runId);
        if (result !== "complete" && result !== "failed") return;
        checkIn = result === "complete" ? "ok" : "error";
      }
      await recordAudit(
        tx,
        { clock: deps.clock, actor: { kind: "system", process: "worker" } },
        {
          action,
          entity: { type: "nightly_run", id: runId },
          before: null,
          after: { status: checkIn },
          actorRole: null,
        }
      );
      return checkIn;
    });
    if (status) monitor(runId, status);
  } catch {
    // A failed collector/monitor observation must not turn delivered work
    // into a retry. Sentry detects the missed/overdue check-in separately.
  }
}
