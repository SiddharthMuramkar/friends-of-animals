import { and, asc, eq, isNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  competition,
  competitionTransitionBlock,
  registration,
  schoolRound,
  schoolRoundTransition,
} from "@/server/db/schema";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import {
  adultForm,
  openToIndividuals,
  signInMember,
} from "@/server/modules/participants/testing";
import { istDate } from "@/server/modules/payments/domain/offline-payment";
import {
  closeRegistration,
  openOrder,
  reviewCasesOf,
  schoolWithStudents,
  signInStaff,
  uploadProof,
} from "@/server/modules/payments/testing";
import {
  AANYA,
  acceptSyntheticSchoolDeclaration,
} from "@/server/modules/registration/testing";
import { emit } from "@/server/outbox/emit";
import { createHarness } from "@/test/harness";

import {
  anotherSchool,
  emailOf,
  enterSchoolJudging,
  pastShortlistDeadline,
  schoolInJudging,
} from "./testing";

// when a competition enters school judging, every confirmed
// institution registration (one with at least one confirmed student) gets
// one open school round, even one whose students submitted nothing.

describe("opening school rounds", () => {
  it("opens one round per confirmed institution registration when the competition enters school judging", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h, { students: 2, submit: [1] });

    const view = await h
      .as(school.coordinator.actor)
      .getSchoolRound(school.ref);

    expect(view).toMatchObject({
      ok: true,
      round: {
        status: "open",
        reference: school.reference,
        competition: { code: "PAWS27", status: "school_judging" },
        limits: { shortlistSize: 5, positions: 3 },
        panel: [],
        canEdit: true,
        finalised: null,
      },
    });
    const transitions = await h.db
      .select({
        from: schoolRoundTransition.fromStatus,
        to: schoolRoundTransition.toStatus,
        actorKind: schoolRoundTransition.actorKind,
        actorUserId: schoolRoundTransition.actorUserId,
      })
      .from(schoolRoundTransition);
    expect(transitions).toEqual([
      { from: null, to: "open", actorKind: "system", actorUserId: null },
    ]);
  });

  it("opens a round for a school whose confirmed students submitted nothing", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h, { students: 1, submit: [] });

    const view = await h
      .as(school.coordinator.actor)
      .getSchoolRound(school.ref);

    expect(view).toMatchObject({
      ok: true,
      round: { status: "open", categories: [] },
    });
  });

  it("opens no round for an institution registration with no confirmed student", async () => {
    const h = await createHarness();
    let other: Awaited<ReturnType<typeof anotherSchool>> | undefined;
    const school = await schoolInJudging(h, {
      students: 1,
      submit: [],
      beforeJudging: async (built) => {
        other = await anotherSchool(h, built.competition.id);
      },
    });

    const rounds = await h.db
      .select({ registrationId: schoolRound.institutionRegistrationId })
      .from(schoolRound);
    expect(rounds).toEqual([{ registrationId: school.registrationId }]);
    expect(
      await h.as(other!.coordinator.actor).getSchoolRound(other!.ref)
    ).toEqual({ ok: false, error: "not_open" });
  });

  it("adds nothing when the event is delivered again", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h, { students: 1, submit: [1] });

    await h.db.transaction((tx) =>
      emit(tx, h.clock, {
        type: "competition.school_judging_started",
        aggregate: { type: "competition", id: school.competition.id },
        payload: { competitionId: school.competition.id },
      })
    );
    await h.drain();

    const rounds = await h.db
      .select({ id: schoolRound.id })
      .from(schoolRound)
      .where(eq(schoolRound.competitionId, school.competition.id));
    expect(rounds).toHaveLength(1);
    expect(await h.db.select().from(schoolRoundTransition)).toHaveLength(1);
  });
});

