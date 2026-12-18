import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { competition } from "@/server/db/schema";
import type { RubricCriterion } from "@/server/modules/judging";
import { createHarness } from "@/test/harness";

import { completeFields, seedPublishableTerms, signInManager } from "./testing";

const DRAWING_V1: RubricCriterion[] = [
  {
    label: "Theme and kindness",
    description: "Shows care for animals on your street.",
    weight: 50,
    minScore: 0,
    maxScore: 10,
  },
  {
    label: "Originality",
    description: "Your own observation and visual idea.",
    weight: 30,
    minScore: 0,
    maxScore: 10,
  },
  {
    label: "Care in making",
    description: "",
    weight: 20,
    minScore: 1,
    maxScore: 5,
  },
];

const DRAWING_V2: RubricCriterion[] = [
  {
    label: "Kindness story",
    description: "Clear animal-welfare message.",
    weight: 60,
    minScore: 0,
    maxScore: 10,
  },
  {
    label: "Craft and effort",
    description: "Thoughtful use of lines and colour.",
    weight: 40,
    minScore: 0,
    maxScore: 10,
  },
];

const PAINTING_V1: RubricCriterion[] = [
  {
    label: "Colour and mood",
    description: "Expressive use of paint.",
    weight: 45,
    minScore: 0,
    maxScore: 10,
  },
  {
    label: "Theme alignment",
    description: "Connects clearly to the contest theme.",
    weight: 55,
    minScore: 0,
    maxScore: 10,
  },
];

async function setUpCompetition(overrides = {}) {
  const h = await createHarness();
  const manager = await signInManager(h);
  const created = await h
    .as(manager)
    .createCompetition(completeFields(overrides));
  if (!created.ok) throw new Error(created.error);
  await seedPublishableTerms(h, created.competition.id);
  return {
    h,
    manager,
    competitionId: created.competition.id,
    slug: created.competition.slug,
  };
}

