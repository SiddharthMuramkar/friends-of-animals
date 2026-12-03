// The retention sweep (#114): one engine over the policy registry
// (./policies). For each swept policy it reads the period (the policy's
// setting, or the module's own date), takes the rows past it in batches,
// skips any whose subject is under a legal hold or still inside a
// statutory floor, and deletes or anonymises the rest. Every completed run
// or preview writes an aggregate audit with counts per policy only. Nightly
// dry runs also checkpoint non-zero page counts in count-only audit entries.
//
//   runScheduledRetentionPage() → one durable nightly slice (system only)
//   runRetentionSweep()          → full manual sweep (system only)
//   previewRetentionSweep()      → what a run would do now (super admin)
//
// Until a super admin turns on `retention.enforce`, a run only counts: a
// dry run, still audited, so FOA sees what would go before anything does.
//
// Loads under plain Node: relative imports only, no "server-only".

import { and, eq, inArray, lt, sql, type SQL } from "drizzle-orm";

import { authorize } from "../../access/can";
import type { Action } from "../../access/policies";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import { auditLog, outbox, retentionRunProgress } from "../../db/schema";
import { uuidv7 } from "../../ids";
import type { UseCaseContext } from "../../use-cases";
import {
  RETENTION_PERIODS,
  retentionSettingKey,
  type RetentionPeriod,
} from "./domain/periods";
import {
  planRetention,
  retentionRunSummary,
  type PolicyCounts,
  type RetentionRunSummary,
} from "./domain/retention-plan";
import { readSetting } from "../settings/read";
import { activeLegalHolds, lockRetentionHolds } from "./holds";
import { SWEPT_POLICIES, type RetentionPolicy } from "./policies";
import type { CandidateCursor } from "./policies/types";

/** What the sweep uses, including the Files storage port. */
export type SweepContext = Pick<
  UseCaseContext,
  "db" | "clock" | "settings" | "storage" | "cipher" | "blindIndex" | "actor"
>;

/** Rows a policy handles per transaction. */
export const SWEEP_BATCH = 500;
/** The scheduled job's existing expiry and the age for recovering its progress. */
export const SWEEP_EXPIRY_SECONDS = 2 * 60 * 60;

const DAY_MS = 24 * 60 * 60 * 1000;

const ZERO: PolicyCounts = {
  deleted: 0,
  anonymised: 0,
  held: 0,
  retainedByFloor: 0,
};

type RetentionRun = RetentionRunSummary & { id: string };

function add(total: PolicyCounts, more: PolicyCounts): PolicyCounts {
  return {
    deleted: total.deleted + more.deleted,
    anonymised: total.anonymised + more.anonymised,
    held: total.held + more.held,
    retainedByFloor: total.retainedByFloor + more.retainedByFloor,
  };
}

/** The effective period and floor, read before opening the batch. */
async function periodOf(ctx: SweepContext, policy: RetentionPolicy) {
  if (policy.period.kind === "fixed") return { days: 0, floor: undefined };
  if (policy.period.kind === "calendar") {
    return {
      days: 0,
      floor: undefined,
      months: await ctx.settings.get(policy.period.settingKey),
    };
  }
  const { key } = policy.period;
  const period: RetentionPeriod = RETENTION_PERIODS[key];
  return {
    days: await ctx.settings.get(retentionSettingKey(key)),
    floor: period.floor,
  };
}

async function checkpointPolicy(
  ctx: SweepContext,
  tx: AppDb,
  run: RetentionRun,
  key: string,
  counts: PolicyCounts
) {
  const [checkpoint] = await tx
    .update(retentionRunProgress)
    .set({
      updatedAt: ctx.clock.now(),
      policies: { ...run.policies, [key]: counts },
    })
    .where(eq(retentionRunProgress.id, run.id))
    .returning({ id: retentionRunProgress.id });
  if (!checkpoint) throw new Error("Retention run already finalised");
}

