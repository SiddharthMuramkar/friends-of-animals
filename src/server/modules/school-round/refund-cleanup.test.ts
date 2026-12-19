import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  competition,
  entry,
  paymentReviewCase,
  registration,
  schoolRoundPick,
} from "@/server/db/schema";
import { submittedImage } from "@/server/modules/entries/testing";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import {
  capturedBatch,
  chequePaidBatch,
  REASON,
} from "@/server/modules/payments/refunds/testing";
import {
  enrol,
  openOrder,
  reviewCasesOf,
  schoolWithStudents,
  signInStaff,
} from "@/server/modules/payments/testing";
import { createHarness, type Harness } from "@/test/harness";

import {
  categoryOf,
  createdEntry,
  enterSchoolJudging,
  pastShortlistDeadline,
  readyRound,
  type RoundWorld,
} from "./testing";

type PaidRoundWorld = RoundWorld & {
  batchId: string;
  orderId: string;
  paymentId: string;
};

/**
 * A school with `students` paid & confirmed via the gateway, entries
 * submitted for `submit` (from 1), and its competition moved into
 * `school_judging` so the school round is open.
 */
async function paidSchoolInJudging(
  h: Harness,
  {
    students = 3,
    submit = [1, 2, 3],
    shortlistOnly = false,
  }: {
    students?: number;
    submit?: number[];
    shortlistOnly?: boolean;
  } = {}
): Promise<PaidRoundWorld> {
  const paid = await capturedBatch(h, { students });
  const { school } = paid;
  const forStudent = (n: number) => ({
    actor: school.coordinator.actor,
    registrationId: school.registrationIds[n - 1]!,
  });
  const codes: Record<number, string> = {};
  for (const n of submit) {
    codes[n] = await submittedImage(h, forStudent(n));
  }
  await h.drain();
  if (shortlistOnly) {
    await h.db
      .update(competition)
      .set({ digitalScope: "shortlist_only" })
      .where(eq(competition.id, school.competition.id));
  }
  await enterSchoolJudging(h, school.competition.id);
  const entryIds: Record<number, string> = {};
  for (const [n, entryCode] of Object.entries(codes)) {
    const [row] = await h.db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.code, entryCode));
    entryIds[Number(n)] = row!.id;
  }
  return {
    ...school,
    unconfirmedIds: [],
    forStudent,
    entryIds,
    ref: school.ids,
    batchId: paid.batchId,
    orderId: paid.orderId,
    paymentId: paid.paymentId,
  };
}

/** Requests, approves and settles a gateway refund for the listed registrations. */
async function settleGatewayRefund(
  h: Harness,
  batchId: string,
  registrationIds: string[]
): Promise<string> {
  const staff = await signInStaff(h, "staff_admin");
  const asked = await h
    .as(staff.actor)
    .requestRefund({ batchId, registrationIds, reason: REASON });
  if (!asked.ok) throw new Error(`requestRefund: ${JSON.stringify(asked)}`);
  const finance = await signInStaff(h, "finance");
  const approved = await h
    .as(finance.actor)
    .approveRefund({ refundId: asked.refundId });
  if (!approved.ok) {
    throw new Error(`approveRefund: ${JSON.stringify(approved)}`);
  }
  await h.drain();
  return asked.refundId;
}

async function entryStatuses(h: Harness, ids: string[]) {
  const rows = await h.db
    .select({ id: entry.id, status: entry.status })
    .from(entry)
    .where(inArray(entry.id, ids));
  return Object.fromEntries(rows.map((row) => [row.id, row.status]));
}

