import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { ledgerLine } from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

import {
  expenseEntry,
  ledgerAudit,
  postingRows,
  requestRow,
  requestRows,
  signInAs,
  stepUp,
  twoFinanceUsers,
  type Staff,
} from "./testing";

// A reversal of a manual entry moving more than the threshold in settings
// (Rs 50,000 by default) waits for a second finance user; one at or below
// it posts at once.

const RS_50_000 = 5_000_000n;

async function postHighValueManualEntry(
  h: Harness,
  requester: Staff,
  approver: Staff,
  amountMinor: bigint,
  description = "High-value venue deposit"
) {
  const asked = await h
    .as(requester.actor)
    .createManualEntry(expenseEntry("2027-01-10", amountMinor, description));
  if (!asked.ok || asked.status !== "pending_approval")
    throw new Error(JSON.stringify(asked));
  const approved = await h
    .as(approver.actor)
    .approveFinanceRequest({ requestId: asked.requestId });
  if (!approved.ok || approved.seq === undefined)
    throw new Error(JSON.stringify(approved));
  return approved.seq;
}

describe("reversals above the approval threshold", () => {
  it("wait for a second finance user, refuse self-approval and duplicates, then reverse once", async () => {
    const h = await createHarness();
    const { requester, approver } = await twoFinanceUsers(h);
    const originalSeq = await postHighValueManualEntry(
      h,
      requester,
      approver,
      RS_50_000 + 1n,
      "Venue deposit for awards night"
    );

    const asked = await h.as(requester.actor).reversePosting(originalSeq);
    expect(asked).toEqual({
      ok: true,
      status: "pending_approval",
      requestId: expect.any(String),
    });
    if (!asked.ok || asked.status !== "pending_approval") return;

    // Still only the original posting; no reversal posted yet.
    expect(await postingRows(h)).toHaveLength(1);
    expect(await requestRow(h, asked.requestId)).toMatchObject({
      operation: "reversal",
      status: "pending",
      requestedByUserId: requester.userId,
      payload: {
        seq: originalSeq.toString(),
        description: "Venue deposit for awards night",
        totalMinor: (RS_50_000 + 1n).toString(),
      },
    });
    const requestedAudit = (await ledgerAudit(h)).at(-1);
    expect(requestedAudit).toMatchObject({
      action: "ledger.approval_requested",
      after: {
        operation: "reversal",
        status: "pending",
        seq: originalSeq.toString(),
        totalMinor: (RS_50_000 + 1n).toString(),
      },
    });
    expect(JSON.stringify(requestedAudit)).not.toContain(
      "Venue deposit for awards night"
    );

    // Duplicate pending reversal for the same posting is refused.
    expect(await h.as(approver.actor).reversePosting(originalSeq)).toEqual({
      ok: false,
      error: "request_pending",
    });
    expect(
      (await requestRows(h)).filter((row) => row.operation === "reversal")
    ).toHaveLength(1);

    // Listed summary exposes the reversal details for the approver.
    const listed = await h.as(approver.actor).listFinanceRequests();
    expect(listed.pending).toEqual([
      expect.objectContaining({
        id: asked.requestId,
        operation: "reversal",
        canApprove: true,
        summary: {
          kind: "reversal",
          seq: originalSeq.toString(),
          description: "Venue deposit for awards night",
          totalMinor: RS_50_000 + 1n,
        },
      }),
    ]);

    // Requester cannot approve their own reversal request.
    expect(
      await h
        .as(requester.actor)
        .approveFinanceRequest({ requestId: asked.requestId })
    ).toEqual({ ok: false, error: "self_approval" });
    expect(await postingRows(h)).toHaveLength(1);

    // Approving requires a fresh second factor, then executes the reversal.
    h.clock.advance({ minutes: 11 });
    await expect(
      h.as(approver.actor).approveFinanceRequest({ requestId: asked.requestId })
    ).rejects.toMatchObject({ code: "step_up_required" });
    await stepUp(h, approver);
    expect(
      await h
        .as(approver.actor)
        .approveFinanceRequest({ requestId: asked.requestId })
    ).toEqual({ ok: true, status: "approved", seq: 2n });

    const [original, reversed] = await postingRows(h);
    expect(reversed).toMatchObject({
      seq: 2n,
      sourceType: "reversal",
      sourceId: original!.id,
      reversalOfPostingId: original!.id,
      createdByUserId: requester.userId,
    });
    expect(
      await h.db
        .select()
        .from(ledgerLine)
        .where(eq(ledgerLine.postingId, reversed!.id))
        .orderBy(ledgerLine.lineNo)
    ).toMatchObject([
      { debitMinor: 0n, creditMinor: RS_50_000 + 1n },
      { debitMinor: RS_50_000 + 1n, creditMinor: 0n },
    ]);
    expect(await requestRow(h, asked.requestId)).toMatchObject({
      status: "approved",
      decidedByUserId: approver.userId,
      executedPostingId: reversed!.id,
    });
    expect(
      await h
        .as(approver.actor)
        .approveFinanceRequest({ requestId: asked.requestId })
    ).toEqual({ ok: false, error: "not_pending" });
    expect(await h.as(requester.actor).reversePosting(originalSeq)).toEqual({
      ok: false,
      error: "already_reversed",
    });
  });

  it("post immediately at or below the threshold and follow setting changes", async () => {
    const h = await createHarness();
    const finance = await signInAs(h);
    const atLimit = await h
      .as(finance.actor)
      .createManualEntry(expenseEntry("2027-01-10", RS_50_000));
    if (!atLimit.ok || atLimit.status !== "posted")
      throw new Error(JSON.stringify(atLimit));

    expect(await h.as(finance.actor).reversePosting(atLimit.seq)).toMatchObject(
      { ok: true, status: "posted", seq: 2n }
    );
    expect(await requestRows(h)).toEqual([]);

    // Lower threshold to Rs 100: Rs 100.01 waits, Rs 100.00 posts at once.
    const small = await h
      .as(finance.actor)
      .createManualEntry(expenseEntry("2027-01-10", 10_000n));
    const justAbove = await h
      .as(finance.actor)
      .createManualEntry(expenseEntry("2027-01-10", 10_001n));
    if (
      !small.ok ||
      small.status !== "posted" ||
      !justAbove.ok ||
      justAbove.status !== "posted"
    )
      throw new Error("Expected posted entries");

    await h.settings.set("ledger.manualEntryApprovalThresholdRupees", 100);
    expect(await h.as(finance.actor).reversePosting(small.seq)).toMatchObject({
      ok: true,
      status: "posted",
    });
    expect(
      await h.as(finance.actor).reversePosting(justAbove.seq)
    ).toMatchObject({ ok: true, status: "pending_approval" });
  });

  it("refuses a high-value reversal straight away when the current month is locked", async () => {
    const h = await createHarness();
    const { requester, approver } = await twoFinanceUsers(h);
    const originalSeq = await postHighValueManualEntry(
      h,
      requester,
      approver,
      RS_50_000 + 100n
    );
    const lock = await h
      .as(approver.actor)
      .requestPeriodLock({ month: "2027-01" });
    if (!lock.ok) throw new Error(JSON.stringify(lock));
    await h.as(requester.actor).approveFinanceRequest({
      requestId: lock.requestId,
    });

    expect(await h.as(requester.actor).reversePosting(originalSeq)).toEqual({
      ok: false,
      error: "period_locked",
    });
    expect(
      (await requestRows(h)).filter((row) => row.operation === "reversal")
    ).toEqual([]);
  });

  it("re-checks period_locked and already_reversed at approval time, leaving the request pending", async () => {
    const h = await createHarness();
    const { requester, approver } = await twoFinanceUsers(h);
    const originalSeq = await postHighValueManualEntry(
      h,
      requester,
      approver,
      RS_50_000 + 100n
    );
    const asked = await h.as(requester.actor).reversePosting(originalSeq);
    if (!asked.ok || asked.status !== "pending_approval")
      throw new Error(JSON.stringify(asked));

    // Lock the current month before approval -> refused, stays pending.
    const lock = await h
      .as(approver.actor)
      .requestPeriodLock({ month: "2027-01" });
    if (!lock.ok) throw new Error(JSON.stringify(lock));
    await h
      .as(requester.actor)
      .approveFinanceRequest({ requestId: lock.requestId });

    expect(
      await h
        .as(approver.actor)
        .approveFinanceRequest({ requestId: asked.requestId })
    ).toEqual({ ok: false, error: "period_locked" });
    expect(await requestRow(h, asked.requestId)).toMatchObject({
      status: "pending",
      executedPostingId: null,
    });

    // Unlock January, raise threshold and reverse directly -> approving stale request refuses with already_reversed.
    const unlock = await h
      .as(requester.actor)
      .requestPeriodUnlock({ month: "2027-01", reason: "Reopening to test" });
    if (!unlock.ok) throw new Error(JSON.stringify(unlock));
    await h
      .as(approver.actor)
      .approveFinanceRequest({ requestId: unlock.requestId });

    await h.settings.set("ledger.manualEntryApprovalThresholdRupees", 100_000);
    expect(
      await h.as(approver.actor).reversePosting(originalSeq)
    ).toMatchObject({ ok: true, status: "posted", seq: 2n });

    expect(
      await h
        .as(approver.actor)
        .approveFinanceRequest({ requestId: asked.requestId })
    ).toEqual({ ok: false, error: "already_reversed" });
    expect(await requestRow(h, asked.requestId)).toMatchObject({
      status: "pending",
      executedPostingId: null,
    });
    expect(await postingRows(h)).toHaveLength(2);
  });

  it("allows requesting a reversal again once a previous pending request is cancelled", async () => {
    const h = await createHarness();
    const { requester } = await twoFinanceUsers(h);
    const { approver } = await twoFinanceUsers(h);
    const originalSeq = await postHighValueManualEntry(
      h,
      requester,
      approver,
      RS_50_000 + 50n
    );
    const first = await h.as(requester.actor).reversePosting(originalSeq);
    if (!first.ok || first.status !== "pending_approval")
      throw new Error(JSON.stringify(first));
    expect(
      await h
        .as(requester.actor)
        .cancelFinanceRequest({ requestId: first.requestId })
    ).toEqual({ ok: true, status: "cancelled" });
    expect(await h.as(requester.actor).reversePosting(originalSeq)).toEqual({
      ok: true,
      status: "pending_approval",
      requestId: expect.any(String),
    });
  });
});
