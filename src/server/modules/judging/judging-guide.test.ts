import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Actor } from "@/server/actor";
import type { Discipline } from "@/server/modules/competitions/domain/vocabulary";
import {
  registeredInstitution,
  signedInStaff,
} from "@/server/modules/institutions/testing";
import { createHarness, type Harness } from "@/test/harness";

import { globalManager, seedCompetition, signedInWith } from "./testing";

// Coordinators of verified institutions that hold an active registration
// for a competition read FOA's judging guide for it before their school
// round opens: the published rubric of each discipline it runs. Drafts
// and replaced versions are never shown.

const RUBRIC = [
  {
    label: "Kindness to animals",
    description: "The animal is shown with care.",
    weight: 60,
    minScore: 0,
    maxScore: 10,
  },
  {
    label: "Originality",
    description: "",
    weight: 40,
    minScore: 0,
    maxScore: 10,
  },
];
const REVISED = [
  { ...RUBRIC[0]!, weight: 50 },
  { label: "Effort", description: "", weight: 50, minScore: 1, maxScore: 5 },
];

let schools = 0;

/** An institution in `state`, and a signed-in coordinator of it. */
async function coordinatorOf(
  h: Harness,
  state: "verified" | "pending" | "suspended" = "verified"
) {
  schools += 1;
  const { institutionId, actor: admin } = await registeredInstitution(h, {
    name: `School number ${schools}`,
    contactEmail: `office-${schools}@school.example.test`,
  });
  if (state !== "pending") {
    const staff = await signedInStaff(h);
    await h.as(staff).decideInstitution({
      institutionId,
      decision: "verify",
      reason: "Checked with the principal",
    });
    if (state === "suspended") {
      await h.as(staff).decideInstitution({
        institutionId,
        decision: "suspend",
        reason: "Complaint under review",
      });
    }
  }
  const coordinator = await signedInWith(h, {
    role: "institution_coordinator",
    scope: { type: "institution", id: institutionId },
  });
  return { institutionId, coordinator, admin };
}

async function publish(
  h: Harness,
  manager: Actor,
  competitionId: string,
  discipline: Discipline,
  criteria = RUBRIC
) {
  const draft = await h
    .as(manager)
    .createRubricDraft({ competitionId, discipline });
  if (!draft.ok) throw new Error(`createRubricDraft: ${draft.error}`);
  await h
    .as(manager)
    .updateRubricDraft({ rubricId: draft.rubric.id, criteria });
  const published = await h
    .as(manager)
    .publishRubric({ rubricId: draft.rubric.id });
  if (!published.ok) throw new Error(`publishRubric: ${published.error}`);
  return draft.rubric.id;
}

async function revise(
  h: Harness,
  manager: Actor,
  rubricId: string,
  criteria: typeof RUBRIC
) {
  const next = await h.as(manager).startRubricRevision({ rubricId });
  if (!next.ok) throw new Error(`startRubricRevision: ${next.error}`);
  await h.as(manager).updateRubricDraft({ rubricId: next.rubric.id, criteria });
  return next.rubric.id;
}

/**
 * A published competition running drawing, essay and craft: drawing
 * revised (v2 published, v3 a draft), essay published, craft only a draft.
 */
async function competitionWithRubrics(h: Harness) {
  const manager = await signedInWith(h, globalManager);
  const competition = await seedCompetition(h, {
    disciplines: ["drawing", "essay", "craft"],
    name: "Neighbours on My Street",
  });
  const v1 = await publish(h, manager, competition.id, "drawing");
  const v2 = await revise(h, manager, v1, REVISED);
  await h.as(manager).publishRubric({ rubricId: v2 });
  await revise(h, manager, v2, RUBRIC);
  await publish(h, manager, competition.id, "essay");
  await h
    .as(manager)
    .createRubricDraft({ competitionId: competition.id, discipline: "craft" });
  return { manager, competition };
}

