import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import type { AppDb } from "@/server/db/app-db";
import {
  auditLog,
  capturedMessage,
  fileAsset,
  retentionRunProgress,
  verification,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { emitOnce } from "@/server/outbox/emit";
import { EICAR_TEST_BYTES } from "@/test/eicar";
import { createHarness, TEST_FILES, type Harness } from "@/test/harness";

import { runScheduledRetentionPage, SWEEP_BATCH } from "./sweep";
import type { ScheduledRetentionCursor } from "./sweep";

const WORKER = { kind: "system", process: "worker" } as const;

/** Simulate the nightly driver's transactional continuation adapter. */
function scheduled(h: Harness) {
  const runId = uuidv7(h.clock.now());
  const occurrence = h.clock.now().toISOString();
  let cursor: ScheduledRetentionCursor | undefined = { phase: 0 };
  let eventId = uuidv7(h.clock.now());
  let successorEventId = uuidv7(h.clock.now());
  async function page({ failAfterSave = false } = {}) {
    if (!cursor) throw new Error("No scheduled step");
    const current = {
      runId,
      eventId,
      successorEventId,
      ...cursor,
    };
    let next: ScheduledRetentionCursor | undefined;
    async function saveNext(tx: AppDb, value: ScheduledRetentionCursor) {
      await emitOnce(
        tx,
        h.clock,
        {
          type: "nightly.privacy_retention",
          aggregate: { type: "nightly_run", id: runId },
          payload: { occurrence, runId, ...value },
        },
        current.successorEventId
      );
      next = value;
      if (failAfterSave) throw new Error("Could not save successor");
    }
    const execute = () =>
      runScheduledRetentionPage(
        { ...h.deps, actor: WORKER },
        current,
        saveNext
      );
    await execute();
    cursor = next;
    eventId = current.successorEventId;
    successorEventId = uuidv7(h.clock.now());
    return execute;
  }
  return {
    runId,
    page,
    get cursor() {
      return cursor;
    },
    async finish() {
      for (let steps = 0; cursor; steps++) {
        if (steps > 50) throw new Error("Did not finish within bounded steps");
        await page();
      }
    },
  };
}

async function capturedCount(h: Harness) {
  return await h.db.$count(capturedMessage);
}

describe("scheduled retention", () => {
  it("commits one batch at a time; replays neither remove the next page nor double-count the first", async () => {
    const h = await createHarness();
    await h.settings.set("retention.enforce", true);
    await h.db
      .execute(sql`INSERT INTO captured_message (id, channel, to_address, subject, body_text, created_at)
      SELECT gen_random_uuid(), 'email', 'test@example.test', 'subject', 'body', ${h.clock.now().toISOString()}::timestamptz
      FROM generate_series(1, ${SWEEP_BATCH + 1})`);
    h.clock.advance({ days: 31 });

    const run = scheduled(h);
    await run.page(); // verification policy
    await run.page(); // session policy
    await expect(run.page({ failAfterSave: true })).rejects.toThrow(
      "Could not save successor"
    );
    expect(await capturedCount(h)).toBe(SWEEP_BATCH + 1);
    const replay = await run.page(); // first captured-message page
    expect(await capturedCount(h)).toBe(1);
    await replay();
    expect(await capturedCount(h)).toBe(1);

    await run.finish();
    expect(await capturedCount(h)).toBe(0);
    expect(
      await h.db.$count(
        retentionRunProgress,
        eq(retentionRunProgress.id, run.runId)
      )
    ).toBe(0);
    const audit = await h.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityId, run.runId),
          eq(auditLog.action, "privacy.retention_run")
        )
      );
    expect(audit).toEqual([
      {
        after: expect.objectContaining({
          dryRun: false,
          policies: expect.objectContaining({
            capturedMessages: {
              deleted: SWEEP_BATCH + 1,
              anonymised: 0,
              held: 0,
              retainedByFloor: 0,
            },
          }),
        }),
      },
    ]);
  });

  it("recovers an interrupted enforcing run's committed counts and refuses to restart its stale pages", async () => {
    const h = await createHarness();
    await h.settings.set("retention.enforce", true);
    await h.db
      .execute(sql`INSERT INTO captured_message (id, channel, to_address, subject, body_text, created_at)
      SELECT gen_random_uuid(), 'email', 'test@example.test', 'subject', 'body', ${h.clock.now().toISOString()}::timestamptz
      FROM generate_series(1, ${SWEEP_BATCH + 1})`);
    h.clock.advance({ days: 31 });
    const interrupted = scheduled(h);
    await interrupted.page();
    await interrupted.page();
    await interrupted.page();
    expect(await capturedCount(h)).toBe(1);
    h.clock.advance({ hours: 3 });

    const next = scheduled(h);
    await next.page(); // starting another run recovers the stale checkpoint
    // The stale continuation must fail, not report a successful run.
    await expect(interrupted.page()).rejects.toThrow("Retention run abandoned");
    expect(await capturedCount(h)).toBe(1);
    const audit = await h.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityId, interrupted.runId),
          eq(auditLog.action, "privacy.retention_run")
        )
      );
    expect(audit).toEqual([
      {
        after: expect.objectContaining({
          dryRun: false,
          outcome: "abandoned",
          policies: expect.objectContaining({
            capturedMessages: {
              deleted: SWEEP_BATCH,
              anonymised: 0,
              held: 0,
              retainedByFloor: 0,
            },
          }),
        }),
      },
    ]);

    await next.finish();
    expect(await capturedCount(h)).toBe(0);
  });

  it("a dry run checkpoints counts only, preserving exact expiry cursors and reporting a single aggregate", async () => {
    const h = await createHarness();
    const cutoff = new Date(h.clock.now().getTime() - 86_400_000);
    await h.db
      .execute(sql`INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
      SELECT gen_random_uuid(), 'synthetic-code', 'value-' || n,
        ${cutoff.toISOString()}::timestamptz + CASE
          WHEN n <= ${SWEEP_BATCH} THEN INTERVAL '-1 microsecond'
          WHEN n = ${SWEEP_BATCH + 1} THEN INTERVAL '0'
          ELSE INTERVAL '1 microsecond' END,
        now(), now()
      FROM generate_series(1, ${SWEEP_BATCH + 2}) AS n`);
    const run = scheduled(h);
    const replay = await run.page();
    expect(run.cursor?.anchor).toBeDefined();
    await replay();
    // A dry run stays a dry run if enforcement is enabled mid-run.
    await h.settings.set("retention.enforce", true);
    await run.finish();

    expect(await h.db.$count(verification)).toBe(SWEEP_BATCH + 2);
    const audit = await h.db
      .select({
        action: auditLog.action,
        after: auditLog.after,
        before: auditLog.before,
      })
      .from(auditLog)
      .where(eq(auditLog.entityId, run.runId));
    const pages = audit.filter(
      ({ action }) => action === "privacy.retention_page_counted"
    );
    expect(pages).toEqual(
      expect.arrayContaining([
        {
          action: "privacy.retention_page_counted",
          before: null,
          after: {
            dryRun: true,
            policies: {
              expiredVerifications: {
                deleted: SWEEP_BATCH,
                held: 0,
                anonymised: 0,
                retainedByFloor: 0,
              },
            },
          },
        },
        {
          action: "privacy.retention_page_counted",
          before: null,
          after: {
            dryRun: true,
            policies: {
              expiredVerifications: {
                deleted: 1,
                held: 0,
                anonymised: 0,
                retainedByFloor: 0,
              },
            },
          },
        },
      ])
    );
    expect(JSON.stringify(audit)).not.toContain("synthetic-code");
    expect(
      audit.filter(({ action }) => action === "privacy.retention_run")
    ).toEqual([
      {
        action: "privacy.retention_run",
        before: null,
        after: expect.objectContaining({
          dryRun: true,
          policies: expect.objectContaining({
            expiredVerifications: {
              deleted: SWEEP_BATCH + 1,
              held: 0,
              anonymised: 0,
              retainedByFloor: 0,
            },
          }),
        }),
      },
    ]);
  });

  it("rechecks legal holds before a staged purge and retains the committed count through a storage failure", async () => {
    const h = await createHarness();
    await h.settings.set("retention.enforce", true);
    const owner = await h.seed.member();
    const app = h.as(await h.signIn(owner));
    const upload = await app.requestUpload({
      purpose: "test_upload",
      contentType: "application/pdf",
      sizeBytes: EICAR_TEST_BYTES.length,
    });
    if (!upload.ok) throw new Error(upload.error);
    await h.storage.put(upload.uploadUrl, EICAR_TEST_BYTES, upload.headers);
    expect(await app.completeUpload({ fileId: upload.fileId })).toMatchObject({
      ok: true,
    });
    await h.drain();
    const key = `local/quarantine/${upload.fileId}`;
    h.clock.advance({ days: 31 });

    const run = scheduled(h);
    for (let pages = 0; run.cursor?.purgeId !== upload.fileId; pages++) {
      if (pages > 15) throw new Error("File was not staged");
      await run.page();
    }
    expect(
      await h.db
        .select({ pending: fileAsset.quarantinePurgePending })
        .from(fileAsset)
    ).toEqual([{ pending: true }]);
    expect(h.storage.keys(TEST_FILES.bucket)).toEqual([key]);

    const remove = vi
      .spyOn(h.storage, "delete")
      .mockRejectedValueOnce(new Error("Storage unavailable"));
    await expect(run.page()).rejects.toThrow("Storage unavailable");
    expect(h.storage.keys(TEST_FILES.bucket)).toEqual([key]);
    remove.mockRestore();

    h.cookies.clear();
    const admin = h.as(await h.signIn(await h.seed.superAdmin()));
    const hold = await admin.placeLegalHold({
      subjectType: "user",
      subjectId: owner.id,
      reason: "Pending inquiry",
    });
    if (!hold.ok) throw new Error(hold.error);
    const replay = await run.page();
    await replay();
    await run.finish();
    expect(h.storage.keys(TEST_FILES.bucket)).toEqual([key]);
    expect(await h.db.$count(fileAsset)).toBe(1);
    const [audit] = await h.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "privacy.retention_run"),
          eq(auditLog.entityId, run.runId)
        )
      );
    expect(audit?.after).toMatchObject({
      dryRun: false,
      policies: { quarantinedFiles: { deleted: 0, held: 1 } },
    });

    await admin.releaseLegalHold({ holdId: hold.holdId });
    const later = scheduled(h);
    for (let pages = 0; later.cursor?.purgeId !== upload.fileId; pages++) {
      if (pages > 15) throw new Error("File was not staged");
      await later.page();
    }
    // The storage operation succeeded, but the DB did not commit its
    // delete/count/continuation. Replay completes that same staged intent.
    await expect(later.page({ failAfterSave: true })).rejects.toThrow(
      "Could not save successor"
    );
    expect(await h.db.$count(fileAsset)).toBe(1);
    expect(h.storage.keys(TEST_FILES.bucket)).toEqual([]);
    await later.finish();
    expect(await h.db.$count(fileAsset)).toBe(0);
    expect(h.storage.keys(TEST_FILES.bucket)).toEqual([]);
    const [laterAudit] = await h.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "privacy.retention_run"),
          eq(auditLog.entityId, later.runId)
        )
      );
    expect(laterAudit?.after).toMatchObject({
      dryRun: false,
      policies: { quarantinedFiles: { deleted: 1, held: 0 } },
    });
  });
});
