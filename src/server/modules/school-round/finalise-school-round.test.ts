import { asc, eq, inArray, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  auditLog,
  entry,
  entryTransition,
  outbox,
  schoolRound,
  schoolRoundTransition,
} from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { signedInStaff } from "@/server/modules/institutions/testing";
import { globalManager, signedInWith } from "@/server/modules/judging/testing";
import { createHarness, type Harness } from "@/test/harness";

import { JUDGING_STATEMENT_VERSION } from "./domain/judging-statement";
import { anotherSchool, readyRound, schoolInJudging } from "./testing";

// the coordinator attests the judging and finalises. Finalising needs
// a panel of at least one, the institution's conduct certification
// and the attestation. Under all-participants scope each picked entry goes
// school_shortlisted → submitted_to_foa with the file already uploaded;
// every other entry of the institution, whatever its status, becomes
// not_shortlisted. Only finalising emits school_round.shortlist_finalised.

const PANEL = [{ fullName: "Lata Kulkarni", designation: "Art teacher" }];

async function statusesOf(h: Harness, ids: string[]) {
  const rows = await h.db
    .select({ id: entry.id, status: entry.status })
    .from(entry)
    .where(inArray(entry.id, ids));
  return Object.fromEntries(rows.map((row) => [row.id, row.status]));
}

async function historyOf(h: Harness, entryId: string) {
  const rows = await h.db
    .select({ to: entryTransition.toStatus })
    .from(entryTransition)
    .where(eq(entryTransition.entryId, entryId))
    .orderBy(asc(entryTransition.sequence));
  return rows.map((row) => row.to);
}

// One event has a delivery for each subscriber. the guard retry
// joined the family-outcome handler; both rows must share one event id.
const finalisedDeliveries = (h: Harness) =>
  h.db
    .select({
      eventId: outbox.eventId,
      handler: outbox.handler,
      payload: outbox.payload,
    })
    .from(outbox)
    .where(eq(outbox.eventType, "school_round.shortlist_finalised"))
    .orderBy(asc(outbox.handler));

