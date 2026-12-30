// Each nightly job advances through bounded durable Outbox steps. A retry
// can repeat its current step but can only record one successor. No job
// state or cursor ever goes into a Queue message.
import { createHash } from "node:crypto";

import type { AppDb } from "../db/app-db";
import { uuidv7 } from "../ids";
import { forgetOldChats } from "../modules/assistant/chat";
import {
  keyDateScheduled,
  overdueSoloJudging,
} from "../modules/competitions/status-jobs";
import { expirePendingDonationsPage } from "../modules/donations/expire";
import { expireAbandonedRecurringDonationsPage } from "../modules/donations/recurring/cancel";
import { expireFinanceRequestsPage } from "../modules/ledger/approvals";
import { backfillLedgerPage } from "../modules/ledger/backfill";
import { runScheduledOffsiteCopy } from "../modules/offsite-copy/schedule";
import { runScheduledClamavRefresh } from "../modules/files/clamav-refresh";
import { flagOverduePrivacyRequests } from "../modules/privacy/requests/overdue";
import { runWorkOSIdentityRetention } from "../modules/privacy/workos-identity-retention";
import { runScheduledRetentionPage } from "../modules/privacy/sweep";
import { syncRemindersPage } from "../modules/reminders/schedule-reminders";
import { silentErrorReporter } from "../ports/errors";
import { emitOnce } from "./emit";
import type { Delivery, OutboxDeps } from "./handlers";
import type { NightlyPayload } from "./nightly-payload";
import { SCHEDULED_DELIVERY_POLICIES, type NightlyJob } from "./nightly-policy";

const WORKER = { kind: "system", process: "worker" } as const;

/** Use a deterministic UUIDv7 with the occurrence's time and the step's
 * identity. Duplicate scheduler signals and post-commit crashes cannot
 * create another Delivery for an already saved step. */
export function scheduledId(occurrence: string, identity: string): string {
  return uuidv7(new Date(occurrence), () =>
    createHash("sha256")
      .update("foa/nightly/v1:")
      .update(identity)
      .digest()
      .subarray(0, 10)
  );
}

export function emitNightlyStep(
  deps: Pick<OutboxDeps, "clock">,
  db: AppDb,
  job: NightlyJob,
  eventId: string,
  payload: NightlyPayload,
  availableAt?: Date
) {
  return emitOnce(
    db,
    deps.clock,
    {
      type: job,
      aggregate: { type: "nightly_run", id: payload.runId },
      payload,
    },
    eventId,
    availableAt ? { availableAt } : {}
  );
}

/** A future or stale wake-up rechecks due work in the regular relay. */
export async function runNightlyStep(
  deps: OutboxDeps,
  delivery: Delivery<NightlyJob>
) {
  const { payload, eventType, eventId } = delivery;
  const ctx = {
    ...deps,
    actor: WORKER,
    errors: deps.errors ?? silentErrorReporter,
  };
  const successorEventId = scheduledId(payload.occurrence, eventId + ":next");
  const next = (
    db: AppDb,
    cursor: Omit<NightlyPayload, "occurrence" | "runId" | "offsetKey">
  ) =>
    emitNightlyStep(deps, db, eventType, successorEventId, {
      occurrence: payload.occurrence,
      runId: payload.runId,
      offsetKey: payload.offsetKey,
      ...cursor,
    });

  const page = { phase: payload.phase, after: payload.after, limit: 10 };
  switch (eventType) {
    case "nightly.ledger_reconcile": {
      const result = await backfillLedgerPage(ctx, page);
      if (result.next) await next(deps.db, result.next);
      return;
    }
    case "nightly.ledger_expire_approvals": {
      const result = await expireFinanceRequestsPage(ctx, page);
      if (result.next) await next(deps.db, { phase: 0, after: result.next });
      return;
    }
    case "nightly.privacy_retention":
      // Not a retention rule that staff switch on: always, and first.
      try {
        await forgetOldChats(deps.db, deps.clock.now());
      } catch (error) {
        ctx.errors.report(error, { where: "forgetOldChats" });
      }
      await runScheduledRetentionPage(
        ctx,
        { ...payload, eventId, successorEventId },
        next
      );
      return;
    case "nightly.workos_identity_retention":
      await runWorkOSIdentityRetention(ctx, { ...payload, eventId }, next);
      return;
    case "nightly.donations_expire": {
      // Provider I/O can be much slower than DB-only jobs.
      await expirePendingDonationsPage(ctx, payload.after, 1, (after) =>
        next(deps.db, { phase: 0, after })
      );
      return;
    }
    case "nightly.recurring_expire": {
      await expireAbandonedRecurringDonationsPage(
        ctx,
        payload.after,
        1,
        (after) => next(deps.db, { phase: 0, after })
      );
      return;
    }
    case "nightly.privacy_overdue":
      await flagOverduePrivacyRequests(ctx);
      return;
    case "nightly.reminders_sync": {
      await syncRemindersPage(
        ctx,
        { ...page, offsetKey: payload.offsetKey },
        (cursor) => next(deps.db, cursor)
      );
      return;
    }
    case "nightly.solo_judging_recovery": {
      await deps.db.transaction(async (tx) => {
        const rows = await overdueSoloJudging(
          tx,
          new Date(payload.occurrence),
          page
        );
        for (const { id, dueAt } of rows) {
          await emitOnce(
            tx,
            deps.clock,
            keyDateScheduled(id, { kind: "submissions_close", dueAt }),
            scheduledId(payload.occurrence, payload.runId + ":solo:" + id)
          );
        }
        const last = rows.at(-1);
        if (last && rows.length === page.limit) {
          await next(tx, { phase: 0, after: last.id });
        }
      });
      return;
    }
    case "nightly.offsite_copy": {
      const rawEnv = deps.offsiteCopy?.env ?? process.env;
      const env =
        rawEnv.APP_ENV !== undefined
          ? rawEnv
          : { ...rawEnv, APP_ENV: deps.appEnv };
      await runScheduledOffsiteCopy(
        ctx,
        {
          finalAttempt:
            delivery.attempt >=
            SCHEDULED_DELIVERY_POLICIES["nightly.offsite_copy"].maxAttempts,
        },
        {
          env,
          ...(deps.offsiteCopy?.connect
            ? { connect: deps.offsiteCopy.connect }
            : {}),
        }
      );
      return;
    }
    case "nightly.clamav_refresh": {
      const rawEnv = deps.clamavRefresh?.env ?? process.env;
      const env =
        rawEnv.APP_ENV !== undefined
          ? rawEnv
          : { ...rawEnv, APP_ENV: deps.appEnv };
      await runScheduledClamavRefresh(
        ctx,
        {
          finalAttempt:
            delivery.attempt >=
            SCHEDULED_DELIVERY_POLICIES["nightly.clamav_refresh"].maxAttempts,
        },
        {
          env,
          ...(deps.clamavRefresh?.builder
            ? { builder: deps.clamavRefresh.builder }
            : {}),
        }
      );
      return;
    }
  }
}