describe("opening school rounds on late registration confirmation", () => {
  it("opens the school round when late offline payment confirms during school judging and lets the competition advance to FOA judging", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 2 });
    const { batchId } = await openOrder(school);

    await enterSchoolJudging(h, school.competition.id);
    expect(
      await h.as(school.coordinator.actor).getSchoolRound(school.ids)
    ).toEqual({ ok: false, error: "not_open" });

    const finance = await signInStaff(h, "finance");
    const proofFileId = await uploadProof(h, finance.actor, batchId);
    const recorded = await h.as(finance.actor).recordOfflinePayment({
      batchId,
      method: "cheque",
      reference: "004512",
      amount: "1000",
      receivedOn: istDate(h.clock.now()),
      proofFileId,
    });
    expect(recorded).toEqual({ ok: true, batchId, confirmed: 2 });
    await h.drain();

    const view = await h
      .as(school.coordinator.actor)
      .getSchoolRound(school.ids);
    expect(view).toMatchObject({
      ok: true,
      round: {
        status: "open",
        reference: school.reference,
        competition: { code: "PAWS27", status: "school_judging" },
        canEdit: true,
      },
    });
    const rounds = await h.db
      .select({ id: schoolRound.id })
      .from(schoolRound)
      .where(eq(schoolRound.institutionRegistrationId, school.registrationId));
    expect(rounds).toHaveLength(1);
    expect(
      await h.db
        .select({
          from: schoolRoundTransition.fromStatus,
          to: schoolRoundTransition.toStatus,
        })
        .from(schoolRoundTransition)
        .where(eq(schoolRoundTransition.roundId, rounds[0]!.id))
    ).toEqual([{ from: null, to: "open" }]);

    // Coordinator completes the late-opened round; past the deadline the
    // competition advances cleanly to FOA judging instead of stalling.
    const coordinator = h.as(school.coordinator.actor);
    const panel = await coordinator.recordPanel({
      ...school.ids,
      members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
    });
    expect(panel).toMatchObject({ ok: true });
    const certified = await coordinator.certifyConduct(school.ids);
    expect(certified).toMatchObject({ ok: true });
    const finalised = await coordinator.finaliseSchoolRound({
      ...school.ids,
      judgingAttested: true,
    });
    expect(finalised).toMatchObject({ ok: true });
    await h.drain();

    await pastShortlistDeadline(h);

    const [comp] = await h.db
      .select({ status: competition.status })
      .from(competition)
      .where(eq(competition.id, school.competition.id));
    expect(comp?.status).toBe("foa_judging");
    expect(
      await h.db
        .select({ id: competitionTransitionBlock.id })
        .from(competitionTransitionBlock)
        .where(
          and(
            eq(competitionTransitionBlock.competitionId, school.competition.id),
            isNull(competitionTransitionBlock.resolvedAt)
          )
        )
    ).toEqual([]);
  });

  it("opens the round overdue when late offline payment confirms after the shortlist deadline, updates the open block, and lets a manager close it to reach FOA judging", async () => {
    const h = await createHarness();
    // First school pays before school judging so the competition stays held in
    // school_judging once the shortlist deadline passes.
    const first = await schoolWithStudents(h, {
      students: 1,
      name: "Early School",
    });
    const firstOrder = await openOrder(first);
    h.gateway.capture(firstOrder.orderId);
    await h.as(h.visitor()).receiveGatewayWebhook(
      h.gateway.webhook({
        type: "payment.captured",
        orderId: firstOrder.orderId,
      })
    );

    // Second school enrols and opens a payment batch, but does not pay yet.
    const late = await anotherSchool(h, first.competition.id, "Late School");
    await acceptSyntheticSchoolDeclaration(h, h.as(late.coordinator.actor), {
      institutionId: late.institutionId,
      registrationId: late.registrationId,
    });
    const enrolled = await h.as(late.coordinator.actor).enrolStudent({
      ...late.ref,
      student: { ...AANYA, fullName: "Diya Menon" },
    });
    expect(enrolled).toMatchObject({ ok: true });
    const latePay = await h
      .as(late.coordinator.actor)
      .payInstitutionFees(late.ref);
    if (!latePay.ok || latePay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(latePay)}`);
    }

    await enterSchoolJudging(h, first.competition.id);
    await pastShortlistDeadline(h);

    // Competition is held in school_judging with first school overdue.
    expect(
      await h.db
        .select({
          reason: competitionTransitionBlock.reason,
          details: competitionTransitionBlock.details,
        })
        .from(competitionTransitionBlock)
        .where(
          and(
            eq(competitionTransitionBlock.competitionId, first.competition.id),
            isNull(competitionTransitionBlock.resolvedAt)
          )
        )
    ).toEqual([
      {
        reason: "school_rounds_unfinished",
        details: { missing: 0, open: 0, overdue: 1 },
      },
    ]);

    const emailsBefore = h.email.sent.length;
    const finance = await signInStaff(h, "finance");
    const proofFileId = await uploadProof(h, finance.actor, latePay.batchId);
    const recorded = await h.as(finance.actor).recordOfflinePayment({
      batchId: latePay.batchId,
      method: "cheque",
      reference: "004513",
      amount: "500",
      receivedOn: istDate(h.clock.now()),
      proofFileId,
    });
    expect(recorded).toEqual({
      ok: true,
      batchId: latePay.batchId,
      confirmed: 1,
    });
    await h.drain();

    // Late school's round is created and immediately marked overdue.
    const lateView = await h
      .as(late.coordinator.actor)
      .getSchoolRound(late.ref);
    expect(lateView).toMatchObject({
      ok: true,
      round: { status: "overdue", canEdit: true },
    });
    if (!lateView.ok) throw new Error(lateView.error);
    expect(
      await h.db
        .select({
          from: schoolRoundTransition.fromStatus,
          to: schoolRoundTransition.toStatus,
        })
        .from(schoolRoundTransition)
        .where(eq(schoolRoundTransition.roundId, lateView.round.id))
        .orderBy(asc(schoolRoundTransition.at), asc(schoolRoundTransition.id))
    ).toEqual([
      { from: null, to: "open" },
      { from: "open", to: "overdue" },
    ]);

    // Late school's coordinator receives the overdue notice.
    const lateEmail = await emailOf(h, late.coordinator.userId);
    const overdueEmails = h.email.sent
      .slice(emailsBefore)
      .filter((message) => message.to === lateEmail);
    expect(overdueEmails.map((message) => message.subject)).toContain(
      "Your school round for Paws on the Pavement is overdue"
    );

    // retryBlockedMoves refreshed the open block to count both overdue rounds.
    expect(
      await h.db
        .select({
          reason: competitionTransitionBlock.reason,
          details: competitionTransitionBlock.details,
        })
        .from(competitionTransitionBlock)
        .where(
          and(
            eq(competitionTransitionBlock.competitionId, first.competition.id),
            isNull(competitionTransitionBlock.resolvedAt)
          )
        )
    ).toEqual([
      {
        reason: "school_rounds_unfinished",
        details: { missing: 0, open: 0, overdue: 2 },
      },
    ]);

    // Manager closes both overdue rounds on behalf, unblocking FOA judging.
    const firstView = await h
      .as(first.coordinator.actor)
      .getSchoolRound(first.ids);
    if (!firstView.ok) throw new Error(firstView.error);
    const manager = h.as(
      await signedInWith(h, managerOf(first.competition.id))
    );
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: first.competition.id,
        roundId: firstView.round.id,
        reason: "Closing overdue round on behalf",
      })
    ).toMatchObject({ ok: true });
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: first.competition.id,
        roundId: lateView.round.id,
        reason: "Closing late-confirmed overdue round on behalf",
      })
    ).toMatchObject({ ok: true });
    await h.drain();

    const [comp] = await h.db
      .select({ status: competition.status })
      .from(competition)
      .where(eq(competition.id, first.competition.id));
    expect(comp?.status).toBe("foa_judging");
    expect(
      await h.db
        .select({ id: competitionTransitionBlock.id })
        .from(competitionTransitionBlock)
        .where(
          and(
            eq(competitionTransitionBlock.competitionId, first.competition.id),
            isNull(competitionTransitionBlock.resolvedAt)
          )
        )
    ).toEqual([]);
  });

  it("opens the school round when payment review approval confirms an institution registration during school judging", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 2 });
    const { batchId, orderId } = await openOrder(school);

    // Late gateway webhook arrives after registration closes -> opens review case.
    await closeRegistration(h, school);
    h.gateway.capture(orderId);
    await h
      .as(h.visitor())
      .receiveGatewayWebhook(
        h.gateway.webhook({ type: "payment.captured", orderId })
      );
    const [reviewCase] = await reviewCasesOf(h, batchId);
    expect(reviewCase).toMatchObject({ reason: "registration_closed" });

    await enterSchoolJudging(h, school.competition.id);
    expect(
      await h.as(school.coordinator.actor).getSchoolRound(school.ids)
    ).toEqual({ ok: false, error: "not_open" });

    // Finance approves the review case during school judging.
    const finance = await signInStaff(h, "finance");
    const resolved = await h.as(finance.actor).resolvePaymentReviewCase({
      caseId: reviewCase!.id,
      outcome: "confirm",
      reason: "The school's bursar confirmed the payment by phone.",
    });
    expect(resolved).toEqual({ ok: true, batchStatus: "captured" });
    await h.drain();

    const view = await h
      .as(school.coordinator.actor)
      .getSchoolRound(school.ids);
    expect(view).toMatchObject({
      ok: true,
      round: {
        status: "open",
        reference: school.reference,
        competition: { code: "PAWS27", status: "school_judging" },
        canEdit: true,
      },
    });
    expect(
      await h.db
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(eq(schoolRound.institutionRegistrationId, school.registrationId))
    ).toHaveLength(1);
  });

  it("is a clean idempotent no-op for individual registrations, missing registrations, non-school-judging competitions, and duplicate deliveries", async () => {
    const h = await createHarness();
    const comp = await openToIndividuals(h, { code: "SOLO27" });
    const adult = await signInMember(h, { name: "Ravi Kumar" });
    const registered = await h
      .as(adult.actor)
      .registerAsIndividual(adultForm(comp, { fullName: "Ravi Kumar" }));
    if (!registered.ok) throw new Error(registered.error);
    const paying = await h
      .as(adult.actor)
      .payForMyRegistration({ registrationId: registered.registrationId });
    if (!paying.ok || paying.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(paying)}`);
    }

    await enterSchoolJudging(h, comp.id);

    // Late offline payment confirms an individual registration during school judging.
    const finance = await signInStaff(h, "finance");
    const proofFileId = await uploadProof(h, finance.actor, paying.batchId);
    const recorded = await h.as(finance.actor).recordOfflinePayment({
      batchId: paying.batchId,
      method: "cheque",
      reference: "004514",
      amount: "250",
      receivedOn: istDate(h.clock.now()),
      proofFileId,
    });
    expect(recorded).toEqual({
      ok: true,
      batchId: paying.batchId,
      confirmed: 1,
    });
    const individualDrain = await h.drain();
    expect(individualDrain.failed).toBe(0);

    const [individualReg] = await h.db
      .select({ status: registration.status, route: registration.route })
      .from(registration)
      .where(eq(registration.id, registered.registrationId));
    expect(individualReg).toEqual({ status: "confirmed", route: "individual" });
    expect(
      await h.db
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(eq(schoolRound.competitionId, comp.id))
    ).toEqual([]);

    // Non-existent registrationId in registration.confirmed is a clean no-op.
    await h.db.transaction((tx) =>
      emit(tx, h.clock, {
        type: "registration.confirmed",
        aggregate: {
          type: "registration",
          id: "00000000-0000-4000-8000-000000000000",
        },
        payload: { registrationId: "00000000-0000-4000-8000-000000000000" },
      })
    );
    const missingDrain = await h.drain();
    expect(missingDrain.failed).toBe(0);

    // Duplicate registration.confirmed deliveries during school judging add nothing.
    const school = await schoolInJudging(h, {
      code: "DUP27",
      students: 2,
      submit: [],
    });
    for (const studentRegistrationId of school.registrationIds) {
      await h.db.transaction((tx) =>
        emit(tx, h.clock, {
          type: "registration.confirmed",
          aggregate: { type: "registration", id: studentRegistrationId },
          payload: { registrationId: studentRegistrationId },
        })
      );
    }
    const dupDrain = await h.drain();
    expect(dupDrain.failed).toBe(0);
    const rounds = await h.db
      .select({ id: schoolRound.id })
      .from(schoolRound)
      .where(eq(schoolRound.competitionId, school.competition.id));
    expect(rounds).toHaveLength(1);
    expect(
      await h.db
        .select({ id: schoolRoundTransition.id })
        .from(schoolRoundTransition)
        .where(eq(schoolRoundTransition.roundId, rounds[0]!.id))
    ).toHaveLength(1);

    // Confirming an institution registration while not in school judging opens nothing.
    const early = await schoolWithStudents(h, {
      code: "OPEN27",
      students: 1,
    });
    const earlyOrder = await openOrder(early);
    h.gateway.capture(earlyOrder.orderId);
    await h.as(h.visitor()).receiveGatewayWebhook(
      h.gateway.webhook({
        type: "payment.captured",
        orderId: earlyOrder.orderId,
      })
    );
    const earlyDrain = await h.drain();
    expect(earlyDrain.failed).toBe(0);
    expect(
      await h.db
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(eq(schoolRound.competitionId, early.competition.id))
    ).toEqual([]);
  });
});