describe("public competition rubrics", () => {
  it("returns published rubrics in the competition's discipline order with ordered criteria and zero staff fields", async () => {
    const { h, manager, competitionId, slug } = await setUpCompetition({
      disciplines: ["drawing", "painting"],
    });
    const published = await h.as(manager).publishCompetition({ competitionId });
    if (!published.ok) throw new Error(published.error);

    // Publish painting first, then drawing: result must follow competition.disciplines order.
    const paintingDraft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "painting" });
    if (!paintingDraft.ok) throw new Error(paintingDraft.error);
    const paintingPub = await h.as(manager).publishRubric({
      rubricId: paintingDraft.rubric.id,
      criteria: PAINTING_V1,
    });
    if (!paintingPub.ok) throw new Error(paintingPub.error);

    const drawingDraft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "drawing" });
    if (!drawingDraft.ok) throw new Error(drawingDraft.error);
    const drawingPub = await h.as(manager).publishRubric({
      rubricId: drawingDraft.rubric.id,
      criteria: DRAWING_V1,
    });
    if (!drawingPub.ok) throw new Error(drawingPub.error);

    const found = await h.as(h.visitor()).getPublishedCompetition({ slug });

    expect(found?.rubrics).toEqual([
      { discipline: "drawing", criteria: DRAWING_V1 },
      { discipline: "painting", criteria: PAINTING_V1 },
    ]);
    // Ensure zero internal/staff fields leak onto the public view.
    for (const r of found?.rubrics ?? []) {
      expect(Object.keys(r).sort()).toEqual(["criteria", "discipline"]);
      for (const c of r.criteria) {
        expect(Object.keys(c).sort()).toEqual([
          "description",
          "label",
          "maxScore",
          "minScore",
          "weight",
        ]);
      }
    }
  });

  it("never exposes draft rubrics or superseded versions", async () => {
    const { h, manager, competitionId, slug } = await setUpCompetition({
      disciplines: ["drawing", "painting"],
    });
    await h.as(manager).publishCompetition({ competitionId });

    // Painting stays a draft only.
    const paintingDraft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "painting" });
    if (!paintingDraft.ok) throw new Error(paintingDraft.error);
    await h.as(manager).updateRubricDraft({
      rubricId: paintingDraft.rubric.id,
      criteria: [
        {
          label: "Secret unpublished criterion",
          description: "Internal note",
          weight: 50,
          minScore: 0,
          maxScore: 10,
        },
      ],
    });

    // Drawing is published (v1), then a v2 revision draft is started and edited.
    const drawingV1 = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "drawing" });
    if (!drawingV1.ok) throw new Error(drawingV1.error);
    await h.as(manager).publishRubric({
      rubricId: drawingV1.rubric.id,
      criteria: DRAWING_V1,
    });
    const drawingV2 = await h
      .as(manager)
      .startRubricRevision({ rubricId: drawingV1.rubric.id });
    if (!drawingV2.ok) throw new Error(drawingV2.error);
    await h.as(manager).updateRubricDraft({
      rubricId: drawingV2.rubric.id,
      criteria: DRAWING_V2,
    });

    const beforePublishV2 = await h
      .as(h.visitor())
      .getPublishedCompetition({ slug });
    expect(beforePublishV2?.rubrics).toEqual([
      { discipline: "drawing", criteria: DRAWING_V1 },
    ]);

    // Once v2 is published, v1 is superseded and only v2 appears.
    await h.as(manager).publishRubric({ rubricId: drawingV2.rubric.id });

    const afterPublishV2 = await h
      .as(h.visitor())
      .getPublishedCompetition({ slug });
    expect(afterPublishV2?.rubrics).toEqual([
      { discipline: "drawing", criteria: DRAWING_V2 },
    ]);
  });

  it("keeps locked rubrics visible once judging starts", async () => {
    const { h, manager, competitionId, slug } = await setUpCompetition({
      disciplines: ["drawing"],
      categories: [{ discipline: "drawing", ageGroup: "Group A" }],
    });
    await h.as(manager).publishCompetition({ competitionId });

    const draft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "drawing" });
    if (!draft.ok) throw new Error(draft.error);
    await h.as(manager).publishRubric({
      rubricId: draft.rubric.id,
      criteria: DRAWING_V1,
    });

    // Entering school_judging locks rubrics against further edits.
    await h.db
      .update(competition)
      .set({ status: "school_judging" })
      .where(eq(competition.id, competitionId));

    const found = await h.as(h.visitor()).getPublishedCompetition({ slug });
    expect(found?.status).toBe("school_judging");
    expect(found?.rubrics).toEqual([
      { discipline: "drawing", criteria: DRAWING_V1 },
    ]);
  });

  it("excludes published rubrics for disciplines no longer offered by the competition", async () => {
    const { h, manager, competitionId, slug } = await setUpCompetition({
      disciplines: ["drawing", "painting"],
    });
    await h.as(manager).publishCompetition({ competitionId });

    for (const [discipline, criteria] of [
      ["drawing", DRAWING_V1],
      ["painting", PAINTING_V1],
    ] as const) {
      const draft = await h
        .as(manager)
        .createRubricDraft({ competitionId, discipline });
      if (!draft.ok) throw new Error(draft.error);
      await h.as(manager).publishRubric({
        rubricId: draft.rubric.id,
        criteria: [...criteria],
      });
    }

    // Remove painting from the competition before registration opens.
    const updated = await h.as(manager).updateCompetition({
      competitionId,
      disciplines: ["drawing"],
      categories: [
        { discipline: "drawing", ageGroup: "Group A" },
        { discipline: "drawing", ageGroup: "Group B" },
      ],
    });
    expect(updated).toEqual({ ok: true, changed: true });

    const found = await h.as(h.visitor()).getPublishedCompetition({ slug });
    expect(found?.rubrics).toEqual([
      { discipline: "drawing", criteria: DRAWING_V1 },
    ]);
  });

  it("populates published rubrics in previewCompetition while hiding drafts", async () => {
    const { h, manager, competitionId, slug } = await setUpCompetition({
      disciplines: ["drawing", "painting"],
    });

    const drawingDraft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "drawing" });
    if (!drawingDraft.ok) throw new Error(drawingDraft.error);
    await h.as(manager).publishRubric({
      rubricId: drawingDraft.rubric.id,
      criteria: DRAWING_V1,
    });

    // Leave painting as draft only.
    await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "painting" });

    // A draft competition stays hidden from public reads even when a rubric is published.
    expect(
      await h.as(h.visitor()).getPublishedCompetition({ slug })
    ).toBeNull();

    const preview = await h.as(manager).previewCompetition({ competitionId });

    expect(preview.ok && preview.competition?.rubrics).toEqual([
      { discipline: "drawing", criteria: DRAWING_V1 },
    ]);
  });
});

describe("public competition listing fees", () => {
  it("returns real stored fees per offered route on listPublishedCompetitions", async () => {
    const { h, manager, competitionId } = await setUpCompetition({
      participation: "both",
    });
    const setFees = await h.as(manager).setCompetitionFees({
      competitionId,
      fees: { institution: "0", individual: "150.50" },
      currency: "INR",
    });
    expect(setFees.ok).toBe(true);
    const published = await h.as(manager).publishCompetition({ competitionId });
    expect(published.ok).toBe(true);

    const listed = await h.as(h.visitor()).listPublishedCompetitions();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.fees).toEqual([
      { route: "individual", kind: "amount", paise: 15050n },
      { route: "institution", kind: "free" },
    ]);
  });
});
