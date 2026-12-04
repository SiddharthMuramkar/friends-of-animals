// The relay: claims the deliveries that are due, runs their handlers and
// settles each one (./retry-policy.ts): dispatched, pending again after a
// backoff, or failed and kept for staff to see. The same code runs in the
// VPS worker (#61's worker runtime), the preview drain route and the Seam 1
// harness (`h.drain()`), so tests drain with the real relay on PGlite.
//
// Every time comes from the injected clock, never SQL now(), so the fake
// clock drives due times, backoff and leases in tests.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import type { AppDb } from "../db/app-db";
import { outbox, type OutboxRow } from "../db/schema";
import type { ErrorReporter } from "../ports/errors";
import { ring, withPostCommitWake, type WakeQueue, type Wakeup } from "./wake";
import { observeNightly, type NightlyCheckIn } from "./nightly-monitor";
import {
  scheduledDeliveryPolicy,
  SCHEDULED_DELIVERY_POLICIES,
} from "./nightly-policy";
import { parseStoredEventPayload, SUBSCRIBERS, type EventType } from "./events";
import { describeFailure } from "./failure";
import {
  HANDLERS,
  isKnownHandler,
  type Delivery,
  type OutboxDeps,
} from "./handlers";
import {
  HANDLER_LEASE_MS,
  handlersInQueue,
  runnableHandlers,
  WAKE_QUEUES,
  type MediaCapability,
  type QueueName,
} from "./queues";
import {
  DEFAULT_RETRY_POLICY,
  DeferredDelivery,
  claimUntil,
  settleDelivery,
  type DeliveryOutcome,
} from "./retry-policy";

export type { OutboxDeps } from "./handlers";

/** What one drain did. */
export type DrainReport = {
  /** Handled: done for good. */
  dispatched: number;
  /** Failed, and due again after a backoff. */
  retried: number;
  /**
   * Failed for the last time, or used its last try without a result (the
   * lease ran out): kept as failed for staff to see.
   */
  failed: number;
  /**
   * Due, but for a handler this code doesn't have: left pending and
   * untouched for the deployment that wrote it (a preview's shared worker
   * may run older code than the preview).
   */
  skipped: number;
};

/**
 * Where a Drain reports: committed terminal failures (without their payload)
 * and the nightly run's Sentry check-ins. The Worker's QueueMonitoring has
 * this shape; both are optional, as tests and local runs report nowhere.
 */
export type DrainMonitoring = {
  errors?: ErrorReporter;
  monitor?: NightlyCheckIn;
};

export type DrainOptions = DrainMonitoring & {
  /** The most deliveries one pass claims. */
  limit?: number;
  /**
   * Whose deliveries to claim (./queues.ts): "default" leaves the
   * dedicated queues' handlers to their own consumers.
   */
  queue?: QueueName | readonly QueueName[];
  /** Of those, only these handlers (the ones whose processing is set up). */
  only?: readonly string[];
};

/**
 * Small enough that one pass's handlers normally finish inside one lease
 * (DEFAULT_RETRY_POLICY.leaseMs, 5 minutes). Deliveries whose lease runs
 * out before their turn are left for the next claim.
 */
export const DEFAULT_DRAIN_LIMIT = 25;

const KNOWN_HANDLERS = Object.keys(HANDLERS);

const POLICY = DEFAULT_RETRY_POLICY;

/** A SQL CASE on the delivery's handler: one value per listed handler. */
function perHandler<T>(
  values: Record<string, T>,
  then: (value: T) => SQL,
  otherwise: SQL
): SQL {
  const cases = Object.entries(values).map(
    ([handler, value]) => sql`WHEN ${handler} THEN ${then(value)}`
  );
  return sql`CASE ${outbox.handler} ${sql.join(cases, sql` `)} ELSE ${otherwise} END`;
}

function attemptLimit() {
  const limit = (attempts: number) => sql`${attempts}::integer`;
  return perHandler(
    SCHEDULED_DELIVERY_POLICIES,
    (policy) => limit(policy.maxAttempts),
    limit(POLICY.maxAttempts)
  );
}

