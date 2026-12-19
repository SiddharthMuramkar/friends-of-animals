import { describe, expect, it } from "vitest";
import {
  PRIZE_FULFILLMENT_STATUSES,
  initialPrizeFulfillmentStatus,
  isPrizeFulfillmentStatus,
  summarizePrizeFulfillment,
  transitionPrizeFulfillment,
} from "./prize-fulfillment";

const T1 = new Date("2027-01-10T10:00:00.000Z");
const T2 = new Date("2027-01-12T15:30:00.000Z");
const T3 = new Date("2027-01-15T09:00:00.000Z");

describe("prize fulfillment domain", () => {
  it("lists all four fulfillment statuses and validates them", () => {
    expect(PRIZE_FULFILLMENT_STATUSES).toEqual([
      "pending",
      "dispatched",
      "delivered",
      "not_applicable",
    ]);
    for (const status of PRIZE_FULFILLMENT_STATUSES) {
      expect(isPrizeFulfillmentStatus(status)).toBe(true);
    }
    expect(isPrizeFulfillmentStatus("shipped")).toBe(false);
    expect(isPrizeFulfillmentStatus("")).toBe(false);
  });

  it("sets initial status to pending when a prize exists and not_applicable otherwise", () => {
    expect(initialPrizeFulfillmentStatus("Gold-coloured FOA trophy")).toBe(
      "pending"
    );
    expect(initialPrizeFulfillmentStatus("  Art kit  ")).toBe("pending");
    expect(initialPrizeFulfillmentStatus(null)).toBe("not_applicable");
    expect(initialPrizeFulfillmentStatus(undefined)).toBe("not_applicable");
    expect(initialPrizeFulfillmentStatus("")).toBe("not_applicable");
    expect(initialPrizeFulfillmentStatus("   \t\n  ")).toBe("not_applicable");
  });

  it("computes dispatch and delivery timestamps cleanly across state transitions", () => {
    // pending -> dispatched
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: null, prizeDeliveredAt: null },
        "dispatched",
        T1
      )
    ).toEqual({ prizeDispatchedAt: T1, prizeDeliveredAt: null });

    // dispatched -> dispatched preserves original dispatch timestamp
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T1, prizeDeliveredAt: null },
        "dispatched",
        T2
      )
    ).toEqual({ prizeDispatchedAt: T1, prizeDeliveredAt: null });

    // dispatched -> delivered preserves dispatch timestamp and sets delivery timestamp
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T1, prizeDeliveredAt: null },
        "delivered",
        T2
      )
    ).toEqual({ prizeDispatchedAt: T1, prizeDeliveredAt: T2 });

    // pending -> delivered sets both timestamps to now (e.g. handed over in person)
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: null, prizeDeliveredAt: null },
        "delivered",
        T1
      )
    ).toEqual({ prizeDispatchedAt: T1, prizeDeliveredAt: T1 });

    // delivered -> delivered preserves both timestamps
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T1, prizeDeliveredAt: T2 },
        "delivered",
        T3
      )
    ).toEqual({ prizeDispatchedAt: T1, prizeDeliveredAt: T2 });

    // delivered -> dispatched preserves dispatch timestamp and clears delivery timestamp
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T1, prizeDeliveredAt: T2 },
        "dispatched",
        T3
      )
    ).toEqual({ prizeDispatchedAt: T1, prizeDeliveredAt: null });

    // dispatched or delivered -> pending / not_applicable clears both timestamps
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T1, prizeDeliveredAt: null },
        "pending",
        T2
      )
    ).toEqual({ prizeDispatchedAt: null, prizeDeliveredAt: null });

    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T1, prizeDeliveredAt: T2 },
        "not_applicable",
        T3
      )
    ).toEqual({ prizeDispatchedAt: null, prizeDeliveredAt: null });

    // delivered never records a delivery instant earlier than dispatch instant
    expect(
      transitionPrizeFulfillment(
        { prizeDispatchedAt: T2, prizeDeliveredAt: null },
        "delivered",
        T1
      )
    ).toEqual({ prizeDispatchedAt: T2, prizeDeliveredAt: T2 });
  });

  it("summarizes counts across all prize fulfillment statuses", () => {
    expect(summarizePrizeFulfillment([])).toEqual({
      total: 0,
      pending: 0,
      dispatched: 0,
      delivered: 0,
      not_applicable: 0,
    });
    expect(
      summarizePrizeFulfillment([
        { prizeStatus: "pending" },
        { prizeStatus: "dispatched" },
        { prizeStatus: "pending" },
        { prizeStatus: "delivered" },
        { prizeStatus: "not_applicable" },
        { prizeStatus: "delivered" },
      ])
    ).toEqual({
      total: 6,
      pending: 2,
      dispatched: 1,
      delivered: 2,
      not_applicable: 1,
    });
  });
});
