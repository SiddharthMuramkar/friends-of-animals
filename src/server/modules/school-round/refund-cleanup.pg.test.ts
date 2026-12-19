// Real PostgreSQL integration tests for school-round-14 (#549):
// verifies the partial unique index `school_round_pick_position_unique`,
// refund settlement cleanup, coordinator finalisation, manager close-on-behalf,
// closed-round historical pick preservation + reopen cleanup, and concurrent
// refund vs reopen lock serialisation across separate connections.

import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  competition,
  competitionFee,
  entry,
  schoolRound,
  schoolRoundPick,
} from "@/server/db/schema";
import { validRegistration } from "@/server/modules/institutions/testing";
import { syncRefund } from "@/server/modules/payments/refunds/sync-refund";
import {
  acceptSyntheticSchoolDeclaration,
  AANYA,
  STUDENT_AGE_CUTOFF,
  STUDENT_AGE_GROUPS,
} from "@/server/modules/registration/testing";
import { createPgWorld, type PgWorld } from "@/test/pg";

import { openSchoolRounds } from "./open-school-rounds";
import { markRoundsOverdue } from "./overdue";
import { ALL_DECLARATIONS } from "./testing";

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

async function staffWithRole(
  role: "staff_admin" | "finance" | "competition_manager",
  competitionId?: string
) {
  const member = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(member, {
    role,
    scope:
      role === "competition_manager" && competitionId
        ? { type: "competition", id: competitionId }
        : { type: "global" },
  });
  await world.seed.authenticator(member);
  return world.as(await world.signedIn(member, { secondFactor: true }));
}

async function paidShortlistOnlySchoolInJudging(studentCount = 3) {
  const authorisedPerson = await world.seed.member({
    email: world.uniqueEmail(),
  });
  const admin = world.as(await world.signedIn(authorisedPerson));
  const registered = await admin.registerInstitution(validRegistration());
  if (!registered.ok) throw new Error(registered.error);
  const { institutionId } = registered;

  const verifier = await staffWithRole("staff_admin");
  const verified = await verifier.decideInstitution({
    institutionId,
    decision: "verify",
    reason: "Checked the school's records",
  });
  if (!verified.ok) throw new Error(verified.error);

  const teacher = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(teacher, {
    role: "institution_coordinator",
    scope: { type: "institution", id: institutionId },
  });
  const coordinator = world.as(await world.signedIn(teacher));

  const code = freshCode();
  const comp = await world.seed.competition({
    status: "registration_open",
    participation: "institutions",
    digitalScope: "shortlist_only",
    disciplines: ["essay"],
    code,
    name: `Refund cleanup ${code}`,
    ageGroups: STUDENT_AGE_GROUPS,
    ageCutoffDate: STUDENT_AGE_CUTOFF,
  });
  await world.db.insert(competitionFee).values({
    competitionId: comp.id,
    route: "institution",
    amountMinor: 50_000n,
    updatedAt: world.clock.now(),
  });

  const forComp = await coordinator.registerInstitutionForCompetition({
    institutionId,
    competitionId: comp.id,
  });
  if (!forComp.ok) throw new Error(forComp.error);
  const ids = { institutionId, reference: forComp.reference };

  const registrationIds: string[] = [];
  for (let n = 1; n <= studentCount; n++) {
    const enrolled = await coordinator.enrolStudent({
      ...ids,
      student: {
        ...AANYA,
        fullName: `Student ${n} ${code}`,
        guardianEmail: world.uniqueEmail(),
        guardianPhone: `90000 ${String(10000 + n).padStart(5, "0")}`,
      },
    });
    if (!enrolled.ok) throw new Error(enrolled.error);
    registrationIds.push(enrolled.registrationId);
  }
  await acceptSyntheticSchoolDeclaration(world, coordinator, {
    institutionId,
    registrationId: forComp.registrationId,
  });
  const checkout = await coordinator.payInstitutionFees(ids);
  if (!checkout.ok || checkout.kind !== "checkout") {
    throw new Error(`payInstitutionFees: ${JSON.stringify(checkout)}`);
  }
  world.gateway.capture(checkout.checkout.orderId);
  const webhook = await world
    .as({
      kind: "visitor",
      meta: { ip: "203.0.113.20", userAgent: "pg refund cleanup test" },
    })
    .receiveGatewayWebhook(
      world.gateway.webhook({
        type: "payment.captured",
        orderId: checkout.checkout.orderId,
      })
    );
  if (!webhook.ok || webhook.outcome !== "captured") {
    throw new Error(`receiveGatewayWebhook: ${JSON.stringify(webhook)}`);
  }

  await world.db
    .update(competition)
    .set({ status: "school_judging" })
    .where(eq(competition.id, comp.id));
  await openSchoolRounds(
    { db: world.db, clock: world.clock },
    { competitionId: comp.id }
  );
  const [round] = await world.db
    .select({ id: schoolRound.id })
    .from(schoolRound)
    .where(eq(schoolRound.institutionRegistrationId, forComp.registrationId));
  if (!round) throw new Error("School round did not open");

  const panel = await coordinator.recordPanel({
    ...ids,
    members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
  });
  if (!panel.ok) throw new Error(JSON.stringify(panel));
  const certified = await coordinator.certifyConduct(ids);
  if (!certified.ok) throw new Error(JSON.stringify(certified));

  return {
    ids,
    competitionId: comp.id,
    institutionRegistrationId: forComp.registrationId,
    roundId: round.id,
    batchId: checkout.batchId,
    registrationIds,
    coordinator,
  };
}