/** Each object's row and count commit together, independent of the next object. */
async function finishDeletions(
  ctx: SweepContext,
  run: RetentionRun,
  key: string,
  ids: readonly string[],
  finishDeletion: NonNullable<RetentionPolicy["finishDeletion"]>
) {
  for (const id of ids) {
    run.policies[key] = await ctx.db.transaction(async (tx) => {
      await lockRetentionHolds(tx);
      const [checkpoint] = await tx
        .select({ id: retentionRunProgress.id })
        .from(retentionRunProgress)
        .where(eq(retentionRunProgress.id, run.id))
        .for("update");
      // A later run can finalise a stale checkpoint. Check before storage I/O.
      if (!checkpoint) throw new Error("Retention run already finalised");
      const counts = run.policies[key] ?? ZERO;
      const result = await finishDeletion(tx, id, ctx.storage);
      if (result === "skipped") return counts;
      const updated = { ...counts, [result]: counts[result] + 1 };
      await checkpointPolicy(ctx, tx, run, key, updated);
      return updated;
    });
  }
}

/** A batch applies its plan or stages object purges under the legal-hold lock. */
async function sweepPolicy(
  ctx: SweepContext,
  policy: RetentionPolicy,
  now: Date,
  run: RetentionRun
): Promise<void> {
  const { days, floor, months } = await periodOf(ctx, policy);
  const cutoff = new Date(now.getTime() - days * DAY_MS);
  const finishDeletion = policy.finishDeletion;
  let after: CandidateCursor | null = null;
  for (;;) {
    const batch: {
      next: CandidateCursor | null;
      counts: PolicyCounts;
      pending: string[];
    } = await ctx.db.transaction(async (tx: AppDb) => {
      await lockRetentionHolds(tx);
      const { candidates, next } = await policy.candidates(tx, {
        now,
        cutoff,
        months,
        after,
        limit: SWEEP_BATCH,
        blindIndex: ctx.blindIndex,
        cipher: ctx.cipher,
      });
      const plan = planRetention({
        now,
        policy: { key: policy.key, action: policy.action, days, floor },
        candidates,
        holds: await activeLegalHolds(tx),
      });
      const staging = !run.dryRun && finishDeletion !== undefined;
      const counts = add(
        run.policies[policy.key] ?? ZERO,
        staging ? { ...plan.counts, deleted: 0 } : plan.counts
      );
      if (!run.dryRun) {
        await checkpointPolicy(ctx, tx, run, policy.key, counts);
        await policy.apply(tx, plan.apply, candidates);
      }
      return { next, counts, pending: staging ? plan.apply : [] };
    });
    run.policies[policy.key] = batch.counts;
    if (finishDeletion) {
      await finishDeletions(
        ctx,
        run,
        policy.key,
        batch.pending,
        finishDeletion
      );
    }
    if (batch.next === null) return;
    after = batch.next;
  }
}

/** A checkpoint either exists or has exactly one immutable audit row. */
async function auditProgressInTransaction(
  ctx: SweepContext,
  tx: AppDb,
  finished: SQL,
  outcome?: "abandoned"
): Promise<void> {
  const runs = await tx
    .delete(retentionRunProgress)
    .where(finished)
    .returning();
  for (const { id, actorProcess, policies } of runs) {
    await recordAudit(
      tx,
      { clock: ctx.clock, actor: { kind: "system", process: actorProcess } },
      {
        action: "privacy.retention_run",
        entity: { type: "retention_run", id },
        before: null,
        after: retentionRunSummary({ dryRun: false, policies, outcome }),
        actorRole: null,
      }
    );
  }
}

async function auditProgress(
  ctx: SweepContext,
  finished: SQL,
  outcome?: "abandoned"
): Promise<void> {
  await ctx.db.transaction((tx) =>
    auditProgressInTransaction(ctx, tx, finished, outcome)
  );
}