/** Pending, due by `now`, and not held by a live claim. */
function due(now: Date) {
  return and(
    eq(outbox.status, "pending"),
    lte(outbox.availableAt, now),
    or(isNull(outbox.lockedUntil), lte(outbox.lockedUntil, now))
  );
}

/**
 * Marks failed every delivery that used all its tries without a result:
 * its last claim's lease ran out and no relay settled it (the worker died,
 * or the handler hung). settleDelivery() caps tries only for a handler that
 * returns or throws, so without this such a delivery would be claimed
 * again every lease, forever, and never show as failed.
 */
async function failLostClaims(
  deps: OutboxDeps,
  now: Date,
  handlers: string[],
  limit: number,
  { errors, monitor }: DrainMonitoring
): Promise<number> {
  const { db } = deps;
  const ids = db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        eq(outbox.status, "pending"),
        lte(outbox.lockedUntil, now),
        gte(outbox.attempts, attemptLimit()),
        inArray(outbox.handler, handlers)
      )
    )
    .limit(limit)
    .for("update", { skipLocked: true });
  const failed = await db
    .update(outbox)
    .set({
      status: "failed",
      failedAt: now,
      lockedUntil: null,
      lastError: sql`'No result after ' || ${outbox.attempts} || ' attempts: the lease ran out'`,
    })
    .where(inArray(outbox.id, ids))
    .returning({
      id: outbox.id,
      handler: outbox.handler,
      attempts: outbox.attempts,
      aggregateId: outbox.aggregateId,
      aggregateType: outbox.aggregateType,
    });
  for (const row of failed) {
    reportFailure(errors, row, "lease_expired");
    await observeNightly(deps, row, monitor, "end");
  }
  return failed.length;
}

/**
 * When a claim made at `now` runs out: the policy's lease, or the longer one
 * a slow handler has (HANDLER_LEASE_MS, ./queues.ts).
 */
function leaseUntil(now: Date) {
  const at = (until: Date) => sql`${until.toISOString()}::timestamptz`;
  const leaseDurations = {
    ...Object.fromEntries(
      Object.entries(SCHEDULED_DELIVERY_POLICIES).map(([handler, policy]) => [
        handler,
        policy.leaseMs,
      ])
    ),
    ...HANDLER_LEASE_MS,
  };
  return perHandler(
    leaseDurations,
    (ms) => at(new Date(now.getTime() + (ms ?? 0))),
    at(claimUntil(now, POLICY))
  );
}

/**
 * Claims up to `limit` due deliveries in one statement: each gets one more
 * attempt and a lease. SKIP LOCKED keeps two relays on one database from
 * claiming the same row. A delivery that has used all its tries is never
 * claimed again (failLostClaims() fails it).
 */
async function claim(
  db: AppDb,
  now: Date,
  limit: number,
  handlers: string[]
): Promise<OutboxRow[]> {
  const ids = db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        due(now),
        lt(outbox.attempts, attemptLimit()),
        inArray(outbox.handler, handlers)
      )
    )
    .orderBy(asc(outbox.availableAt), asc(outbox.id))
    .limit(limit)
    .for("update", { skipLocked: true });
  const claimed = await db
    .update(outbox)
    .set({
      attempts: sql`${outbox.attempts} + 1`,
      lockedUntil: leaseUntil(now),
    })
    .where(inArray(outbox.id, ids))
    .returning();
  return claimed.toSorted(
    (a, b) =>
      a.availableAt.getTime() - b.availableAt.getTime() ||
      a.id.localeCompare(b.id)
  );
}

async function countSkipped(db: AppDb, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(outbox)
    .where(and(due(now), notInArray(outbox.handler, KNOWN_HANDLERS)));
  return row?.n ?? 0;
}