async function submitEssayPick(
  school: Awaited<ReturnType<typeof paidShortlistOnlySchoolInJudging>>,
  studentIndex: number,
  position: number | null
) {
  const result = await school.coordinator.submitShortlistedEssayText({
    ...school.ids,
    registrationId: school.registrationIds[studentIndex]!,
    discipline: "essay",
    title: `Essay ${studentIndex + 1}`,
    description: "Shortlisted school essay.",
    essay:
      "Kindness toward neighbourhood animals begins with clean water bowls and patient care.",
    position,
    declarations: [...ALL_DECLARATIONS],
  });
  if (!result.ok) {
    throw new Error(`submitShortlistedEssayText: ${JSON.stringify(result)}`);
  }
  const [row] = await world.db
    .select({ id: entry.id })
    .from(entry)
    .where(eq(entry.code, result.entryCode));
  return { entryId: row!.id, code: result.entryCode };
}

async function approveRefund(batchId: string, registrationIds: string[]) {
  const staff = await staffWithRole("staff_admin");
  const asked = await staff.requestRefund({
    batchId,
    registrationIds,
    reason: "Participant withdrew and requested fee refund.",
  });
  if (!asked.ok) throw new Error(`requestRefund: ${JSON.stringify(asked)}`);
  const finance = await staffWithRole("finance");
  const approved = await finance.approveRefund({ refundId: asked.refundId });
  if (!approved.ok) {
    throw new Error(`approveRefund: ${JSON.stringify(approved)}`);
  }
  return asked.refundId;
}

async function settleRefund(batchId: string, registrationIds: string[]) {
  const refundId = await approveRefund(batchId, registrationIds);
  const outcome = await syncRefund(
    {
      db: world.db,
      clock: world.clock,
      payments: world.gateway,
      actor: { kind: "system", process: "worker" },
    },
    refundId
  );
  if (outcome !== "refunded") {
    throw new Error(`Unexpected refund sync outcome: ${outcome}`);
  }
  return refundId;
}

