// Late institution payment confirmations during `school_judging` on real
// PostgreSQL (`pnpm test:pg`): offline capture and payment-review approval
// drain `registration.confirmed` -> `school_round.open_for_registration`,
// creating the missing `school_round` row idempotently (including overdue
// handling and `retryBlockedMoves` after `school_round_closes`) so the
// competition can finish and advance to `foa_judging`, while individual
// registrations and concurrent/duplicate deliveries are clean no-ops.

import { randomInt } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  competition,
  competitionFee,
  competitionKeyDate,
  competitionTransitionBlock,
  paymentReviewCase,
  registration,
  schoolRound,
  schoolRoundTransition,
} from "@/server/db/schema";
import type { Discipline } from "@/server/modules/competitions/domain/vocabulary";
import { validRegistration } from "@/server/modules/institutions/testing";
import {
  adultForm,
  openToIndividuals,
} from "@/server/modules/participants/testing";
import { istDate } from "@/server/modules/payments/domain/offline-payment";
import { CHEQUE_SCAN, FEE_PAISE } from "@/server/modules/payments/testing";
import {
  AANYA,
  acceptSyntheticSchoolDeclaration,
  STUDENT_AGE_CUTOFF,
  STUDENT_AGE_GROUPS,
} from "@/server/modules/registration/testing";
import { emit } from "@/server/outbox/emit";
import { createPgWorld, type PgWorld } from "@/test/pg";

import { openSchoolRoundsForRegistration } from "./open-school-rounds";

const DISCIPLINES: readonly Discipline[] = [
  "drawing",
  "painting",
  "photography",
];

const VISITOR = {
  kind: "visitor" as const,
  meta: { ip: "203.0.113.20", userAgent: "pg test" },
};

let world: PgWorld;

beforeAll(() => {
  world = createPgWorld();
});

afterAll(async () => {
  await world.close();
});

function freshCode(): string {
  const letters = Array.from({ length: 5 }, () =>
    String.fromCharCode(65 + randomInt(26))
  ).join("");
  return `${letters}27`;
}

async function staffActor(
  role: "staff_admin" | "finance" | "competition_manager",
  scope: { type: "global" } | { type: "competition"; id: string } = {
    type: "global",
  }
) {
  const member = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(member, { role, scope });
  await world.seed.authenticator(member);
  return world.signedIn(member, { secondFactor: true });
}

async function verifiedSchoolForCompetition(
  competitionId: string,
  {
    name = "Sunrise Public School",
    students = 2,
  }: { name?: string; students?: number } = {}
) {
  const authorisedPerson = await world.seed.member({
    email: world.uniqueEmail(),
  });
  const admin = world.as(await world.signedIn(authorisedPerson));
  const registered = await admin.registerInstitution(
    validRegistration({ name })
  );
  if (!registered.ok) throw new Error(registered.error);
  const { institutionId } = registered;

  const staff = world.as(await staffActor("staff_admin"));
  const verified = await staff.decideInstitution({
    institutionId,
    decision: "verify",
    reason: "Checked school registration documents",
  });
  if (!verified.ok) throw new Error(verified.error);

  const teacher = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(teacher, {
    role: "institution_coordinator",
    scope: { type: "institution", id: institutionId },
  });
  const coordinator = world.as(await world.signedIn(teacher));
  const forCompetition = await coordinator.registerInstitutionForCompetition({
    institutionId,
    competitionId,
  });
  if (!forCompetition.ok) throw new Error(forCompetition.error);
  const ids = { institutionId, reference: forCompetition.reference };

  await acceptSyntheticSchoolDeclaration(world, coordinator, {
    institutionId,
    registrationId: forCompetition.registrationId,
  });

  const registrationIds: string[] = [];
  for (let n = 1; n <= students; n++) {
    const enrolled = await coordinator.enrolStudent({
      ...ids,
      student: {
        ...AANYA,
        fullName: `Student ${String.fromCharCode(64 + n)} Rao`,
        guardianEmail: world.uniqueEmail(),
      },
    });
    if (!enrolled.ok) throw new Error(enrolled.error);
    registrationIds.push(enrolled.registrationId);
  }

  return {
    institutionId,
    teacher,
    ids,
    reference: forCompetition.reference,
    institutionRegistrationId: forCompetition.registrationId,
    registrationIds,
  };
}