describe("finaliseSchoolRound", () => {
  it("names every blocker and changes nothing until the round is ready", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h);

    const result = await h
      .as(school.coordinator.actor)
      .finaliseSchoolRound({ ...school.ref, judgingAttested: false });

    expect(result).toEqual({
      ok: false,
      error: "finalise_blocked",
      blockers: [
        { code: "panel_missing" },
        { code: "conduct_not_certified" },
        { code: "judging_not_attested" },
      ],
    });
    const [round] = await h.db.select().from(schoolRound);
    expect(round?.status).toBe("open");
    expect(await finalisedDeliveries(h)).toEqual([]);
  });

  it("shortlists the picks on to FOA, marks every other entry not shortlisted and records who attested and finalised", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h, {
      students: 4,
      submit: [1, 2, 3],
      rejected: [4],
    });
    await readyRound(h, school);
    const at = h.clock.now();

    const result = await h
      .as(school.coordinator.actor)
      .finaliseSchoolRound({ ...school.ref, judgingAttested: true });

    expect(result).toEqual({
      ok: true,
      finalisedAt: at,
      shortlisted: 2,
      notShortlisted: 2,
    });
    const [e1, e2, e3, e4] = [1, 2, 3, 4].map((n) => school.entryIds[n]!);
    expect(await statusesOf(h, [e1, e2, e3, e4])).toEqual({
      [e1]: "submitted_to_foa",
      [e2]: "submitted_to_foa",
      [e3]: "not_shortlisted",
      [e4]: "not_shortlisted",
    });
    expect(await historyOf(h, e1)).toEqual([
      "processing",
      "submitted",
      "school_shortlisted",
      "submitted_to_foa",
    ]);
    expect(await historyOf(h, e4)).toEqual([
      "processing",
      "rejected",
      "not_shortlisted",
    ]);
    const [round] = await h.db.select().from(schoolRound);
    expect(round).toMatchObject({
      status: "finalised",
      finalisedByUserId: school.coordinator.userId,
      finalisedAt: at,
      judgingAttestedByUserId: school.coordinator.userId,
      judgingAttestedAt: at,
      judgingStatementVersion: JUDGING_STATEMENT_VERSION,
    });
    const transitions = await h.db
      .select({
        from: schoolRoundTransition.fromStatus,
        to: schoolRoundTransition.toStatus,
        actorUserId: schoolRoundTransition.actorUserId,
      })
      .from(schoolRoundTransition)
      .orderBy(asc(schoolRoundTransition.at), asc(schoolRoundTransition.id));
    expect(transitions).toEqual([
      { from: null, to: "open", actorUserId: null },
      { from: "open", to: "finalised", actorUserId: school.coordinator.userId },
    ]);
    const deliveries = await finalisedDeliveries(h);
    const payload = {
      roundId: round!.id,
      competitionId: school.competition.id,
      institutionRegistrationId: school.registrationId,
    };
    expect(deliveries).toEqual([
      {
        eventId: expect.any(String),
        handler: "competitions.retry_blocked_moves",
        payload,
      },
      {
        eventId: deliveries[0]?.eventId,
        handler: "school_round.queue_family_outcomes",
        payload,
      },
    ]);
    const audit = await h.db
      .select({
        action: auditLog.action,
        actorUserId: auditLog.actorUserId,
        entityId: auditLog.entityId,
      })
      .from(auditLog)
      .where(eq(auditLog.action, "school_round.finalised"));
    expect(audit).toEqual([
      {
        action: "school_round.finalised",
        actorUserId: school.coordinator.userId,
        entityId: round!.id,
      },
    ]);
    expect(
      await h.as(school.coordinator.actor).getSchoolRound(school.ref)
    ).toMatchObject({
      round: {
        status: "finalised",
        canEdit: false,
        finalised: { at, statementVersion: JUDGING_STATEMENT_VERSION },
      },
    });
  });

  it("finalises a round whose confirmed students submitted nothing", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h, { students: 1, submit: [] });
    const coordinator = h.as(school.coordinator.actor);
    await coordinator.recordPanel({ ...school.ref, members: PANEL });
    await coordinator.certifyConduct(school.ref);

    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 0, notShortlisted: 0 });
  });

  it("emits the event only when finalising, and keeps the round as it is afterwards", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h);
    const categoryId = await readyRound(h, school);
    expect(await finalisedDeliveries(h)).toEqual([]);
    const coordinator = h.as(school.coordinator.actor);
    await coordinator.finaliseSchoolRound({
      ...school.ref,
      judgingAttested: true,
    });

    const deliveries = await finalisedDeliveries(h);
    expect(deliveries.map(({ handler }) => handler)).toEqual([
      "competitions.retry_blocked_moves",
      "school_round.queue_family_outcomes",
    ]);
    expect(new Set(deliveries.map(({ eventId }) => eventId)).size).toBe(1);

    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toEqual({ ok: false, error: "round_not_editable" });
    expect(
      await coordinator.recordPanel({ ...school.ref, members: PANEL })
    ).toEqual({ ok: false, error: "round_not_editable" });
    expect(
      await coordinator.saveShortlist({ ...school.ref, categoryId, picks: [] })
    ).toEqual({ ok: false, error: "round_not_editable" });
    expect(await finalisedDeliveries(h)).toEqual(deliveries);
  });

  it("refuses another institution's coordinator, a participant and a competition manager", async () => {
    const h = await createHarness();
    let other: Awaited<ReturnType<typeof anotherSchool>> | undefined;
    const school = await schoolInJudging(h, {
      beforeJudging: async (built) => {
        other = await anotherSchool(h, built.competition.id);
      },
    });
    await readyRound(h, school);
    const participant = await h.signIn(await h.seed.member());
    const manager = await signedInWith(h, globalManager);

    for (const actor of [other!.coordinator.actor, participant, manager]) {
      await expect(
        h
          .as(actor)
          .finaliseSchoolRound({ ...school.ref, judgingAttested: true })
      ).rejects.toThrow(DomainError);
    }
    const [round] = await h.db.select().from(schoolRound);
    expect(round?.status).toBe("open");
  });

  it("refuses to finalise or edit a school round after FOA suspends the institution", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h);
    const categoryId = await readyRound(h, school);
    const staff = await signedInStaff(h);
    await h.as(staff).decideInstitution({
      institutionId: school.institutionId,
      decision: "suspend",
      reason: "Safeguarding review",
    });
    const coordinator = h.as(school.coordinator.actor);

    await expect(
      coordinator.finaliseSchoolRound({ ...school.ref, judgingAttested: true })
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      coordinator.recordPanel({ ...school.ref, members: PANEL })
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      coordinator.saveShortlist({ ...school.ref, categoryId, picks: [] })
    ).rejects.toMatchObject({ code: "forbidden" });

    const [round] = await h.db.select().from(schoolRound);
    expect(round?.status).toBe("open");
    expect(await finalisedDeliveries(h)).toEqual([]);
  });

  it("refuses to finalise when the institution registration is no longer active", async () => {
    const h = await createHarness();
    const school = await schoolInJudging(h);
    await readyRound(h, school);
    await h.db.execute(
      sql`ALTER TYPE institution_registration_status ADD VALUE 'cancelled'`
    );
    await h.db.execute(
      sql`UPDATE institution_registration SET status = 'cancelled'::institution_registration_status WHERE id = ${school.registrationId}`
    );

    expect(
      await h
        .as(school.coordinator.actor)
        .finaliseSchoolRound({ ...school.ref, judgingAttested: true })
    ).toEqual({ ok: false, error: "not_found" });
    const [round] = await h.db.select().from(schoolRound);
    expect(round?.status).toBe("open");
    expect(await finalisedDeliveries(h)).toEqual([]);
  });
});