/** Every policy in order, auditing committed counts even if a later batch fails. */
async function sweep(
  ctx: SweepContext,
  action: Action,
  dryRunAsked: boolean
): Promise<RetentionRunSummary> {
  const { role: actorRole } = await authorize(ctx, action);
  const dryRun = dryRunAsked || !(await ctx.settings.get("retention.enforce"));
  const now = ctx.clock.now();
  const run: RetentionRun = { id: uuidv7(now), dryRun, policies: {} };
  if (ctx.actor.kind === "system") {
    // A crash or an unavailable database can prevent the previous attempt
    // from finalising. Recover it once it has stopped making progress.
    const staleBefore = new Date(now.getTime() - SWEEP_EXPIRY_SECONDS * 1000);
    await auditProgress(
      ctx,
      lt(retentionRunProgress.updatedAt, staleBefore),
      "abandoned"
    );
    if (!dryRun) {
      await ctx.db.insert(retentionRunProgress).values({
        id: run.id,
        actorProcess: ctx.actor.process,
        updatedAt: now,
        policies: {},
      });
    }
  }
  try {
    for (const policy of SWEPT_POLICIES)
      await sweepPolicy(ctx, policy, now, run);
  } finally {
    if (dryRun) {
      await recordAudit(
        ctx.db,
        ctx,
        {
          action: "privacy.retention_run",
          entity: { type: "retention_run", id: run.id },
          before: null,
          after: retentionRunSummary(run),
          actorRole,
        },
        { withoutRequestMeta: true }
      );
    } else {
      await auditProgress(ctx, eq(retentionRunProgress.id, run.id));
    }
  }
  return retentionRunSummary(run);
}

/**
 * Deletes and anonymises every record past its retention, unless a legal
 * hold or a statutory floor keeps it; only counts while retention is off.
 * The full manual sweep (system only); nightly work uses bounded slices.
 */
export function runRetentionSweep(
  ctx: SweepContext
): Promise<RetentionRunSummary> {
  return sweep(ctx, "privacy.sweep.run", false);
}

/** What a run would delete, anonymise and keep now; changes nothing. */
export function previewRetentionSweep(
  ctx: SweepContext
): Promise<RetentionRunSummary> {
  return sweep(ctx, "privacy.sweep.preview", true);
}

/** State of a bounded nightly slice, persisted only in its Outbox Delivery.
 * The provider's queue messages contain neither these cursors nor file IDs. */
export type ScheduledRetentionCursor = {
  phase: number;
  after?: string;
  anchor?: string;
  purgeId?: string;
  dryRun?: boolean;
};

type ScheduledRetentionInput = ScheduledRetentionCursor & {
  runId: string;
  eventId: string;
  successorEventId: string;
};

const DRY_RUN_PAGE_ACTION = "privacy.retention_page_counted";

/** Count-only, immutable page checkpoints for scheduled dry runs (no mutation
 * or deletion); the final aggregate audit still describes one whole run.
 * An interrupted run retains its partial page counts, not a misleading total. */
async function recordDryRunPage(
  ctx: SweepContext,
  tx: AppDb,
  runId: string,
  policy: string,
  counts: PolicyCounts
) {
  // A zero count has nothing to checkpoint; avoid a page-audit row for
  // every empty policy on otherwise idle days.
  if (Object.values(counts).every((count) => count === 0)) return;
  await recordAudit(tx, ctx, {
    action: DRY_RUN_PAGE_ACTION,
    entity: { type: "retention_run", id: runId },
    before: null,
    after: retentionRunSummary({
      dryRun: true,
      policies: { [policy]: counts },
    }),
    actorRole: null,
  });
}