/** The row's payload, checked against its event's schema. */
function payloadOf(row: OutboxRow) {
  const subscribers: readonly string[] | undefined = Object.hasOwn(
    SUBSCRIBERS,
    row.eventType
  )
    ? SUBSCRIBERS[row.eventType as EventType]
    : undefined;
  if (!subscribers?.includes(row.handler)) {
    throw new Error(
      `Handler ${row.handler} does not handle ${row.eventType} events`
    );
  }
  const parsed = parseStoredEventPayload(
    row.eventType as EventType,
    row.payload
  );
  if (!parsed.success) {
    // Paths only: a value in the message could be personal data.
    const paths = parsed.error.issues.map(
      (issue) => issue.path.join(".") || "(root)"
    );
    throw new Error(
      `The ${row.eventType} payload does not match its schema at ${paths.join(", ")}`
    );
  }
  return parsed.data;
}

async function run(deps: OutboxDeps, row: OutboxRow): Promise<DeliveryOutcome> {
  try {
    if (!isKnownHandler(row.handler)) {
      throw new Error(`No handler named ${row.handler}`);
    }
    // payloadOf checked the payload against this event type's schema.
    const delivery = {
      id: row.id,
      eventId: row.eventId,
      eventType: row.eventType,
      occurredAt: row.occurredAt,
      attempt: row.attempts,
      payload: payloadOf(row),
    } as Delivery;
    // payloadOf checked that this handler takes this event's payload.
    await (
      HANDLERS[row.handler] as (
        deps: OutboxDeps,
        delivery: Delivery
      ) => Promise<void>
    )(deps, delivery);
    return { ok: true };
  } catch (error) {
    if (error instanceof DeferredDelivery)
      return { ok: false, error: error.message, deferredUntil: error.until };
    // Providers can include rendered copy and personal details in their
    // diagnostics, and an announcement's copy can name help contacts (#84).
    return {
      ok: false,
      error:
        row.eventType === "competition.announcement_sent"
          ? `announcement_delivery_failed: ${row.eventId}`
          : describeFailure(error),
    };
  }
}

/**
 * One pass: claims up to `limit` due deliveries, runs each one's handler in
 * turn and settles it. A delivery whose lease has run out before its turn
 * is not started, and one whose claim was taken over while its handler ran
 * is left to the relay that took it.
 */
export async function drainOutbox(
  deps: OutboxDeps,
  {
    limit = DEFAULT_DRAIN_LIMIT,
    queue = "default",
    only,
    errors,
    monitor,
  }: DrainOptions = {}
): Promise<DrainReport> {
  const now = deps.clock.now();
  const handlers = handlersInQueue(queue, KNOWN_HANDLERS).filter(
    (handler) => !only || only.includes(handler)
  );
  const lost = await failLostClaims(deps, now, handlers, limit, {
    errors,
    monitor,
  });
  const claimed = await claim(deps.db, now, limit, handlers);
  const report: DrainReport = {
    dispatched: 0,
    retried: 0,
    failed: lost,
    skipped: await countSkipped(deps.db, now),
  };
  for (const row of claimed) {
    // An earlier handler in this pass took so long that this claim's lease
    // ran out: another relay may have it now, so don't start it here.
    if (!row.lockedUntil || deps.clock.now() >= row.lockedUntil) continue;
    await observeNightly(deps, row, monitor, "start");
    const outcome = await run(deps, row);
    const settlement = settleDelivery(
      row,
      outcome,
      deps.clock.now(),
      scheduledDeliveryPolicy(row.handler) ?? POLICY
    );
    // Still ours only if no other relay claimed it after our lease ran out.
    const settled = await deps.db
      .update(outbox)
      .set(settlement)
      .where(
        and(
          eq(outbox.id, row.id),
          eq(outbox.status, "pending"),
          eq(outbox.attempts, row.attempts),
          eq(outbox.lockedUntil, row.lockedUntil)
        )
      )
      .returning({ id: outbox.id });
    if (settled.length === 0) continue;
    if (settlement.status === "failed")
      reportFailure(errors, row, "handler_failed");
    if (settlement.status !== "pending")
      await observeNightly(deps, row, monitor, "end");
    report[settlement.status === "pending" ? "retried" : settlement.status] +=
      1;
  }
  return report;
}