describe("school round refund cleanup on PostgreSQL (school-round-14)", () => {
  it("frees school_round_pick_position_unique on refund so rank 1 can be reassigned and finalised", async () => {
    const school = await paidShortlistOnlySchoolInJudging(3);
    const first = await submitEssayPick(school, 0, 1);

    await settleRefund(school.batchId, [school.registrationIds[0]!]);

    expect(
      await world.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    const replacement = await submitEssayPick(school, 1, 1);

    const finalised = await school.coordinator.finaliseSchoolRound({
      ...school.ids,
      judgingAttested: true,
    });
    expect(finalised).toMatchObject({
      ok: true,
      shortlisted: 1,
      notShortlisted: 1,
    });
    const [replacementRow] = await world.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, replacement.entryId));
    expect(replacementRow?.status).toBe("submitted_to_foa");
  });

  it("allows manager close-on-behalf of an overdue round after a picked student is refunded", async () => {
    const school = await paidShortlistOnlySchoolInJudging(3);
    await submitEssayPick(school, 0, 1);
    const second = await submitEssayPick(school, 1, 2);

    await world.db.transaction((tx) =>
      markRoundsOverdue(
        tx,
        { clock: world.clock, actor: { kind: "system", process: "worker" } },
        school.competitionId
      )
    );
    await settleRefund(school.batchId, [school.registrationIds[0]!]);

    const manager = await staffWithRole(
      "competition_manager",
      school.competitionId
    );
    const closed = await manager.closeSchoolRoundOnBehalf({
      competitionId: school.competitionId,
      roundId: school.roundId,
      reason: "Closing overdue round after participant refund",
    });
    expect(closed).toEqual({ ok: true, shortlisted: 1, notShortlisted: 1 });
    const [secondRow] = await world.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, second.entryId));
    expect(secondRow?.status).toBe("submitted_to_foa");
  });

  it("preserves historical picks on a finalised round and clears stale picks on reopen so rank 1 can be reassigned", async () => {
    const school = await paidShortlistOnlySchoolInJudging(3);
    const first = await submitEssayPick(school, 0, 1);

    expect(
      await school.coordinator.finaliseSchoolRound({
        ...school.ids,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 2 });

    await settleRefund(school.batchId, [school.registrationIds[0]!]);

    // Historical pick stays while finalised.
    expect(
      await world.db
        .select({ position: schoolRoundPick.position })
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([{ position: 1 }]);

    const manager = await staffWithRole(
      "competition_manager",
      school.competitionId
    );
    expect(
      await manager.reopenSchoolRound({
        competitionId: school.competitionId,
        roundId: school.roundId,
      })
    ).toEqual({ ok: true, status: "open" });

    expect(
      await world.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    await submitEssayPick(school, 1, 1);
    expect(
      await school.coordinator.finaliseSchoolRound({
        ...school.ids,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });
  });

  it("serialises concurrent refund settlement and round reopen without leaving a stale pick", async () => {
    const school = await paidShortlistOnlySchoolInJudging(2);
    const first = await submitEssayPick(school, 0, 1);
    expect(
      await school.coordinator.finaliseSchoolRound({
        ...school.ids,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });

    const refundId = await approveRefund(school.batchId, [
      school.registrationIds[0]!,
    ]);
    const manager = await staffWithRole(
      "competition_manager",
      school.competitionId
    );

    const blocker = await world.sql.reserve();
    let reopenResult;
    let refundOutcome;
    try {
      await blocker`begin`;
      await blocker`select 1 from registration where id = ${school.registrationIds[0]!} for update`;
      const reopenAttempt = manager.reopenSchoolRound({
        competitionId: school.competitionId,
        roundId: school.roundId,
      });
      const refundAttempt = syncRefund(
        {
          db: world.db,
          clock: world.clock,
          payments: world.gateway,
          actor: { kind: "system", process: "worker" },
        },
        refundId
      );
      reopenAttempt.catch(() => {});
      refundAttempt.catch(() => {});
      await world.waitForLockWaiters(2);
      await blocker`commit`;
      [reopenResult, refundOutcome] = await Promise.all([
        reopenAttempt,
        refundAttempt,
      ]);
    } finally {
      blocker.release();
    }

    expect(reopenResult).toEqual({ ok: true, status: "open" });
    expect(refundOutcome).toBe("refunded");
    expect(
      await world.db
        .select()
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, first.entryId))
    ).toEqual([]);

    // Vacated rank 1 is immediately assignable on real Postgres.
    await submitEssayPick(school, 1, 1);
  });
});
