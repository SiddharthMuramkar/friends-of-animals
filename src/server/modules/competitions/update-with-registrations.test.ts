import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  auditLog,
  competition,
  competitionAgeGroup,
  competitionCategory,
  registration,
} from "@/server/db/schema";
import {
  confirmedAdult,
  confirmedChild,
  typedEssay,
} from "@/server/modules/entries/testing";
import { openToIndividuals } from "@/server/modules/participants/testing";
import { schoolInJudging } from "@/server/modules/school-round/testing";
import { createHarness, type Harness } from "@/test/harness";

import { signInManager } from "./testing";

async function ageGroupRows(h: Harness, competitionId: string) {
  return h.db
    .select()
    .from(competitionAgeGroup)
    .where(eq(competitionAgeGroup.competitionId, competitionId))
    .orderBy(asc(competitionAgeGroup.position));
}

async function categoryRows(h: Harness, competitionId: string) {
  return h.db
    .select()
    .from(competitionCategory)
    .where(eq(competitionCategory.competitionId, competitionId));
}

async function updateAuditCount(h: Harness, competitionId: string) {
  const rows = await h.db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(eq(auditLog.entityId, competitionId));
  return rows.length;
}

describe("updateCompetition with existing registrations", () => {
  it("renames an existing age group and updates bounds/order in place without crashing, preserving registration and category links", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const adult = await confirmedAdult(h, { competition: contest });
    const child = await confirmedChild(h, { competition: contest });
    await typedEssay(h, adult, "Water bowls help neighbourhood dogs.");

    const groupsBefore = await ageGroupRows(h, contest.id);
    const categoriesBefore = await categoryRows(h, contest.id);
    const teensBefore = groupsBefore.find((g) => g.label === "13–17")!;
    const adultsBefore = groupsBefore.find((g) => g.label === "Adults")!;
    const adultEssayBefore = categoriesBefore.find(
      (c) => c.discipline === "essay" && c.ageGroupId === adultsBefore.id
    )!;

    // Rename, update bounds, and swap order using IDs returned by getCompetitionForEdit.
    const edit = await h
      .as(manager)
      .getCompetitionForEdit({ competitionId: contest.id });
    if (!edit.ok) throw new Error(edit.error);

    const updated = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      ageGroups: [
        { id: adultsBefore.id, label: "Open (18+)", minAge: 18, maxAge: 95 },
        { id: teensBefore.id, label: "Youth (12–17)", minAge: 12, maxAge: 17 },
      ],
      categories: [
        { discipline: "drawing", ageGroup: "Youth (12–17)" },
        { discipline: "drawing", ageGroup: "Open (18+)" },
        { discipline: "essay", ageGroup: "Open (18+)" },
      ],
    });

    expect(updated).toEqual({ ok: true, changed: true });

    const groupsAfter = await ageGroupRows(h, contest.id);
    expect(
      groupsAfter.map(({ id, label, minAge, maxAge, position }) => ({
        id,
        label,
        minAge,
        maxAge,
        position,
      }))
    ).toEqual([
      {
        id: adultsBefore.id,
        label: "Open (18+)",
        minAge: 18,
        maxAge: 95,
        position: 0,
      },
      {
        id: teensBefore.id,
        label: "Youth (12–17)",
        minAge: 12,
        maxAge: 17,
        position: 1,
      },
    ]);

    const categoriesAfter = await categoryRows(h, contest.id);
    const adultEssayAfter = categoriesAfter.find(
      (c) => c.discipline === "essay" && c.ageGroupId === adultsBefore.id
    );
    expect(adultEssayAfter?.id).toBe(adultEssayBefore.id);

    const [adultReg] = await h.db
      .select({ ageGroupId: registration.ageGroupId })
      .from(registration)
      .where(eq(registration.id, adult.registrationId));
    const [childReg] = await h.db
      .select({ ageGroupId: registration.ageGroupId })
      .from(registration)
      .where(eq(registration.id, child.registrationId));
    expect(adultReg?.ageGroupId).toBe(adultsBefore.id);
    expect(childReg?.ageGroupId).toBe(teensBefore.id);
  });

  it("renames an age group in place even when IDs are not passed (matching by bounds/position)", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const adult = await confirmedAdult(h, { competition: contest });
    const adultsBefore = (await ageGroupRows(h, contest.id)).find(
      (g) => g.label === "Adults"
    )!;

    const updated = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      ageGroups: [
        { label: "13–17", minAge: 13, maxAge: 17 },
        { label: "Adults (18+)", minAge: 18, maxAge: 99 },
      ],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "essay", ageGroup: "Adults (18+)" },
      ],
    });

    expect(updated).toEqual({ ok: true, changed: true });

    const adultsAfter = (await ageGroupRows(h, contest.id)).find(
      (g) => g.label === "Adults (18+)"
    );
    expect(adultsAfter?.id).toBe(adultsBefore.id);

    const [adultReg] = await h.db
      .select({ ageGroupId: registration.ageGroupId })
      .from(registration)
      .where(eq(registration.id, adult.registrationId));
    expect(adultReg?.ageGroupId).toBe(adultsBefore.id);
  });

  it("swaps age group labels cleanly without unique-index collisions", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });
    await confirmedAdult(h, { competition: contest });
    await confirmedChild(h, { competition: contest });
    const [first, second] = await ageGroupRows(h, contest.id);

    const updated = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      ageGroups: [
        { id: first!.id, label: "Adults", minAge: 13, maxAge: 17 },
        { id: second!.id, label: "13–17", minAge: 18, maxAge: 99 },
      ],
      categories: [
        { discipline: "drawing", ageGroup: "Adults" },
        { discipline: "drawing", ageGroup: "13–17" },
      ],
    });

    expect(updated).toEqual({ ok: true, changed: true });
    const after = await ageGroupRows(h, contest.id);
    expect(after.map((g) => ({ id: g.id, label: g.label }))).toEqual([
      { id: first!.id, label: "Adults" },
      { id: second!.id, label: "13–17" },
    ]);
  });

  it("adds a new age group and discipline category after registrations exist", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });
    await confirmedAdult(h, { competition: contest });
    const groupsBefore = await ageGroupRows(h, contest.id);
    const catsBefore = await categoryRows(h, contest.id);

    const updated = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      disciplines: ["drawing", "painting"],
      ageGroups: [
        { label: "Juniors", minAge: 6, maxAge: 12 },
        { label: "13–17", minAge: 13, maxAge: 17 },
        { label: "Adults", minAge: 18, maxAge: 99 },
      ],
      categories: [
        { discipline: "drawing", ageGroup: "Juniors" },
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
        { discipline: "painting", ageGroup: "Adults" },
      ],
    });

    expect(updated).toEqual({ ok: true, changed: true });
    const groupsAfter = await ageGroupRows(h, contest.id);
    expect(groupsAfter.map((g) => g.label)).toEqual([
      "Juniors",
      "13–17",
      "Adults",
    ]);
    for (const prev of groupsBefore) {
      expect(groupsAfter.find((g) => g.label === prev.label)?.id).toBe(prev.id);
    }
    const catsAfter = await categoryRows(h, contest.id);
    expect(catsAfter).toHaveLength(4);
    for (const prev of catsBefore) {
      expect(catsAfter.some((c) => c.id === prev.id)).toBe(true);
    }
  });

  it("deletes an unused age group and an unused category while keeping registered ones intact", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const adult = await confirmedAdult(h, { competition: contest });
    await typedEssay(h, adult, "Compassion for every street animal.");

    const adultsBefore = (await ageGroupRows(h, contest.id)).find(
      (g) => g.label === "Adults"
    )!;
    const adultEssayBefore = (await categoryRows(h, contest.id)).find(
      (c) => c.discipline === "essay" && c.ageGroupId === adultsBefore.id
    )!;

    // Remove unused age group "13–17" and unused category (drawing, Adults).
    const updated = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      disciplines: ["essay"],
      ageGroups: [
        { id: adultsBefore.id, label: "Adults", minAge: 18, maxAge: 99 },
      ],
      categories: [{ discipline: "essay", ageGroup: "Adults" }],
    });

    expect(updated).toEqual({ ok: true, changed: true });
    const groupsAfter = await ageGroupRows(h, contest.id);
    expect(groupsAfter).toHaveLength(1);
    expect(groupsAfter[0]?.id).toBe(adultsBefore.id);
    expect(groupsAfter[0]?.position).toBe(0);

    const catsAfter = await categoryRows(h, contest.id);
    expect(catsAfter).toHaveLength(1);
    expect(catsAfter[0]?.id).toBe(adultEssayBefore.id);
  });

  it("refuses deleting an age group that has registrations without crashing and leaves the DB consistent", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });
    await confirmedAdult(h, { competition: contest });

    const [compBefore] = await h.db
      .select()
      .from(competition)
      .where(eq(competition.id, contest.id));
    const groupsBefore = await ageGroupRows(h, contest.id);
    const catsBefore = await categoryRows(h, contest.id);
    const auditBefore = await updateAuditCount(h, contest.id);
    const teensBefore = groupsBefore.find((g) => g.label === "13–17")!;

    const result = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      name: "Changed Name That Must Not Save",
      ageGroups: [
        { id: teensBefore.id, label: "13–17", minAge: 13, maxAge: 17 },
      ],
      categories: [{ discipline: "drawing", ageGroup: "13–17" }],
    });

    expect(result).toEqual({
      ok: false,
      error: "age_group_in_use",
      ageGroups: ["Adults"],
    });

    const [compAfter] = await h.db
      .select()
      .from(competition)
      .where(eq(competition.id, contest.id));
    expect(compAfter?.name).toBe(compBefore?.name);
    expect(await ageGroupRows(h, contest.id)).toEqual(groupsBefore);
    expect(await categoryRows(h, contest.id)).toEqual(catsBefore);
    expect(await updateAuditCount(h, contest.id)).toBe(auditBefore);
  });

  it("refuses replacing an in-use age group with a newly added unrelated group", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });
    await confirmedAdult(h, { competition: contest });
    const teensBefore = (await ageGroupRows(h, contest.id)).find(
      (g) => g.label === "13–17"
    )!;

    const result = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      ageGroups: [
        { id: teensBefore.id, label: "13–17", minAge: 13, maxAge: 17 },
        { label: "Kids", minAge: 5, maxAge: 10 },
      ],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Kids" },
      ],
    });

    expect(result).toEqual({
      ok: false,
      error: "age_group_in_use",
      ageGroups: ["Adults"],
    });
  });

  it("refuses deleting a category that has an entry without crashing and leaves the DB consistent", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const adult = await confirmedAdult(h, { competition: contest });
    await typedEssay(h, adult, "A kind story about street animals.");

    const catsBefore = await categoryRows(h, contest.id);
    const auditBefore = await updateAuditCount(h, contest.id);

    const result = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });

    expect(result).toEqual({
      ok: false,
      error: "category_in_use",
      categories: [{ discipline: "essay", ageGroup: "Adults" }],
    });
    expect(await categoryRows(h, contest.id)).toEqual(catsBefore);
    expect(await updateAuditCount(h, contest.id)).toBe(auditBefore);
  });

  it("refuses deleting the last remaining category of an age group with an active registration", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    await confirmedAdult(h, { competition: contest });
    const catsBefore = await categoryRows(h, contest.id);

    const result = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      categories: [{ discipline: "drawing", ageGroup: "13–17" }],
    });

    expect(result).toEqual({
      ok: false,
      error: "category_in_use",
      categories: [{ discipline: "essay", ageGroup: "Adults" }],
    });
    expect(await categoryRows(h, contest.id)).toEqual(catsBefore);
  });

  it("refuses deleting a category referenced by a school round pick without crashing", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const round = await schoolInJudging(h, { students: 2, submit: [1] });

    const groupsBefore = await ageGroupRows(h, round.competition.id);
    const catsBefore = await categoryRows(h, round.competition.id);
    const group10to13 = groupsBefore.find((g) => g.label === "10–13")!;
    const photoCat = catsBefore.find(
      (c) => c.discipline === "photography" && c.ageGroupId === group10to13.id
    )!;
    const picked = await h.as(round.coordinator.actor).saveShortlist({
      ...round.ref,
      categoryId: photoCat.id,
      picks: [{ entryId: round.entryIds[1]!, position: 1 }],
    });
    expect(picked).toMatchObject({ ok: true });

    const edit = await h
      .as(manager)
      .getCompetitionForEdit({ competitionId: round.competition.id });
    if (!edit.ok) throw new Error(edit.error);

    const withoutPhotography = edit.competition.fields.categories.filter(
      (c) => c.discipline !== "photography"
    );
    const result = await h.as(manager).updateCompetition({
      competitionId: round.competition.id,
      categories: withoutPhotography,
    });

    expect(result).toEqual({
      ok: false,
      error: "category_in_use",
      categories: [{ discipline: "photography", ageGroup: "10–13" }],
    });
    expect(await categoryRows(h, round.competition.id)).toEqual(catsBefore);
  });

  it("refuses deleting an age group referenced only by a withdrawn registration without crashing", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });
    const adult = await confirmedAdult(h, { competition: contest });
    await h.db
      .update(registration)
      .set({ status: "withdrawn" })
      .where(eq(registration.id, adult.registrationId));

    const teensBefore = (await ageGroupRows(h, contest.id)).find(
      (g) => g.label === "13–17"
    )!;
    const result = await h.as(manager).updateCompetition({
      competitionId: contest.id,
      ageGroups: [
        { id: teensBefore.id, label: "13–17", minAge: 13, maxAge: 17 },
      ],
      categories: [{ discipline: "drawing", ageGroup: "13–17" }],
    });

    expect(result).toEqual({
      ok: false,
      error: "age_group_in_use",
      ageGroups: ["Adults"],
    });
  });

  it("refuses malformed or duplicate age group ids with invalid_input", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "drawing", ageGroup: "Adults" },
      ],
    });
    const [first] = await ageGroupRows(h, contest.id);

    expect(
      await h.as(manager).updateCompetition({
        competitionId: contest.id,
        ageGroups: [
          { id: "not-a-uuid", label: "13–17", minAge: 13, maxAge: 17 },
          { label: "Adults", minAge: 18, maxAge: 99 },
        ],
      })
    ).toEqual({ ok: false, error: "invalid_input", fields: ["ageGroups"] });

    expect(
      await h.as(manager).updateCompetition({
        competitionId: contest.id,
        ageGroups: [
          { id: first!.id, label: "13–17", minAge: 13, maxAge: 17 },
          { id: first!.id, label: "Adults", minAge: 18, maxAge: 99 },
        ],
      })
    ).toEqual({ ok: false, error: "invalid_input", fields: ["ageGroups"] });
  });
});