async function paidCompetition() {
  const code = freshCode();
  const comp = await world.seed.competition({
    status: "registration_open",
    participation: "institutions",
    code,
    name: `Late school round ${code}`,
    ageGroups: STUDENT_AGE_GROUPS,
    ageCutoffDate: STUDENT_AGE_CUTOFF,
  });
  await world.db.insert(competitionFee).values({
    competitionId: comp.id,
    route: "institution",
    amountMinor: FEE_PAISE,
    updatedAt: world.clock.now(),
  });
  return comp;
}

async function enterSchoolJudging(competitionId: string) {
  const manager = world.as(await staffActor("competition_manager"));
  for (const discipline of DISCIPLINES) {
    const draft = await manager.createRubricDraft({
      competitionId,
      discipline,
    });
    if (!draft.ok) throw new Error(`createRubricDraft: ${draft.error}`);
    const published = await manager.publishRubric({
      rubricId: draft.rubric.id,
    });
    if (!published.ok) throw new Error(`publishRubric: ${published.error}`);
  }
  await world.drain();
  world.clock.advance({ days: 81 });
  await world.drain();
  const [row] = await world.db
    .select({ status: competition.status })
    .from(competition)
    .where(eq(competition.id, competitionId));
  if (row?.status !== "school_judging") {
    throw new Error(`Expected school_judging, got ${row?.status}`);
  }
}

async function uploadProof(
  finance: ReturnType<PgWorld["as"]>,
  batchId: string
): Promise<string> {
  const requested = await finance.requestOfflinePaymentProofUpload({
    batchId,
    contentType: "application/pdf",
    sizeBytes: CHEQUE_SCAN.length,
  });
  if (!requested.ok) throw new Error(JSON.stringify(requested));
  const stored = await world.storage.put(
    requested.uploadUrl,
    CHEQUE_SCAN,
    requested.headers
  );
  if (!stored.ok) throw new Error(`storage.put: ${stored.error}`);
  const completed = await finance.completeUpload({ fileId: requested.fileId });
  if (!completed.ok) throw new Error(JSON.stringify(completed));
  return requested.fileId;
}

async function openBlocks(competitionId: string) {
  return world.db
    .select({
      reason: competitionTransitionBlock.reason,
      details: competitionTransitionBlock.details,
    })
    .from(competitionTransitionBlock)
    .where(
      and(
        eq(competitionTransitionBlock.competitionId, competitionId),
        isNull(competitionTransitionBlock.resolvedAt)
      )
    );
}

