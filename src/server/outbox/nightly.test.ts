import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { createHarness } from "@/test/harness";
import { FakeCopyBucket } from "@/test/fakes/copy-bucket";
import { outbox, reminderJob } from "@/server/db/schema";
import { OffsiteCopyNotConfiguredError } from "@/server/modules/offsite-copy/errors";
import { streamOf } from "@/server/ports/copy-bucket.contract";
import {
  reminderCompetition,
  reminderRows,
  WORKER,
} from "@/server/modules/reminders/testing";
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
  it("accounts for every previous schedule, leaving unactivated media disabled and wiring off-site copy behind a switch", () => {
    expect(Object.keys(NIGHTLY_SCHEDULE_DISPOSITION).sort()).toEqual(
      SCHEDULES.map(({ name }) => name).sort()
    );
    expect(
      Object.entries(NIGHTLY_SCHEDULE_DISPOSITION)
        .filter(([, disposition]) => disposition === "disabled")
        .map(([name]) => name)
    ).toEqual(["files.backfill_essay_pdfs"]);
    expect(NIGHTLY_SCHEDULE_DISPOSITION.offsite_copy).toBe(
      "nightly.offsite_copy"
    );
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
    expect(failed("nightly.offsite_copy", 1)).toMatchObject({
      status: "pending",
      availableAt: new Date("2027-01-14T22:15:00.000Z"),
    });
    expect(failed("nightly.offsite_copy", 2)).toMatchObject({
      status: "pending",
      availableAt: new Date("2027-01-14T22:30:00.000Z"),
    });
    expect(failed("nightly.offsite_copy", 3)).toMatchObject({
      status: "failed",
    });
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

  it("repairs later subjects and definitions despite an exhausted reminder page", async () => {
    const h = await createHarness({ now: SLOT });
    const first = await reminderCompetition(h);
    h.clock.advance({ seconds: 1 });
    const second = await reminderCompetition(h, { name: "Whiskers and Wings" });
    await h.db.execute(
      sql`CREATE TABLE reminder_test_blocker (subject_id uuid PRIMARY KEY)`
    );
    await h.db.execute(
      sql`INSERT INTO reminder_test_blocker VALUES (${first.id})`
    );
    await h.db.execute(sql`CREATE FUNCTION reject_reminder() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.reminder_name = 'entry_submission_due' AND EXISTS (
        SELECT 1 FROM reminder_test_blocker WHERE subject_id = NEW.subject_id
      ) THEN RAISE EXCEPTION 'Planner unavailable'; END IF; RETURN NEW; END; $$`);
    await h.db
      .execute(sql`CREATE TRIGGER reject_reminder BEFORE INSERT ON reminder_job
      FOR EACH ROW EXECUTE FUNCTION reject_reminder()`);

    const monitor = vi.fn();
    await runNightly(h.deps, SLOT, async () => {});
    await drainUntilIdle(h.deps, { monitor });
    expect(await reminderRows(h, first.id)).toEqual([]);
    expect(await reminderRows(h, second.id)).toHaveLength(2);
    expect(
      await h.db.$count(
        reminderJob,
        and(
          eq(reminderJob.reminderName, "school_round_shortlist_due"),
          eq(reminderJob.subjectId, first.id)
        )
      )
    ).toBe(2);
    expect(await nightlyStatus(h.deps, SLOT)).toBe("running");
    h.clock.advance({ minutes: 5 });
    await drainUntilIdle(h.deps, { monitor });
    h.clock.advance({ minutes: 5 });
    const settled = await drainUntilIdle(h.deps, { monitor });
    expect(settled.failed).toBe(1);
    expect(await reminderRows(h, second.id)).toHaveLength(2);
    expect(await nightlyStatus(h.deps, SLOT)).toBe("failed");
    expect(monitor.mock.calls).toEqual([
      [nightlyRunId(SLOT), "in_progress"],
      [nightlyRunId(SLOT), "error"],
    ]);
  });

  it("reports an abandoned retention run as failed after its delayed step exhausts retries", async () => {
    const h = await createHarness({ now: SLOT });
    await h.settings.set("retention.enforce", true);
    await h.db
      .execute(sql`INSERT INTO captured_message (id, channel, to_address, subject, body_text, created_at)
      VALUES (gen_random_uuid(), 'email', 'test@example.test', 'subject', 'body', '2026-10-01T00:00:00Z')`);
    await h.db.execute(sql`CREATE TABLE retention_test_blocker (
      message_id uuid REFERENCES captured_message(id))`);
    await h.db.execute(
      sql`INSERT INTO retention_test_blocker SELECT id FROM captured_message`
    );

    const monitor = vi.fn();
    await runNightly(h.deps, SLOT, async () => {});
    await drainUntilIdle(h.deps, { monitor });
    expect(await nightlyStatus(h.deps, SLOT)).toBe("running");

    // Recover stale committed counts without resuming the interrupted page.
    h.clock.advance({ hours: 3 });
    await h.db.execute(sql`DROP TABLE retention_test_blocker`);
    await h.as(WORKER).runRetentionSweep();
    await drainUntilIdle(h.deps, { monitor });
    expect(await nightlyStatus(h.deps, SLOT)).toBe("running");
    h.clock.advance({ minutes: 30 });
    const report = await drainUntilIdle(h.deps, { monitor });
    expect(report.failed).toBe(1);
    expect(await nightlyStatus(h.deps, SLOT)).toBe("failed");
    expect(monitor.mock.calls).toEqual([
      [nightlyRunId(SLOT), "in_progress"],
      [nightlyRunId(SLOT), "error"],
    ]);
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
    expect(await nightlyStatus(h.deps, SLOT)).toBe("missing");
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

  const OFFSITE_PRODUCTION_ENV = {
    APP_ENV: "production",
    OFFSITE_COPY_ENABLED: "true",
    OFFSITE_SOURCE_BUCKETS: "foa-files-prod",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    OFFSITE_R2_ACCESS_KEY_ID: "r2-read-key",
    OFFSITE_R2_SECRET_ACCESS_KEY: "r2-read-secret",
    B2_S3_ENDPOINT: "https://s3.eu-central-003.backblazeb2.com",
    B2_REGION: "eu-central-003",
    B2_BUCKET: "foa-offsite",
    B2_KEY_ID: "b2-key-id",
    B2_APPLICATION_KEY: "b2-application-key",
  };

  it("does not schedule or run off-site copy by default when OFFSITE_COPY_ENABLED is unset or false", async () => {
    for (const env of [
      { APP_ENV: "production" },
      { ...OFFSITE_PRODUCTION_ENV, OFFSITE_COPY_ENABLED: "false" },
    ]) {
      const h = await createHarness({ now: SLOT });
      const connect = vi.fn(() => {
        throw new Error("no bucket should be opened");
      });
      const deps: OutboxDeps = { ...h.deps, offsiteCopy: { env, connect } };

      await runNightly(deps, SLOT, async () => {});
      const rows = await h.db
        .select({ handler: outbox.handler })
        .from(outbox)
        .where(eq(outbox.handler, "nightly.offsite_copy"));
      expect(rows).toEqual([]);

      await drainUntilIdle(deps, { errors: h.errors });
      expect(connect).not.toHaveBeenCalled();
      expect(h.errors.reported).toEqual([]);
      expect(await nightlyStatus(h.deps, SLOT)).toBe("complete");
    }
  });

  it("schedules and runs off-site copy when OFFSITE_COPY_ENABLED is true", async () => {
    const h = await createHarness({ now: SLOT });
    const r2 = new FakeCopyBucket({ clock: h.clock });
    const b2 = new FakeCopyBucket({ clock: h.clock });
    await r2.write({
      bucket: "foa-files-prod",
      key: "avatar/a",
      body: streamOf(new Uint8Array([1, 2, 3])),
      sizeBytes: 3,
      contentType: "image/png",
      contentMd5: null,
      metadata: {},
    });
    const deps: OutboxDeps = {
      ...h.deps,
      offsiteCopy: {
        env: OFFSITE_PRODUCTION_ENV,
        connect: () => ({ source: r2, target: b2 }),
      },
    };

    await runNightly(deps, SLOT, async () => {});
    const scheduled = await h.db
      .select({ handler: outbox.handler, status: outbox.status })
      .from(outbox)
      .where(eq(outbox.handler, "nightly.offsite_copy"));
    expect(scheduled).toEqual([
      { handler: "nightly.offsite_copy", status: "pending" },
    ]);

    const report = await drainUntilIdle(deps, { errors: h.errors });
    expect(report.failed).toBe(0);
    expect(
      await b2.exists({ bucket: "foa-offsite", key: "foa-files-prod/avatar/a" })
    ).toBe(true);
    expect(h.errors.reported).toEqual([]);
    const [done] = await h.db
      .select({ status: outbox.status })
      .from(outbox)
      .where(eq(outbox.handler, "nightly.offsite_copy"));
    expect(done).toEqual({ status: "dispatched" });
  });

  it("fails loudly with OffsiteCopyNotConfiguredError when switched on in production without credentials", async () => {
    const h = await createHarness({ now: SLOT });
    const connect = vi.fn(() => {
      throw new Error("no bucket should be opened");
    });
    const deps: OutboxDeps = {
      ...h.deps,
      offsiteCopy: {
        env: {
          APP_ENV: "production",
          OFFSITE_COPY_ENABLED: "true",
          B2_KEY_ID: "b2-secret-key-id",
        },
        connect,
      },
    };

    await runNightly(deps, SLOT, async () => {});
    await drainUntilIdle(deps, { errors: h.errors });
    expect(connect).not.toHaveBeenCalled();

    // Retries at +15m and +30m, then reports on the final attempt.
    h.clock.advance({ minutes: 15 });
    await drainUntilIdle(deps, { errors: h.errors });
    expect(h.errors.reported).toEqual([]);

    h.clock.advance({ minutes: 30 });
    const finalReport = await drainUntilIdle(deps, { errors: h.errors });
    expect(finalReport.failed).toBe(1);

    const [row] = await h.db
      .select({ status: outbox.status, lastError: outbox.lastError })
      .from(outbox)
      .where(eq(outbox.handler, "nightly.offsite_copy"));
    expect(row?.status).toBe("failed");
    expect(row?.lastError).toContain("OffsiteCopyNotConfiguredError");
    expect(row?.lastError).toContain("OFFSITE_SOURCE_BUCKETS is not set");
    expect(row?.lastError).toContain("B2_APPLICATION_KEY is not set");
    expect(row?.lastError).not.toContain("b2-secret-key-id");

    expect(h.errors.reported).toContainEqual(
      expect.objectContaining({
        error: expect.any(OffsiteCopyNotConfiguredError),
        tags: { job: "offsite_copy", where: "offsite_copy" },
        extra: {
          problems: expect.arrayContaining([
            "OFFSITE_SOURCE_BUCKETS is not set",
            "B2_APPLICATION_KEY is not set",
          ]),
        },
      })
    );
    expect(JSON.stringify(h.errors.reported)).not.toContain("b2-secret-key-id");
  });
});