async function auditDryRun(ctx: SweepContext, tx: AppDb, runId: string) {
  // Sum the durable checkpoints in Postgres. The result is bounded by the
  // number of policies, even for a run with many pages.
  const totals = await tx
    .select({
      key: sql<string>`p.key`,
      deleted: sql<number>`sum((p.counts->>'deleted')::bigint)`.mapWith(Number),
      anonymised: sql<number>`sum((p.counts->>'anonymised')::bigint)`.mapWith(
        Number
      ),
      held: sql<number>`sum((p.counts->>'held')::bigint)`.mapWith(Number),
      retainedByFloor:
        sql<number>`sum((p.counts->>'retainedByFloor')::bigint)`.mapWith(
          Number
        ),
    })
    .from(
      sql`${auditLog} CROSS JOIN LATERAL jsonb_each(${auditLog.after}->'policies') AS p(key, counts)`
    )
    .where(
      and(
        eq(auditLog.action, DRY_RUN_PAGE_ACTION),
        eq(auditLog.entityId, runId),
        eq(auditLog.entityType, "retention_run")
      )
    )
    .groupBy(sql`p.key`);
  const byPolicy = new Map(totals.map(({ key, ...counts }) => [key, counts]));
  await recordAudit(tx, ctx, {
    action: "privacy.retention_run",
    entity: { type: "retention_run", id: runId },
    before: null,
    after: retentionRunSummary({
      dryRun: true,
      policies: Object.fromEntries(
        SWEPT_POLICIES.map(({ key }) => [key, byPolicy.get(key) ?? ZERO])
      ),
    }),
    actorRole: null,
  });
}

/**
 * The on-demand worker's retention sweep. One transaction handles at most
 * one candidate page, or completes one previously staged object purge.
 * The page's effects, counts and successor commit together. The legal-hold
 * lock also serialises concurrent deliveries, including a replay after the
 * earlier claim committed but could not settle its Outbox row.
 */
