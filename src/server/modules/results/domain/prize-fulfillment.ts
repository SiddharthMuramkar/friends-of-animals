// Prize fulfillment tracking for published competition results.
// Plain TypeScript with no imports, so schema files and seed scripts can load
// it under plain Node.

/** Every fulfillment status an awarded prize row can hold. */
export const PRIZE_FULFILLMENT_STATUSES = [
  "pending",
  "dispatched",
  "delivered",
  "not_applicable",
] as const;

export type PrizeFulfillmentStatus =
  (typeof PRIZE_FULFILLMENT_STATUSES)[number];

/** Maximum character lengths enforced in both validation and DB CHECK constraints. */
export const PRIZE_TRACKING_REFERENCE_MAX = 200;
export const PRIZE_FULFILLMENT_NOTE_MAX = 500;

export type PrizeFulfillmentTimestamps = {
  prizeDispatchedAt: Date | null;
  prizeDeliveredAt: Date | null;
};

export type PrizeFulfillmentSummary = {
  total: number;
  pending: number;
  dispatched: number;
  delivered: number;
  not_applicable: number;
};

/** Whether `value` is a known prize fulfillment status. */
export function isPrizeFulfillmentStatus(
  value: string
): value is PrizeFulfillmentStatus {
  return (PRIZE_FULFILLMENT_STATUSES as readonly string[]).includes(value);
}

/**
 * Initial fulfillment status for an award row: `"pending"` when a non-empty
 * prize description is present, `"not_applicable"` otherwise.
 */
export function initialPrizeFulfillmentStatus(
  prize: string | null | undefined
): PrizeFulfillmentStatus {
  return typeof prize === "string" && prize.trim().length > 0
    ? "pending"
    : "not_applicable";
}

/**
 * Computes the next dispatch and delivery timestamps when moving a prize row
 * to `nextStatus` at instant `now`.
 */
export function transitionPrizeFulfillment(
  current: PrizeFulfillmentTimestamps,
  nextStatus: PrizeFulfillmentStatus,
  now: Date
): PrizeFulfillmentTimestamps {
  if (nextStatus === "dispatched") {
    return {
      prizeDispatchedAt: current.prizeDispatchedAt ?? now,
      prizeDeliveredAt: null,
    };
  }
  if (nextStatus === "delivered") {
    const dispatchedAt = current.prizeDispatchedAt ?? now;
    const candidateDeliveredAt = current.prizeDeliveredAt ?? now;
    const deliveredAt =
      candidateDeliveredAt.getTime() < dispatchedAt.getTime()
        ? dispatchedAt
        : candidateDeliveredAt;
    return {
      prizeDispatchedAt: dispatchedAt,
      prizeDeliveredAt: deliveredAt,
    };
  }
  return {
    prizeDispatchedAt: null,
    prizeDeliveredAt: null,
  };
}

/** Aggregates per-status fulfillment counts for a release's award rows. */
export function summarizePrizeFulfillment(
  awards: readonly { prizeStatus: PrizeFulfillmentStatus }[]
): PrizeFulfillmentSummary {
  const summary: PrizeFulfillmentSummary = {
    total: awards.length,
    pending: 0,
    dispatched: 0,
    delivered: 0,
    not_applicable: 0,
  };
  for (const award of awards) {
    summary[award.prizeStatus] += 1;
  }
  return summary;
}