describe("getJudgingGuide", () => {
  it("shows a coordinator of a registered school the published rubric of each discipline, never a draft or an old version", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const { institutionId, coordinator } = await coordinatorOf(h);
    await h.seed.institutionRegistration({
      institutionId,
      competitionId: competition.id,
    });

    const guide = await h
      .as(coordinator)
      .getJudgingGuide({ code: competition.code });

    expect(guide).toEqual({
      ok: true,
      competition: {
        code: competition.code,
        name: "Neighbours on My Street",
        status: "published",
      },
      disciplines: [
        {
          discipline: "drawing",
          rubric: { version: 2, publishedAt: h.clock.now(), criteria: REVISED },
        },
        {
          discipline: "essay",
          rubric: { version: 1, publishedAt: h.clock.now(), criteria: RUBRIC },
        },
        { discipline: "craft", rubric: null },
      ],
    });
  });

  it("shows the registered institution's admin the same guide", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const { institutionId, admin } = await coordinatorOf(h);
    await h.seed.institutionRegistration({
      institutionId,
      competitionId: competition.id,
    });

    const guide = await h.as(admin).getJudgingGuide({ code: competition.code });

    expect(guide).toMatchObject({ ok: true });
  });

  it("refuses a verified school that is not registered for the competition", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const registered = await coordinatorOf(h);
    await h.seed.institutionRegistration({
      institutionId: registered.institutionId,
      competitionId: competition.id,
    });
    const unregistered = await coordinatorOf(h);

    expect(
      await h
        .as(unregistered.coordinator)
        .getJudgingGuide({ code: competition.code })
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await h.as(unregistered.admin).getJudgingGuide({ code: competition.code })
    ).toEqual({ ok: false, error: "not_found" });
    expect(await h.as(unregistered.coordinator).listJudgingGuides()).toEqual(
      []
    );
  });

  it("refuses when the school's registration for the competition is cancelled", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const { institutionId, coordinator } = await coordinatorOf(h);
    const reg = await h.seed.institutionRegistration({
      institutionId,
      competitionId: competition.id,
    });
    await h.db.execute(
      sql`ALTER TYPE institution_registration_status ADD VALUE 'cancelled'`
    );
    await h.db.execute(
      sql`UPDATE institution_registration SET status = 'cancelled'::institution_registration_status WHERE id = ${reg.id}`
    );

    expect(
      await h.as(coordinator).getJudgingGuide({ code: competition.code })
    ).toEqual({ ok: false, error: "not_found" });
    expect(await h.as(coordinator).listJudgingGuides()).toEqual([]);
  });

  it("refuses a registered school once FOA suspends it, even if the actor also coordinates another verified school", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const suspendedSchool = await coordinatorOf(h);
    await h.seed.institutionRegistration({
      institutionId: suspendedSchool.institutionId,
      competitionId: competition.id,
    });
    const otherSchool = await coordinatorOf(h);
    const dualMember = await h.seed.member({
      email: "dual-coordinator@school.example.test",
    });
    await h.seed.grant(dualMember, {
      role: "institution_coordinator",
      scope: { type: "institution", id: suspendedSchool.institutionId },
    });
    await h.seed.grant(dualMember, {
      role: "institution_coordinator",
      scope: { type: "institution", id: otherSchool.institutionId },
    });
    const dualCoordinator = await h.signIn(dualMember);

    const staff = await signedInStaff(h);
    await h.as(staff).decideInstitution({
      institutionId: suspendedSchool.institutionId,
      decision: "suspend",
      reason: "Under review",
    });

    await expect(
      h
        .as(suspendedSchool.coordinator)
        .getJudgingGuide({ code: competition.code })
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(
      await h.as(dualCoordinator).getJudgingGuide({ code: competition.code })
    ).toEqual({ ok: false, error: "not_found" });
    expect(await h.as(dualCoordinator).listJudgingGuides()).toEqual([]);
  });

  it("knows no draft competition, no individuals-only one and no unknown code", async () => {
    const h = await createHarness();
    const { institutionId, coordinator } = await coordinatorOf(h);
    const draft = await seedCompetition(h, { status: "draft" });
    const individuals = await seedCompetition(h, {
      participation: "individuals",
    });
    await h.seed.institutionRegistration({
      institutionId,
      competitionId: draft.id,
    });
    await h.seed.institutionRegistration({
      institutionId,
      competitionId: individuals.id,
    });

    for (const code of [draft.code, individuals.code, "NOPE99"]) {
      expect(await h.as(coordinator).getJudgingGuide({ code }), code).toEqual({
        ok: false,
        error: "not_found",
      });
    }
  });

  it("refuses coordinators of institutions FOA hasn't verified, participants, members and visitors", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const pending = await coordinatorOf(h, "pending");
    const suspended = await coordinatorOf(h, "suspended");
    const participant = await signedInWith(h, {
      role: "participant",
      scope: { type: "global" },
    });
    const member = await signedInWith(h);

    for (const actor of [
      pending.coordinator,
      suspended.coordinator,
      participant,
      member,
      h.visitor(),
    ]) {
      await expect(
        h.as(actor).getJudgingGuide({ code: competition.code })
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(h.as(actor).listJudgingGuides()).rejects.toMatchObject({
        code: "forbidden",
      });
    }
  });
});

describe("listJudgingGuides", () => {
  it("lists only published school competitions the coordinator's verified school is actively registered for", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const schoolsOnly = await seedCompetition(h, {
      participation: "institutions",
      name: "Water for Every Bird",
    });
    await seedCompetition(h, {
      participation: "institutions",
      name: "Unregistered Contest",
    });
    const draft = await seedCompetition(h, { status: "draft" });
    const individuals = await seedCompetition(h, {
      participation: "individuals",
    });
    const { institutionId, coordinator } = await coordinatorOf(h);
    for (const comp of [competition, schoolsOnly, draft, individuals]) {
      await h.seed.institutionRegistration({
        institutionId,
        competitionId: comp.id,
      });
    }

    expect(await h.as(coordinator).listJudgingGuides()).toEqual([
      {
        code: competition.code,
        name: "Neighbours on My Street",
        status: "published",
      },
      {
        code: schoolsOnly.code,
        name: "Water for Every Bird",
        status: "published",
      },
    ]);
  });

  it("lists each competition once even if the actor coordinates two verified schools registered for it", async () => {
    const h = await createHarness();
    const { competition } = await competitionWithRubrics(h);
    const first = await coordinatorOf(h);
    const second = await coordinatorOf(h);
    await h.seed.institutionRegistration({
      institutionId: first.institutionId,
      competitionId: competition.id,
    });
    await h.seed.institutionRegistration({
      institutionId: second.institutionId,
      competitionId: competition.id,
    });
    const dualMember = await h.seed.member({
      email: "two-schools@school.example.test",
    });
    await h.seed.grant(dualMember, {
      role: "institution_coordinator",
      scope: { type: "institution", id: first.institutionId },
    });
    await h.seed.grant(dualMember, {
      role: "institution_coordinator",
      scope: { type: "institution", id: second.institutionId },
    });
    const dualCoordinator = await h.signIn(dualMember);

    expect(await h.as(dualCoordinator).listJudgingGuides()).toEqual([
      {
        code: competition.code,
        name: "Neighbours on My Street",
        status: "published",
      },
    ]);
  });
});