describe("late payment school_round creation on PostgreSQL", () => {
  it("creates the missing school_round on late offline capture during school_judging and allows completion to advance to foa_judging", async () => {
    const comp = await paidCompetition();
    const school = await verifiedSchoolForCompetition(comp.id, {
      students: 2,
    });
    const coordinatorBefore = world.as(await world.signedIn(school.teacher));
    const pay = await coordinatorBefore.payInstitutionFees(school.ids);
    if (!pay.ok || pay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(pay)}`);
    }

    await enterSchoolJudging(comp.id);
    const coordinator = world.as(await world.signedIn(school.teacher));
    expect(await coordinator.getSchoolRound(school.ids)).toEqual({
      ok: false,
      error: "not_open",
    });

    const finance = world.as(await staffActor("finance"));
    const proofFileId = await uploadProof(finance, pay.batchId);
    const recorded = await finance.recordOfflinePayment({
      batchId: pay.batchId,
      method: "cheque",
      reference: "004512",
      amount: "1000",
      receivedOn: istDate(world.clock.now()),
      proofFileId,
    });
    expect(recorded).toEqual({ ok: true, batchId: pay.batchId, confirmed: 2 });
    const drain = await world.drain();
    expect(drain.failed).toBe(0);

    // One school_round created despite two registration.confirmed events.
    expect(await coordinator.getSchoolRound(school.ids)).toMatchObject({
      ok: true,
      round: {
        status: "open",
        reference: school.reference,
        competition: { code: comp.code, status: "school_judging" },
        canEdit: true,
      },
    });
    const rounds = await world.db
      .select({ id: schoolRound.id, status: schoolRound.status })
      .from(schoolRound)
      .where(
        eq(
          schoolRound.institutionRegistrationId,
          school.institutionRegistrationId
        )
      );
    expect(rounds).toHaveLength(1);
    expect(
      await world.db
        .select({
          from: schoolRoundTransition.fromStatus,
          to: schoolRoundTransition.toStatus,
        })
        .from(schoolRoundTransition)
        .where(eq(schoolRoundTransition.roundId, rounds[0]!.id))
    ).toEqual([{ from: null, to: "open" }]);

    // Coordinator completes the round; past the deadline the competition advances.
    expect(
      await coordinator.recordPanel({
        ...school.ids,
        members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
      })
    ).toMatchObject({ ok: true });
    expect(await coordinator.certifyConduct(school.ids)).toMatchObject({
      ok: true,
    });
    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ids,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true });
    await world.drain();

    world.clock.advance({ days: 10 });
    await world.drain();

    const [updatedComp] = await world.db
      .select({ status: competition.status })
      .from(competition)
      .where(eq(competition.id, comp.id));
    expect(updatedComp?.status).toBe("foa_judging");
    expect(await openBlocks(comp.id)).toEqual([]);
  });

  it("creates an overdue school_round when late offline capture confirms after school_round_closes and lets a manager close it to reach foa_judging", async () => {
    const comp = await paidCompetition();
    const early = await verifiedSchoolForCompetition(comp.id, {
      name: "Early PG School",
      students: 1,
    });
    const earlyPay = await world
      .as(await world.signedIn(early.teacher))
      .payInstitutionFees(early.ids);
    if (!earlyPay.ok || earlyPay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(earlyPay)}`);
    }
    world.gateway.capture(earlyPay.checkout.orderId);
    await world.as(VISITOR).receiveGatewayWebhook(
      world.gateway.webhook({
        type: "payment.captured",
        orderId: earlyPay.checkout.orderId,
      })
    );

    const late = await verifiedSchoolForCompetition(comp.id, {
      name: "Late PG School",
      students: 1,
    });
    const latePay = await world
      .as(await world.signedIn(late.teacher))
      .payInstitutionFees(late.ids);
    if (!latePay.ok || latePay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(latePay)}`);
    }

    await enterSchoolJudging(comp.id);
    world.clock.advance({ days: 10 });
    await world.drain();

    expect(await openBlocks(comp.id)).toEqual([
      {
        reason: "school_rounds_unfinished",
        details: { missing: 0, open: 0, overdue: 1 },
      },
    ]);

    const finance = world.as(await staffActor("finance"));
    const proofFileId = await uploadProof(finance, latePay.batchId);
    const recorded = await finance.recordOfflinePayment({
      batchId: latePay.batchId,
      method: "cheque",
      reference: "004519",
      amount: "500",
      receivedOn: istDate(world.clock.now()),
      proofFileId,
    });
    expect(recorded).toEqual({
      ok: true,
      batchId: latePay.batchId,
      confirmed: 1,
    });
    const drain = await world.drain();
    expect(drain.failed).toBe(0);

    const [lateRound] = await world.db
      .select({ id: schoolRound.id, status: schoolRound.status })
      .from(schoolRound)
      .where(
        eq(
          schoolRound.institutionRegistrationId,
          late.institutionRegistrationId
        )
      );
    expect(lateRound).toMatchObject({ status: "overdue" });
    expect(
      await world.db
        .select({
          from: schoolRoundTransition.fromStatus,
          to: schoolRoundTransition.toStatus,
        })
        .from(schoolRoundTransition)
        .where(eq(schoolRoundTransition.roundId, lateRound!.id))
        .orderBy(asc(schoolRoundTransition.at), asc(schoolRoundTransition.id))
    ).toEqual([
      { from: null, to: "open" },
      { from: "open", to: "overdue" },
    ]);
    expect(await openBlocks(comp.id)).toEqual([
      {
        reason: "school_rounds_unfinished",
        details: { missing: 0, open: 0, overdue: 2 },
      },
    ]);

    const [earlyRound] = await world.db
      .select({ id: schoolRound.id })
      .from(schoolRound)
      .where(
        eq(
          schoolRound.institutionRegistrationId,
          early.institutionRegistrationId
        )
      );
    const manager = world.as(
      await staffActor("competition_manager", {
        type: "competition",
        id: comp.id,
      })
    );
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: comp.id,
        roundId: earlyRound!.id,
        reason: "Closing overdue early round on behalf",
      })
    ).toMatchObject({ ok: true });
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: comp.id,
        roundId: lateRound!.id,
        reason: "Closing overdue late-confirmed round on behalf",
      })
    ).toMatchObject({ ok: true });
    await world.drain();

    const [updatedComp] = await world.db
      .select({ status: competition.status })
      .from(competition)
      .where(eq(competition.id, comp.id));
    expect(updatedComp?.status).toBe("foa_judging");
    expect(await openBlocks(comp.id)).toEqual([]);
  });

  it("creates the missing school_round when payment review approval confirms an institution registration during school_judging", async () => {
    const comp = await paidCompetition();
    const school = await verifiedSchoolForCompetition(comp.id, {
      name: "Review School",
      students: 2,
    });
    const pay = await world
      .as(await world.signedIn(school.teacher))
      .payInstitutionFees(school.ids);
    if (!pay.ok || pay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(pay)}`);
    }

    // Move registration_closes into the past so gateway capture opens a review case.
    await world.db
      .update(competitionKeyDate)
      .set({ at: new Date(world.clock.now().getTime() - 60_000) })
      .where(
        and(
          eq(competitionKeyDate.competitionId, comp.id),
          eq(competitionKeyDate.kind, "registration_closes")
        )
      );
    world.gateway.capture(pay.checkout.orderId);
    await world.as(VISITOR).receiveGatewayWebhook(
      world.gateway.webhook({
        type: "payment.captured",
        orderId: pay.checkout.orderId,
      })
    );
    const [reviewCase] = await world.db
      .select()
      .from(paymentReviewCase)
      .where(eq(paymentReviewCase.batchId, pay.batchId));
    expect(reviewCase).toMatchObject({ reason: "registration_closed" });

    await enterSchoolJudging(comp.id);
    const coordinator = world.as(await world.signedIn(school.teacher));
    expect(await coordinator.getSchoolRound(school.ids)).toEqual({
      ok: false,
      error: "not_open",
    });

    const finance = world.as(await staffActor("finance"));
    const resolved = await finance.resolvePaymentReviewCase({
      caseId: reviewCase!.id,
      outcome: "confirm",
      reason: "The school's bursar confirmed the payment by phone.",
    });
    expect(resolved).toEqual({ ok: true, batchStatus: "captured" });
    const drain = await world.drain();
    expect(drain.failed).toBe(0);

    expect(await coordinator.getSchoolRound(school.ids)).toMatchObject({
      ok: true,
      round: { status: "open", canEdit: true },
    });
    expect(
      await world.db
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(
          eq(
            schoolRound.institutionRegistrationId,
            school.institutionRegistrationId
          )
        )
    ).toHaveLength(1);
  });

  it("treats individual registrations and concurrent or duplicate registration.confirmed deliveries as clean idempotent no-ops", async () => {
    // 1. Individual registration confirmed during school_judging creates no school_round.
    const soloCode = freshCode();
    const soloComp = await openToIndividuals(world, {
      code: soloCode,
      name: `Solo late ${soloCode}`,
    });
    const member = await world.seed.member({
      email: world.uniqueEmail(),
      name: "Ravi Kumar",
    });
    const memberClient = world.as(await world.signedIn(member));
    const registered = await memberClient.registerAsIndividual(
      adultForm(soloComp, { fullName: "Ravi Kumar" })
    );
    if (!registered.ok) throw new Error(registered.error);
    const soloPay = await memberClient.payForMyRegistration({
      registrationId: registered.registrationId,
    });
    if (!soloPay.ok || soloPay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(soloPay)}`);
    }

    await enterSchoolJudging(soloComp.id);

    const finance = world.as(await staffActor("finance"));
    const proofFileId = await uploadProof(finance, soloPay.batchId);
    const recorded = await finance.recordOfflinePayment({
      batchId: soloPay.batchId,
      method: "cheque",
      reference: "004521",
      amount: "250",
      receivedOn: istDate(world.clock.now()),
      proofFileId,
    });
    expect(recorded).toEqual({
      ok: true,
      batchId: soloPay.batchId,
      confirmed: 1,
    });
    const soloDrain = await world.drain();
    expect(soloDrain.failed).toBe(0);

    const [soloReg] = await world.db
      .select({ status: registration.status, route: registration.route })
      .from(registration)
      .where(eq(registration.id, registered.registrationId));
    expect(soloReg).toEqual({ status: "confirmed", route: "individual" });
    expect(
      await world.db
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(eq(schoolRound.competitionId, soloComp.id))
    ).toEqual([]);

    // 2. Concurrent and duplicate registration.confirmed handling creates only one school_round.
    const dupComp = await paidCompetition();
    const school = await verifiedSchoolForCompetition(dupComp.id, {
      name: "Concurrent PG School",
      students: 2,
    });
    const dupPay = await world
      .as(await world.signedIn(school.teacher))
      .payInstitutionFees(school.ids);
    if (!dupPay.ok || dupPay.kind !== "checkout") {
      throw new Error(`Expected checkout, got ${JSON.stringify(dupPay)}`);
    }
    await enterSchoolJudging(dupComp.id);

    const dupFinance = world.as(await staffActor("finance"));
    const dupProof = await uploadProof(dupFinance, dupPay.batchId);
    const dupRecorded = await dupFinance.recordOfflinePayment({
      batchId: dupPay.batchId,
      method: "cheque",
      reference: "004522",
      amount: "1000",
      receivedOn: istDate(world.clock.now()),
      proofFileId: dupProof,
    });
    expect(dupRecorded).toEqual({
      ok: true,
      batchId: dupPay.batchId,
      confirmed: 2,
    });

    // Race two direct handler invocations across separate Postgres connections
    // before draining the queued outbox events too.
    const counts = await Promise.all(
      school.registrationIds.map((registrationId) =>
        openSchoolRoundsForRegistration(
          { db: world.db, clock: world.clock },
          { registrationId }
        )
      )
    );
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);

    // Also re-emit duplicate events and drain everything.
    for (const registrationId of school.registrationIds) {
      await world.db.transaction((tx) =>
        emit(tx, world.clock, {
          type: "registration.confirmed",
          aggregate: { type: "registration", id: registrationId },
          payload: { registrationId },
        })
      );
    }
    const dupDrain = await world.drain();
    expect(dupDrain.failed).toBe(0);

    const rounds = await world.db
      .select({ id: schoolRound.id })
      .from(schoolRound)
      .where(
        eq(
          schoolRound.institutionRegistrationId,
          school.institutionRegistrationId
        )
      );
    expect(rounds).toHaveLength(1);
    expect(
      await world.db
        .select({
          from: schoolRoundTransition.fromStatus,
          to: schoolRoundTransition.toStatus,
        })
        .from(schoolRoundTransition)
        .where(eq(schoolRoundTransition.roundId, rounds[0]!.id))
    ).toEqual([{ from: null, to: "open" }]);
  });
});
