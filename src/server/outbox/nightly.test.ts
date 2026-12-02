import { describe, expect, it, vi } from "vitest";

import { createHarness } from "@/test/harness";
import {
  donationRow,
  openDonations,
  openedOrder,
  startedDonation,
} from "@/server/modules/donations/testing";
import { scheduledDeliveryPolicy } from "./nightly-policy";
import { emitNightlyStep, scheduledId } from "./nightly-jobs";
import { settleDelivery } from "./retry-policy";
import { emitUserSignedUp } from "./testing";
import { consumeOutboxWake, drainOutbox, drainUntilIdle } from "./relay";
import {
  NIGHTLY_SCHEDULE_DISPOSITION,
  nightlyRunId,
  runNightly,
} from "./nightly";
import { nightlyRunStatus } from "./nightly-monitor";
import { SCHEDULES } from "./schedules";
import type { OutboxDeps } from "./handlers";

/** Status of the actual durable maintenance jobs, not merely acceptance
 * of the schedule wake-up. */
const nightlyStatus = (deps: Pick<OutboxDeps, "db">, occurrence: string) =>
  nightlyRunStatus(deps, nightlyRunId(occurrence));

const SLOT = "2027-01-14T22:00:00.000Z"; // 03:30 IST, 15 January.

describe("the nightly worker", () => {
  it("accounts for every previous schedule, leaving unactivated media and copies disabled", () => {
    expect(Object.keys(NIGHTLY_SCHEDULE_DISPOSITION).sort()).toEqual(
      SCHEDULES.map(({ name }) => name).sort()
    );
    expect(
      Object.entries(NIGHTLY_SCHEDULE_DISPOSITION)
        .filter(([, disposition]) => disposition === "disabled")
        .map(([name]) => name)
    ).toEqual(["offsite_copy", "files.backfill_essay_pdfs"]);
  });

  it("preserves the old per-job retry timings using bounded five-minute leases", () => {
    const now = new Date(SLOT);
    function failed(handler: string, attempt: number) {
      return settleDelivery(
        { status: "pending", attempts: attempt },
        {
          ok: false,
          error: "test",
        },
        now,
        scheduledDeliveryPolicy(handler)
      );
    }
    expect(failed("nightly.privacy_retention", 1)).toMatchObject({
      status: "pending",
      availableAt: new Date("2027-01-14T22:15:00.000Z"),
    });
    expect(failed("nightly.privacy_retention", 2)).toMatchObject({
      status: "pending",
      availableAt: new Date("2027-01-14T22:30:00.000Z"),
    });
    expect(failed("nightly.reminders_sync", 2)).toMatchObject({
      status: "pending",
      availableAt: new Date("2027-01-14T22:05:00.000Z"),
    });
    expect(failed("nightly.privacy_overdue", 2)).toMatchObject({
      status: "pending",
      availableAt: new Date("2027-01-14T22:15:00.000Z"),
    });
    expect(failed("nightly.ledger_reconcile", 1)).toMatchObject({
      status: "pending",
      availableAt: now,
    });
    expect(failed("nightly.reminders_sync", 3)).toMatchObject({
      status: "failed",
    });
    expect(scheduledDeliveryPolicy("nightly.reminders_sync")?.leaseMs).toBe(
      300_000
    );
  });

  it("leaves unanswered money alone, retries it, and continues independent pages and jobs", async () => {
    const h = await createHarness();
    await openDonations(h);
    const first = await startedDonation(h);
    const firstOrder = await openedOrder(h, first);
    h.clock.advance({ seconds: 1 });
    const second = await startedDonation(h);
    await openedOrder(h, second);
    h.clock.advance({ hours: 25 });
    const slot = "2027-01-15T22:00:00.000Z";
    const realFetch = h.gateway.fetchOrderPayments.bind(h.gateway);
    const fetch = vi
      .spyOn(h.gateway, "fetchOrderPayments")
      .mockImplementation(async (order) => {
        if (order === firstOrder) throw new Error("unavailable");
        return realFetch(order);
      });

    await runNightly(h.deps, slot, async () => {});
    const monitor = vi.fn();
    const report = await drainUntilIdle(h.deps, { monitor, errors: h.errors });
    expect(report.failed).toBe(1);
    expect(
      fetch.mock.calls.filter(([order]) => order === firstOrder)
    ).toHaveLength(3);
    expect((await donationRow(h, first.donationId)).status).toBe("pending");
    expect((await donationRow(h, second.donationId)).status).toBe("expired");
    expect(await nightlyStatus(h.deps, slot)).toBe("failed");
    expect(monitor.mock.calls).toEqual([
      [nightlyRunId(slot), "in_progress"],
      [nightlyRunId(slot), "error"],
    ]);
    expect(h.errors.reported).toContainEqual(
      expect.objectContaining({
        message: "Outbox delivery exhausted retries",
        tags: {
          where: "outbox.delivery",
          handler: "nightly.donations_expire",
          reason: "handler_failed",
        },
        extra: { attempts: 3, deliveryId: expect.any(String) },
      })
    );
  });

  it("repairs lost wake-ups (including future ones), and duplicate schedule signals never restart the run", async () => {
    const h = await createHarness();
    const wake = vi.fn(async (_at: Date) => {});
    const member = await h.seed.member();
    const tomorrow = new Date("2027-01-16T04:30:00.000Z");
    await emitUserSignedUp(h.deps, member.id, { availableAt: tomorrow });

    await expect(
      runNightly(h.deps, SLOT, async () => {
        throw new Error("queue unavailable");
      })
    ).rejects.toThrow("queue unavailable");
    expect(await nightlyStatus(h.deps, SLOT)).toEqual("running");
    expect(h.email.lastTo(member.email)).toBeUndefined();

    await runNightly(h.deps, SLOT, wake);
    expect(wake).toHaveBeenLastCalledWith(new Date(SLOT));
    await h.drain();
    expect(await nightlyStatus(h.deps, SLOT)).toBe("complete");

    await runNightly(h.deps, "2027-01-14T22:00:45.000Z", wake);
    expect(await nightlyStatus(h.deps, SLOT)).toBe("complete");
    expect(wake).toHaveBeenLastCalledWith(tomorrow);
    expect(await drainOutbox(h.deps)).toMatchObject({ dispatched: 0 });

    h.clock.set(tomorrow);
    await h.drain();
    expect(h.email.lastTo(member.email)?.subject).toBe(
      "Welcome to Friends of Animals"
    );
  });

  it("checks in only when actual jobs start, and once all seven have settled", async () => {
    const h = await createHarness({ now: SLOT });
    const wake = vi.fn(async (_at: Date) => {});
    const monitor = vi.fn();
    const runId = nightlyRunId(SLOT);
    await runNightly(h.deps, SLOT, wake);
    expect(monitor).not.toHaveBeenCalled();
    await consumeOutboxWake(h.deps, wake, { maxPasses: 1, monitor });
    expect(monitor.mock.calls).toEqual([[runId, "in_progress"]]);
    expect(await nightlyStatus(h.deps, SLOT)).toBe("running");
    await runNightly(h.deps, SLOT, wake);
    for (
      let i = 0;
      i < 50 && (await nightlyStatus(h.deps, SLOT)) === "running";
      i++
    ) {
      await consumeOutboxWake(h.deps, wake, { maxPasses: 1, monitor });
    }
    expect(await nightlyStatus(h.deps, SLOT)).toBe("complete");
    await consumeOutboxWake(h.deps, wake, { monitor });
    expect(monitor.mock.calls).toEqual([
      [runId, "in_progress"],
      [runId, "ok"],
    ]);
  });

  it("does not check in for reminder replans or make work fail if the monitor throws", async () => {
    const h = await createHarness({ now: SLOT });
    const runId = scheduledId(SLOT, "synthetic replan");
    await emitNightlyStep(
      h.deps,
      h.db,
      "nightly.reminders_sync",
      scheduledId(SLOT, "step"),
      { occurrence: SLOT, runId, phase: 0 }
    );
    const monitor = vi.fn(() => {
      throw new Error("collector unavailable");
    });
    await drainUntilIdle(h.deps, { monitor });
    expect(monitor).not.toHaveBeenCalled();
    await runNightly(h.deps, SLOT, async () => {});
    await drainUntilIdle(h.deps, { monitor });
    expect(await nightlyStatus(h.deps, SLOT)).toBe("complete");
    expect(monitor.mock.calls).toEqual([
      [nightlyRunId(SLOT), "in_progress"],
      [nightlyRunId(SLOT), "ok"],
    ]);
  });

  it("leaves an early wake pending until the scheduled slot", async () => {
    const h = await createHarness({ now: "2027-01-14T21:59:00.000Z" });
    const wake = vi.fn(async (_at: Date) => {});
    await runNightly(h.deps, SLOT, wake);
    expect(wake).toHaveBeenLastCalledWith(new Date(SLOT));
    expect(await drainOutbox(h.deps)).toMatchObject({ dispatched: 0 });
    h.clock.set(SLOT);
    await h.drain();
    expect(await nightlyStatus(h.deps, SLOT)).toBe("complete");
  });
});