function reportFailure(
  errors: ErrorReporter | undefined,
  row: Pick<OutboxRow, "id" | "handler" | "attempts">,
  reason: string
): void {
  errors?.report(new Error("Outbox delivery exhausted retries"), {
    where: "outbox.delivery",
    tags: { handler: row.handler, reason },
    extra: { attempts: row.attempts, deliveryId: row.id },
  });
}

/** The handlers a consumer of `queue` may run: every default handler, or
 * a dedicated queue's handlers whose processing is set up. */
function consumable(
  queue: WakeQueue,
  capabilities: ReadonlySet<MediaCapability>
): string[] {
  return queue === "default"
    ? handlersInQueue("default", KNOWN_HANDLERS)
    : runnableHandlers(queue, capabilities);
}

/** Find the next pending time of `queue`, including live claims (a crashed
 * claim becomes due again when its lease expires) and future deliveries,
 * and ring that queue's topic. Without `handlers`, every handler of the
 * queue counts (the nightly repair, which does not know what the media
 * consumer has set up); a consumer passes the handlers it can run, so work
 * it can't do never makes it wake itself again. */
export async function signalNextDelivery(
  deps: Pick<OutboxDeps, "db" | "clock">,
  wake: Wakeup,
  {
    queue = "default",
    handlers = handlersInQueue(queue, KNOWN_HANDLERS),
  }: { queue?: WakeQueue; handlers?: readonly string[] } = {}
): Promise<void> {
  if (handlers.length === 0) return;
  const [next] = await deps.db
    .select({
      availableAt: outbox.availableAt,
      lockedUntil: outbox.lockedUntil,
    })
    .from(outbox)
    .where(
      and(eq(outbox.status, "pending"), inArray(outbox.handler, [...handlers]))
    )
    .orderBy(
      sql`GREATEST(${outbox.availableAt}, ${outbox.lockedUntil})`,
      asc(outbox.id)
    )
    .limit(1);
  if (next)
    await ring(
      wake,
      new Date(
        Math.max(next.availableAt.getTime(), next.lockedUntil?.getTime() ?? 0)
      ),
      queue
    );
}

/** The nightly repair: a lost Wake-up of any queue is found again. */
export async function signalEveryQueue(
  deps: Pick<OutboxDeps, "db" | "clock">,
  wake: Wakeup
): Promise<void> {
  for (const queue of WAKE_QUEUES)
    await signalNextDelivery(deps, wake, { queue });
}

/** A single invocation claims a small number of deliveries of one queue
 * and reserves time for settlement/resignalling. Before the Queue
 * acknowledgement it rings every other queue its handlers committed
 * Deliveries to, and its own topic for its next due work: if anything
 * throws, the original wake is retried. No poll sleeps. Hard function
 * timeout < DB lease; a killed invocation cannot acknowledge the signal and
 * its abandoned claim is resumed after its lease. A Scan or media consumer
 * claims only the handlers `capabilities` can run; with none it returns
 * without touching the database. */
