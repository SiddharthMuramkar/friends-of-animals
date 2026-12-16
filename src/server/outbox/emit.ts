// emit(tx, clock, event): saves a domain event in the caller's transaction,
// as one pending delivery per handler that listens to it. Pass the
// transaction that saves the change, so the event exists if and only if
// the change does:
//
//   await ctx.db.transaction(async (tx) => {
//     const [row] = await tx.insert(user).values(...).returning();
//     await emit(tx, ctx.clock, {
//       type: "identity.user_signed_up",
//       aggregate: { type: "user", id: row.id },
//       payload: { userId: row.id },
//     });
//   });
//
// The outbox carries work that follows one change; when that work must
// wait, pass `availableAt` and the relay leaves it until then. Routine
// repair runs are seeded by the single nightly schedule (./nightly.ts).
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import type { AppDb } from "../db/app-db";
import { outbox } from "../db/schema";
import { uuidv7 } from "../ids";
import type { Clock } from "../ports/clock";
import { queueOf, WAKE_QUEUES } from "./queues";
import { recordWake } from "./wake";
import { EVENT_PAYLOADS, SUBSCRIBERS, type DomainEvent } from "./events";

export async function emit(
  tx: AppDb,
  clock: Clock,
  event: DomainEvent,
  options: { availableAt?: Date } = {}
): Promise<void> {
  await emitBatch(tx, clock, [event], options);
}

/**
 * Saves an internal scheduled step once. A stable event ID may be replayed
 * by the scheduler or an interrupted parent step; the unique event/handler
 * constraint keeps already-recorded work from being recorded again.
 */
export async function emitOnce(
  tx: AppDb,
  clock: Clock,
  event: DomainEvent,
  eventId: string,
  options: { availableAt?: Date } = {}
): Promise<void> {
  await saveDeliveries(tx, clock, [event], options, eventId);
}

/** Saves a bounded batch of events and their subscribers in one write. */
export async function emitBatch(
  tx: AppDb,
  clock: Clock,
  events: readonly DomainEvent[],
  options: { availableAt?: Date } = {}
): Promise<void> {
  await saveDeliveries(tx, clock, events, options);
}

async function saveDeliveries(
  tx: AppDb,
  clock: Clock,
  events: readonly DomainEvent[],
  options: { availableAt?: Date },
  stableEventId?: string
): Promise<void> {
  const now = clock.now();
  const deliveries = events.flatMap((event) => {
    const payload = EVENT_PAYLOADS[event.type].parse(event.payload);
    const eventId = stableEventId ?? uuidv7(now);
    // Auction cancellation is needed only for auction-purpose withdrawals;
    // unrelated consent changes retain their existing notification delivery.
    const handlers: readonly string[] = SUBSCRIBERS[event.type].filter(
      (handler) =>
        event.type !== "consent.withdrawn" ||
        ((handler !== "auctions.withdraw_consent" ||
          event.payload.purpose === "auction") &&
          (handler !== "social_export.withdraw_consent" ||
            ["public_display", "social_media", "participation"].includes(
              event.payload.purpose
            )) &&
          (handler !== "gallery.withdraw_consent" ||
            [
              "public_display",
              "display_school",
              "display_city",
              "participation",
            ].includes(event.payload.purpose)))
    );
    return handlers.map((handler) => ({
      id: uuidv7(now),
      eventId,
      eventType: event.type,
      aggregateType: event.aggregate.type,
      aggregateId: event.aggregate.id,
      handler,
      payload,
      occurredAt: now,
      availableAt: options.availableAt ?? now,
    }));
  });
  if (deliveries.length > 0) {
    const insert = tx.insert(outbox).values(deliveries);
    if (stableEventId) {
      await insert.onConflictDoNothing({
        target: [outbox.eventId, outbox.handler],
      });
    } else {
      await insert;
    }
    // Ring each queue that gained Deliveries: its own consumer drains it.
    const queues = new Set(deliveries.map((row) => queueOf(row.handler)));
    for (const queue of WAKE_QUEUES) {
      if (queues.has(queue)) recordWake(tx, options.availableAt ?? now, queue);
    }
  }
}
