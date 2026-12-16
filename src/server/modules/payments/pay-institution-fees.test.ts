import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  auditLog,
  competition,
  paymentBatch,
  paymentBatchItem,
} from "@/server/db/schema";
import { createApp } from "@/server/app";
import { DomainError } from "@/server/errors";
import { unconfiguredPaymentGateway } from "@/server/ports/payment-gateway";
import { signInReviewer } from "@/server/modules/consent-forms/testing";
import { REGISTRATION_NUMBER } from "@/server/modules/registration/domain/registration-number";
import { createHarness } from "@/test/harness";

import {
  batchRow,
  closeRegistration,
  FEE_PAISE,
  openOrder,
  registrationsOf,
  reviewCasesOf,
  schoolWithStudents,
  signInStaff,
} from "./testing";

describe("payInstitutionFees", () => {
  it("skips a pupil whose guardian withdrew and confirms the rest of the free school cohort", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 2, feePaise: 0n });
    const [withdrawn, continuing] = school.registrationIds;
    const staff = h.as((await signInReviewer(h)).actor);
    expect(
      await staff.recordSchoolGuardianWithdrawal({
        schoolReference: school.reference,
        registrationId: withdrawn!,
        purpose: "participation",
        verification: "school_confirmed",
      })
    ).toEqual({ ok: true, changed: true });

    const coordinator = h.as(school.coordinator.actor);
    expect(await coordinator.getFeesToPay(school.ids)).toMatchObject({
      ok: true,
      fees: { students: 1 },
    });
    expect(await school.pay()).toEqual({
      ok: true,
      kind: "confirmed_free",
      confirmed: 1,
      withdrawn: 1,
    });
    expect(await registrationsOf(h, school.registrationIds)).toEqual(
      expect.arrayContaining([
        { id: withdrawn, status: "enrolled", registrationNumber: null },
        {
          id: continuing,
          status: "confirmed",
          registrationNumber: expect.any(String),
        },
      ])
    );
    expect(h.gateway.orders).toEqual([]);
    expect(await coordinator.getFeesToPay(school.ids)).toMatchObject({
      ok: true,
      fees: { students: 0 },
    });
  });

  it("opens one gateway order for the sum of every unpaid student's fee, with one batch item per registration", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 3 });

    const result = await school.pay();

    expect(result).toMatchObject({ ok: true, kind: "checkout" });
    if (!result.ok || result.kind !== "checkout") return;
    expect(h.gateway.orders).toEqual([
      {
        orderId: result.checkout.orderId,
        amount: { amountMinor: 3n * FEE_PAISE, currency: "INR" },
        receipt: result.batchId,
        notes: { batchId: result.batchId, reference: school.reference },
      },
    ]);
    expect(result.checkout).toEqual({
      gateway: "fake",
      orderId: result.checkout.orderId,
      amount: { amountMinor: 150_000n, currency: "INR" },
      description: `Fees for 3 students in Paws on the Pavement (${school.reference})`,
      publicKey: null,
    });
    expect(await batchRow(h, result.batchId)).toMatchObject({
      route: "institution",
      institutionId: school.institutionId,
      institutionRegistrationId: school.registrationId,
      competitionId: school.competition.id,
      payerUserId: school.coordinator.userId,
      status: "order_created",
      amountMinor: 150_000n,
      currency: "INR",
      gateway: "fake",
      gatewayOrderId: result.checkout.orderId,
      capturedAt: null,
    });
    const items = await h.db
      .select()
      .from(paymentBatchItem)
      .where(eq(paymentBatchItem.batchId, result.batchId));
    expect(
      items.map(({ registrationId, amountMinor, releasedAt }) => ({
        registrationId,
        amountMinor,
        releasedAt,
      }))
    ).toEqual(
      school.registrationIds.toSorted().map((registrationId) => ({
        registrationId,
        amountMinor: FEE_PAISE,
        releasedAt: null,
      }))
    );
    // Nobody is confirmed until the gateway says the money arrived.
    expect(
      (await registrationsOf(h, school.registrationIds)).map((r) => r.status)
    ).toEqual(["enrolled", "enrolled", "enrolled"]);
  });

  it("records who opened the batch in the audit log", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 2 });

    const result = await school.pay();
    if (!result.ok || result.kind !== "checkout") throw new Error("no order");

    const entries = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, result.batchId));
    expect(entries).toEqual([
      expect.objectContaining({
        action: "payment.batch_created",
        entityType: "payment_batch",
        actorUserId: school.coordinator.userId,
        actorRole: "institution_coordinator",
        before: null,
        after: {
          status: "order_created",
          amountMinor: "100000",
          registrationIds: school.registrationIds.toSorted(),
          gatewayOrderId: result.checkout.orderId,
        },
      }),
    ]);
  });

  it("lets the institution's authorised person pay too", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h);
    const admin = await h.signIn(school.admin);

    expect(await school.pay(admin)).toMatchObject({
      ok: true,
      kind: "checkout",
    });
  });

  it("refuses another institution's coordinator and a plain member", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h);
    const other = await schoolWithStudents(h, {
      name: "Other School",
      code: "OTHR27",
      students: 0,
    });
    const member = await h.signIn(await h.seed.member());

    await expect(school.pay(other.coordinator.actor)).rejects.toThrow(
      DomainError
    );
    await expect(school.pay(member)).rejects.toThrow(DomainError);
    expect(h.gateway.orders).toEqual([]);
    expect(await h.db.select().from(paymentBatch)).toEqual([]);
  });

  it("refuses a reference that isn't the institution's own, as not found", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h);
    const other = await schoolWithStudents(h, {
      name: "Other School",
      code: "OTHR27",
      students: 1,
    });

    const result = await h.as(school.coordinator.actor).payInstitutionFees({
      institutionId: school.institutionId,
      reference: other.reference,
    });

    expect(result).toEqual({ ok: false, error: "not_found" });
  });

  it("asks for nothing while the competition's institution fee isn't set", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { feePaise: null });

    expect(await school.pay()).toEqual({ ok: false, error: "fee_not_set" });
    expect(h.gateway.orders).toEqual([]);
  });

  it("has nothing to pay once no student is waiting for payment", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 0 });

    expect(await school.pay()).toEqual({ ok: false, error: "nothing_to_pay" });
  });

  it("fails the batch and lets its students go when the gateway refuses the order", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 2 });
    h.gateway.refuseNextOrder();

    const refused = await school.pay();

    expect(refused).toEqual({ ok: false, error: "gateway_unavailable" });
    const [failed] = await h.db.select().from(paymentBatch);
    expect(failed).toMatchObject({ status: "failed", gatewayOrderId: null });
    expect(
      (await h.db.select().from(paymentBatchItem)).map(
        (item) => item.releasedAt
      )
    ).toEqual([h.clock.now(), h.clock.now()]);

    // Trying again opens a new batch over the same students.
    const again = await school.pay();
    expect(again).toMatchObject({ ok: true, kind: "checkout" });
    expect(h.gateway.orders).toHaveLength(1);
  });

  it("takes no payment while no gateway is configured, as in production until 77b", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 1 });
    const app = createApp({ ...h.deps, payments: unconfiguredPaymentGateway });

    const result = await app
      .as(school.coordinator.actor)
      .payInstitutionFees(school.ids);

    expect(result).toEqual({ ok: false, error: "gateway_unavailable" });
    expect(await h.db.select().from(paymentBatch)).toMatchObject([
      { status: "failed", gateway: "unconfigured", gatewayOrderId: null },
    ]);
    expect(h.errors.reported).toHaveLength(1);
  });

  it("checks its input", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 0 });

    const result = await h.as(school.coordinator.actor).payInstitutionFees({
      institutionId: school.institutionId,
      reference: "x".repeat(41),
    });

    expect(result).toMatchObject({ ok: false, error: "invalid_input" });
  });

  describe("registration window", () => {
    it("refuses starting a paid batch after registration_closes", async () => {
      const h = await createHarness();
      const school = await schoolWithStudents(h, { students: 2 });
      await closeRegistration(h, school);

      const result = await school.pay();

      expect(result).toEqual({ ok: false, error: "registration_closed" });
      expect(h.gateway.orders).toEqual([]);
      expect(await h.db.select().from(paymentBatch)).toEqual([]);
    });

    it("refuses starting a paid batch once competition status has left registration_open", async () => {
      const h = await createHarness();
      const school = await schoolWithStudents(h, { students: 1 });
      await h.db
        .update(competition)
        .set({ status: "registration_closed" })
        .where(eq(competition.id, school.competition.id));

      const result = await school.pay();

      expect(result).toEqual({ ok: false, error: "registration_closed" });
      expect(h.gateway.orders).toEqual([]);
    });

    it("refuses confirming a free school registration after registration_closes", async () => {
      const h = await createHarness();
      const school = await schoolWithStudents(h, { students: 2, feePaise: 0n });
      await closeRegistration(h, school);

      const result = await school.pay();

      expect(result).toEqual({ ok: false, error: "registration_closed" });
      expect(
        (await registrationsOf(h, school.registrationIds)).map((r) => ({
          status: r.status,
          registrationNumber: r.registrationNumber,
        }))
      ).toEqual([
        { status: "enrolled", registrationNumber: null },
        { status: "enrolled", registrationNumber: null },
      ]);
    });

    it("refuses reusing an unpaid open order after registration_closes", async () => {
      const h = await createHarness();
      const school = await schoolWithStudents(h, { students: 2 });
      const { batchId } = await openOrder(school);
      await closeRegistration(h, school);

      const result = await school.pay();

      expect(result).toEqual({ ok: false, error: "registration_closed" });
      expect(h.gateway.orders).toHaveLength(1);
      expect((await batchRow(h, batchId)).status).toBe("order_created");
    });

    it("still completes a payment started before registration_closes and captured after it via review and confirmation", async () => {
      const h = await createHarness();
      const school = await schoolWithStudents(h, { students: 2 });
      const { batchId, orderId } = await openOrder(school);
      await closeRegistration(h, school);
      const returned = h.gateway.capture(orderId);

      // Capture signal after close is accepted cleanly into payment review
      // rather than rejected or dropped.
      const confirmed = await h.as(school.coordinator.actor).confirmCheckout({
        institutionId: school.institutionId,
        batchId,
        ...returned,
      });
      expect(confirmed).toEqual({ ok: true, outcome: "needs_review" });
      const cases = await reviewCasesOf(h, batchId);
      expect(cases).toMatchObject([
        {
          reason: "registration_closed",
          gatewayPaymentId: returned.paymentId,
        },
      ]);

      // Finance staff confirm the captured money and every student gets a number.
      const finance = await signInStaff(h, "finance");
      const resolved = await h.as(finance.actor).resolvePaymentReviewCase({
        caseId: cases[0]!.id,
        outcome: "confirm",
        reason: "Order opened before deadline and captured right after close.",
      });
      expect(resolved).toEqual({ ok: true, batchStatus: "captured" });
      expect((await batchRow(h, batchId)).status).toBe("captured");
      const students = await registrationsOf(h, school.registrationIds);
      expect(students.map((r) => r.status)).toEqual(["confirmed", "confirmed"]);
      for (const student of students) {
        expect(student.registrationNumber).toMatch(REGISTRATION_NUMBER);
      }
    });
  });
});