describe("school round refund cleanup (school-round-14)", () => {
  it("excludes a refunded picked student from the round view and allows coordinator finalisation", async () => {
    const h = await createHarness();
    const school = await paidSchoolInJudging(h, {
      students: 3,
      submit: [1, 2, 3],
    });
    await readyRound(h, school);

    await settleGatewayRefund(h, school.batchId, [school.registrationIds[0]!]);

    const coordinator = h.as(school.coordinator.actor);
    const view = await coordinator.getSchoolRound(school.ref);
    expect(view.ok).toBe(true);
    if (!view.ok) throw new Error(view.error);
    expect(view.round.entryCount).toBe(2);
    expect(view.round.blockers).toEqual([]);
    const visibleIds = view.round.categories.flatMap((c) =>
      c.entries.map((e) => e.entryId)
    );
    expect(visibleIds).not.toContain(school.entryIds[1]);
    expect(visibleIds).toHaveLength(2);

    const finalised = await coordinator.finaliseSchoolRound({
      ...school.ref,
      judgingAttested: true,
    });
    expect(finalised).toMatchObject({
      ok: true,
      shortlisted: 1,
      notShortlisted: 1,
    });
    expect(
      await entryStatuses(h, [
        school.entryIds[1]!,
        school.entryIds[2]!,
        school.entryIds[3]!,
      ])
    ).toEqual({
      [school.entryIds[1]!]: "submitted",
      [school.entryIds[2]!]: "submitted_to_foa",
      [school.entryIds[3]!]: "not_shortlisted",
    });

    const categoryId = await categoryOf(h, school, "photography");
    expect(categoryId).toBeTruthy();
  });

  it("clears the refunded student's pick on online refund settlement so rank 1 can be reassigned in shortlist-only mode and finalised", async () => {
    const h = await createHarness();
    const school = await paidSchoolInJudging(h, {
      students: 3,
      submit: [],
      shortlistOnly: true,
    });
    const coordinator = h.as(school.coordinator.actor);
    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
    });
    const certified = await coordinator.certifyConduct(school.ref);
    if (!certified.ok) throw new Error(JSON.stringify(certified));

    const first = await createdEntry(h, school, 1, { position: 1 });
    await h.drain();

    await settleGatewayRefund(h, school.batchId, [school.registrationIds[0]!]);

    expect(
      await h.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    const replacement = await createdEntry(h, school, 2, { position: 1 });
    await h.drain();

    const finalised = await coordinator.finaliseSchoolRound({
      ...school.ref,
      judgingAttested: true,
    });
    expect(finalised).toMatchObject({
      ok: true,
      shortlisted: 1,
      notShortlisted: 1,
    });
    expect(
      await entryStatuses(h, [first.entryId, replacement.entryId])
    ).toEqual({
      [first.entryId]: "school_shortlisted",
      [replacement.entryId]: "submitted_to_foa",
    });
  });

  it("allows a manager to close an overdue round on behalf after a picked student is refunded", async () => {
    const h = await createHarness();
    const school = await paidSchoolInJudging(h, {
      students: 3,
      submit: [],
      shortlistOnly: true,
    });
    const first = await createdEntry(h, school, 1, { position: 1 });
    const second = await createdEntry(h, school, 2, { position: 2 });
    await h.drain();

    await pastShortlistDeadline(h);
    await settleGatewayRefund(h, school.batchId, [school.registrationIds[0]!]);

    const view = await h
      .as(school.coordinator.actor)
      .getSchoolRound(school.ref);
    if (!view.ok) throw new Error(view.error);
    const manager = h.as(
      await signedInWith(h, managerOf(school.competition.id))
    );
    const closed = await manager.closeSchoolRoundOnBehalf({
      competitionId: school.competition.id,
      roundId: view.round.id,
      reason: "Closing overdue round after student refund",
    });
    expect(closed).toEqual({ ok: true, shortlisted: 1, notShortlisted: 1 });
    expect(await entryStatuses(h, [first.entryId, second.entryId])).toEqual({
      [first.entryId]: "school_shortlisted",
      [second.entryId]: "submitted_to_foa",
    });
  });

  it("refuses picking a refunded entry and allows reassigning its vacated rank in all-participants mode", async () => {
    const h = await createHarness();
    const school = await paidSchoolInJudging(h, {
      students: 3,
      submit: [1, 2, 3],
    });
    const categoryId = await readyRound(h, school);

    await settleGatewayRefund(h, school.batchId, [school.registrationIds[0]!]);

    const coordinator = h.as(school.coordinator.actor);
    expect(
      await coordinator.saveShortlist({
        ...school.ref,
        categoryId,
        picks: [{ entryId: school.entryIds[1]!, position: 1 }],
      })
    ).toEqual({
      ok: false,
      error: "shortlist_invalid",
      problems: [{ code: "unknown_entry", entryId: school.entryIds[1]! }],
    });

    expect(
      await coordinator.saveShortlist({
        ...school.ref,
        categoryId,
        picks: [
          { entryId: school.entryIds[3]!, position: 1 },
          { entryId: school.entryIds[2]!, position: 2 },
        ],
      })
    ).toEqual({ ok: true });

    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 2, notShortlisted: 0 });
  });

  it("clears stale picks on offline manual refund settlement so rank 1 can be reassigned", async () => {
    const h = await createHarness();
    const paid = await chequePaidBatch(h, { students: 2 });
    const { school } = paid;
    await h.db
      .update(competition)
      .set({ digitalScope: "shortlist_only" })
      .where(eq(competition.id, school.competition.id));
    await enterSchoolJudging(h, school.competition.id);
    const roundWorld: RoundWorld = {
      ...school,
      unconfirmedIds: [],
      forStudent: (n) => ({
        actor: school.coordinator.actor,
        registrationId: school.registrationIds[n - 1]!,
      }),
      entryIds: {},
      ref: school.ids,
    };

    const first = await createdEntry(h, roundWorld, 1, { position: 1 });
    await h.drain();

    const staff = await signInStaff(h, "staff_admin");
    const asked = await h.as(staff.actor).requestRefund({
      batchId: paid.batchId,
      registrationIds: [school.registrationIds[0]!],
      reason: REASON,
    });
    if (!asked.ok) throw new Error(JSON.stringify(asked));
    const finance = await signInStaff(h, "finance");
    const approved = await h
      .as(finance.actor)
      .approveRefund({ refundId: asked.refundId });
    if (!approved.ok) throw new Error(JSON.stringify(approved));
    const recorded = await h.as(finance.actor).recordManualRefund({
      refundId: asked.refundId,
      method: "bank_transfer",
      reference: "UTIB0009988776",
    });
    expect(recorded).toEqual({ ok: true, status: "refunded" });

    expect(
      await h.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    const replacement = await createdEntry(h, roundWorld, 2, { position: 1 });
    expect(replacement.entryId).toBeTruthy();
  });

  it("clears stale picks on dashboard refund settlement so rank 1 can be reassigned", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 1 });
    const { batchId, orderId } = await openOrder(school);
    const { paymentId } = h.gateway.capture(orderId, {
      amount: { amountMinor: 1_200n, currency: "USD" },
    });
    expect(
      await h
        .as(h.visitor())
        .receiveGatewayWebhook(
          h.gateway.webhook({ type: "payment.captured", orderId })
        )
    ).toEqual({ ok: true, outcome: "needs_review" });
    const [review] = await reviewCasesOf(h, batchId);
    if (!review) throw new Error("No review case");
    await h.db
      .update(paymentReviewCase)
      .set({ currency: "INR" })
      .where(eq(paymentReviewCase.id, review.id));
    const finance = h.as((await signInStaff(h, "finance")).actor);
    expect(
      await finance.resolvePaymentReviewCase({
        caseId: review.id,
        outcome: "confirm",
        reason: "Finance accepted the original receipt.",
      })
    ).toEqual({ ok: true, batchStatus: "captured" });
    await h.db
      .update(paymentReviewCase)
      .set({ currency: "USD", refundDue: true })
      .where(eq(paymentReviewCase.id, review.id));

    const secondRegId = await enrol(h, school, 2);
    const secondOrder = await openOrder(school);
    h.gateway.capture(secondOrder.orderId);
    expect(
      await h.as(h.visitor()).receiveGatewayWebhook(
        h.gateway.webhook({
          type: "payment.captured",
          orderId: secondOrder.orderId,
        })
      )
    ).toEqual({ ok: true, outcome: "captured" });

    await h.db
      .update(competition)
      .set({ digitalScope: "shortlist_only" })
      .where(eq(competition.id, school.competition.id));
    await enterSchoolJudging(h, school.competition.id);
    const allRegIds = [...school.registrationIds, secondRegId];
    const roundWorld: RoundWorld = {
      ...school,
      registrationIds: allRegIds,
      unconfirmedIds: [],
      forStudent: (n) => ({
        actor: school.coordinator.actor,
        registrationId: allRegIds[n - 1]!,
      }),
      entryIds: {},
      ref: school.ids,
    };

    const first = await createdEntry(h, roundWorld, 1, { position: 1 });
    await h.drain();

    const reference = "rfnd_dashboard_school_round";
    h.gateway.addDashboardRefund({
      id: reference,
      paymentId,
      amountMinor: 1_200n,
      currency: "USD",
      status: "processed",
      notes: {},
    });
    const financeAfterJudging = h.as((await signInStaff(h, "finance")).actor);
    expect(
      await financeAfterJudging.recordDashboardRefund({
        caseId: review.id,
        reference,
      })
    ).toEqual({ ok: true });

    expect(
      await h.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    const replacement = await createdEntry(h, roundWorld, 2, { position: 1 });
    expect(replacement.entryId).toBeTruthy();
  });

  it("preserves historical picks when refunded after finalisation, and clears stale picks upon reopen so rank 1 can be reassigned", async () => {
    const h = await createHarness();
    const school = await paidSchoolInJudging(h, {
      students: 3,
      submit: [],
      shortlistOnly: true,
    });
    const coordinator = h.as(school.coordinator.actor);
    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
    });
    const certified = await coordinator.certifyConduct(school.ref);
    if (!certified.ok) throw new Error(JSON.stringify(certified));

    const first = await createdEntry(h, school, 1, { position: 1 });
    await h.drain();
    const view = await coordinator.getSchoolRound(school.ref);
    if (!view.ok) throw new Error(view.error);

    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 2 });

    // Refund student 1 after the round is already finalised.
    await settleGatewayRefund(h, school.batchId, [school.registrationIds[0]!]);

    // Historical pick row stays intact while the round remains finalised.
    expect(
      await h.db
        .select({ position: schoolRoundPick.position })
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([{ position: 1 }]);

    // Readers still consistently exclude the refunded student.
    const outcomes = await coordinator.listSchoolRoundOutcomes({
      institutionRegistrationId: school.registrationId,
    });
    expect(outcomes.ok).toBe(true);
    if (!outcomes.ok) throw new Error(outcomes.error);
    expect(outcomes.outcomes.map((o) => o.registrationId)).not.toContain(
      school.registrationIds[0]
    );

    // Reopen the round: stale non-confirmed pick must be cleared so position 1 is free.
    const manager = h.as(
      await signedInWith(h, managerOf(school.competition.id))
    );
    expect(
      await manager.reopenSchoolRound({
        competitionId: school.competition.id,
        roundId: view.round.id,
      })
    ).toEqual({ ok: true, status: "open" });

    expect(
      await h.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    const replacement = await createdEntry(h, school, 2, { position: 1 });
    await h.drain();
    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });
    expect(await entryStatuses(h, [replacement.entryId])).toEqual({
      [replacement.entryId]: "submitted_to_foa",
    });
  });

  it("ignores pre-existing stale pick rows for refunded registrations during finalisation and close-on-behalf", async () => {
    const h = await createHarness();
    const school = await paidSchoolInJudging(h, {
      students: 3,
      submit: [1, 2, 3],
    });
    await readyRound(h, school);

    // Simulate a legacy pre-fix state where registration became refunded
    // while its school_round_pick row remained in the table.
    await h.db
      .update(registration)
      .set({ status: "refunded" })
      .where(eq(registration.id, school.registrationIds[0]!));

    expect(
      await h.db
        .select({ position: schoolRoundPick.position })
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, school.entryIds[1]!))
    ).toEqual([{ position: 1 }]);

    await pastShortlistDeadline(h);
    const view = await h
      .as(school.coordinator.actor)
      .getSchoolRound(school.ref);
    if (!view.ok) throw new Error(view.error);
    expect(view.round.blockers).toEqual([]);

    const manager = h.as(
      await signedInWith(h, managerOf(school.competition.id))
    );
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: school.competition.id,
        roundId: view.round.id,
        reason: "Closing overdue round with legacy stale pick row",
      })
    ).toEqual({ ok: true, shortlisted: 1, notShortlisted: 1 });
  });
});