export async function consumeOutboxWake(
  deps: OutboxDeps,
  wake: Wakeup,
  {
    queue = "default",
    capabilities = new Set(),
    maxPasses = 8,
    claimBudgetMs = 45_000,
    redelivered = false,
    errors,
    monitor,
  }: DrainMonitoring & {
    queue?: WakeQueue;
    capabilities?: ReadonlySet<MediaCapability>;
    maxPasses?: number;
    claimBudgetMs?: number;
    redelivered?: boolean;
  } = {}
): Promise<void> {
  const handlers = consumable(queue, capabilities);
  if (handlers.length === 0) return;
  // Deliveries the handlers commit into other queues, by queue.
  const added = new Map<WakeQueue, number>();
  const tracked: OutboxDeps = {
    ...deps,
    db: withPostCommitWake(deps.db, (times, into) => {
      const earliest = times[0]?.getTime();
      if (earliest === undefined || into === queue) return;
      added.set(into, Math.min(added.get(into) ?? earliest, earliest));
    }),
  };
  const start = performance.now();
  for (
    let i = 0;
    i < maxPasses && performance.now() - start < claimBudgetMs;
    i++
  ) {
    const report = await drainOutbox(tracked, {
      limit: 1,
      queue,
      only: handlers,
      errors,
      monitor,
    });
    if (report.skipped > 0)
      errors?.report(new Error("Outbox contains unknown due handlers"), {
        where: "outbox.delivery",
        extra: { count: report.skipped },
      });
    if (report.dispatched + report.retried + report.failed === 0) break;
  }
  for (const other of WAKE_QUEUES) {
    if (other === queue) continue;
    if (redelivered) {
      // The previous callback may have committed this queue's deliveries
      // before publication failed. Rediscover them before acknowledging.
      await signalNextDelivery(deps, wake, { queue: other });
      continue;
    }
    const at = added.get(other);
    if (at !== undefined) await ring(wake, new Date(at), other);
  }
  await signalNextDelivery(deps, wake, { queue, handlers });
  if (errors) await errors.flush();
}

/** Thrown when draining never runs out of due deliveries. */
export class DrainNeverIdleError extends Error {
  constructor(passes: number) {
    super(
      `The outbox still had due deliveries after ${passes} passes; a ` +
        `handler may be emitting an event that is due at once, forever.`
    );
    this.name = "DrainNeverIdleError";
  }
}

/**
 * Drains pass after pass until one claims nothing, and adds up what they
 * did (`skipped` is the last pass's count). Deliveries waiting on a
 * backoff are not due, so this returns; they wait for the clock.
 */
export async function drainUntilIdle(
  deps: OutboxDeps,
  { maxPasses = 100, ...options }: DrainOptions & { maxPasses?: number } = {}
): Promise<DrainReport> {
  const total: DrainReport = {
    dispatched: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
  };
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const report = await drainOutbox(deps, options);
    total.dispatched += report.dispatched;
    total.retried += report.retried;
    total.failed += report.failed;
    total.skipped = report.skipped;
    if (report.dispatched + report.retried + report.failed === 0) return total;
  }
  throw new DrainNeverIdleError(maxPasses);
}

/** A delivery that failed for good, as staff see it. */
export type FailedDelivery = Pick<
  OutboxRow,
  | "id"
  | "eventId"
  | "eventType"
  | "aggregateType"
  | "aggregateId"
  | "handler"
  | "attempts"
  | "occurredAt"
> & { lastError: string; failedAt: Date };

/** Failed deliveries, newest failure first. */
export async function listFailedDeliveries(
  db: AppDb,
  { limit = 50 }: { limit?: number } = {}
): Promise<FailedDelivery[]> {
  const rows = await db
    .select({
      id: outbox.id,
      eventId: outbox.eventId,
      eventType: outbox.eventType,
      aggregateType: outbox.aggregateType,
      aggregateId: outbox.aggregateId,
      handler: outbox.handler,
      attempts: outbox.attempts,
      occurredAt: outbox.occurredAt,
      lastError: outbox.lastError,
      failedAt: outbox.failedAt,
    })
    .from(outbox)
    .where(eq(outbox.status, "failed"))
    // NULLS LAST, as outbox_failed_failed_at_idx is built, so Postgres reads
    // the index in order instead of sorting every failed row.
    .orderBy(sql`${outbox.failedAt} desc nulls last`, desc(outbox.id))
    .limit(limit);
  return rows.map(({ lastError, failedAt, ...row }) => {
    // outbox_failed_at_when_failed holds both on every failed row.
    if (lastError === null || failedAt === null) {
      throw new Error(
        `Failed delivery ${row.id} lacks last_error or failed_at`
      );
    }
    return { ...row, lastError, failedAt };
  });
}