export async function runScheduledRetentionPage(
  ctx: SweepContext,
  input: ScheduledRetentionInput,
  saveNext: (tx: AppDb, next: ScheduledRetentionCursor) => Promise<void>
): Promise<void> {
  await authorize(ctx, "privacy.sweep.run");
  if (ctx.actor.kind !== "system")
    throw new Error("Retention requires system actor");

  const { runId, phase, purgeId } = input;
  const policy = SWEPT_POLICIES[phase];
  if (!policy) throw new Error("Unknown retention phase");
  const now = ctx.clock.now();
  const { days, floor, months } = await periodOf(ctx, policy);
  const cutoff = new Date(now.getTime() - days * DAY_MS);
  const after = input.after
    ? {
        id: input.after,
        ...(input.anchor !== undefined ? { anchor: input.anchor } : {}),
      }
    : null;

  const abandoned = await ctx.db.transaction(async (tx) => {
    await lockRetentionHolds(tx);
    // A successor written in the same transaction proves the page committed.
    // The final run audit distinguishes completion from stale recovery.
    const [successor] = await tx
      .select({ id: outbox.id })
      .from(outbox)
      .where(eq(outbox.eventId, input.successorEventId))
      .limit(1);
    if (successor) return;
    const [finished] = await tx
      .select({
        abandoned: sql<boolean>`coalesce(${auditLog.after}->>'outcome' = 'abandoned', false)`,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "retention_run"),
          eq(auditLog.entityId, runId),
          eq(auditLog.action, "privacy.retention_run")
        )
      )
      .limit(1);
    if (finished) return finished.abandoned;
    // A concurrent disable may have committed while this page waited for
    // the legal-hold lock. Hold the current setting through deletion/purge.
    const enforce = await readSetting(tx, "retention.enforce", {
      lock: "share",
    });
    const dryRun = input.dryRun ?? !enforce;

    const actor = ctx.actor;
    if (actor.kind !== "system")
      throw new Error("Retention requires system actor");
    // Every nightly start also recovers interrupted enforcing runs. Bound
    // recovery even if multiple old manual runs left checkpoints.
    if (phase === 0 && !after && !purgeId) {
      const stale = await tx
        .select({ id: retentionRunProgress.id })
        .from(retentionRunProgress)
        .where(
          lt(
            retentionRunProgress.updatedAt,
            new Date(now.getTime() - SWEEP_EXPIRY_SECONDS * 1000)
          )
        )
        .limit(SWEEP_BATCH);
      if (stale.length > 0) {
        await auditProgressInTransaction(
          ctx,
          tx,
          inArray(
            retentionRunProgress.id,
            stale.map(({ id }) => id)
          ),
          "abandoned"
        );
        if (stale.some(({ id }) => id === runId)) return true;
      }
      if (!dryRun) {
        await tx
          .insert(retentionRunProgress)
          .values({
            id: runId,
            actorProcess: actor.process,
            updatedAt: now,
            policies: {},
          })
          .onConflictDoNothing();
      }
    }

    const [progress] = dryRun
      ? []
      : await tx
          .select()
          .from(retentionRunProgress)
          .where(eq(retentionRunProgress.id, runId))
          .for("update");
    // Never recreate an already-finalised run or keep deleting after a
    // super admin turns enforcement off between pages.
    if (!dryRun && !progress)
      throw new Error("Retention run missing checkpoint");
    if (!dryRun && !enforce) {
      await auditProgressInTransaction(
        ctx,
        tx,
        eq(retentionRunProgress.id, runId)
      );
      return;
    }
    const run: RetentionRun = {
      id: runId,
      dryRun,
      policies: progress?.policies ?? {},
    };
    const advance = async (cursor: CandidateCursor | null) => {
      if (cursor) {
        await saveNext(tx, {
          phase,
          after: cursor.id,
          ...(cursor.anchor !== undefined ? { anchor: cursor.anchor } : {}),
          dryRun,
        });
      } else if (phase + 1 < SWEPT_POLICIES.length) {
        await saveNext(tx, { phase: phase + 1, dryRun });
      } else if (dryRun) {
        await auditDryRun(ctx, tx, runId);
      } else {
        await auditProgressInTransaction(
          ctx,
          tx,
          eq(retentionRunProgress.id, runId)
        );
      }
    };

    const finishDeletion = policy.finishDeletion;
    const staging = !dryRun && finishDeletion !== undefined;
    const prior = run.policies[policy.key] ?? ZERO;

    if (purgeId) {
      if (!staging || !after)
        throw new Error("Unexpected retention purge step");
      // Intent committed in a previous page. Take the hold lock again
      // and recheck references before storage I/O; counts commit only
      // with the successful purge (or the observed new hold).
      const result = await finishDeletion(tx, purgeId, ctx.storage);
      const counts =
        result === "skipped"
          ? prior
          : { ...prior, [result]: prior[result] + 1 };
      await checkpointPolicy(ctx, tx, run, policy.key, counts);
      await advance(after);
      return;
    }

    // Object purges are split from scans and limited to one staged asset.
    // Ordinary policies retain their existing bounded candidate page.
    const page = await policy.candidates(tx, {
      now,
      cutoff,
      months,
      after,
      limit: staging ? 1 : SWEEP_BATCH,
      blindIndex: ctx.blindIndex,
      cipher: ctx.cipher,
    });
    const plan = planRetention({
      now,
      policy: { key: policy.key, action: policy.action, days, floor },
      candidates: page.candidates,
      holds: await activeLegalHolds(tx),
    });
    if (dryRun) {
      await recordDryRunPage(ctx, tx, runId, policy.key, plan.counts);
    } else {
      const counts = add(
        prior,
        staging ? { ...plan.counts, deleted: 0 } : plan.counts
      );
      await policy.apply(tx, plan.apply, page.candidates);
      await checkpointPolicy(ctx, tx, run, policy.key, counts);
    }
    const pending = staging ? plan.apply[0] : undefined;
    if (pending) {
      // The one-asset page always has a cursor. The next scan resumes
      // past it after a separately committed purge.
      if (!page.next) throw new Error("Missing staged retention cursor");
      await saveNext(tx, {
        phase,
        after: page.next.id,
        ...(page.next.anchor !== undefined ? { anchor: page.next.anchor } : {}),
        dryRun,
        purgeId: pending,
      });
    } else {
      await advance(page.next);
    }
  });
  if (abandoned) throw new Error("Retention run abandoned");
}
