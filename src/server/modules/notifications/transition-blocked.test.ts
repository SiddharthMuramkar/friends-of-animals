import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { competition, competitionTransitionBlock } from "@/server/db/schema";
import { emit } from "@/server/outbox";
import { createHarness } from "@/test/harness";

import {
  EVENT_VARIABLES,
  transitionBlockNextStep,
  variablesFor,
} from "./audiences";

describe("competition.transition_blocked next-step variables", () => {
  it("exposes transition.nextStep in the event variable allowlist", () => {
    expect(variablesFor("competition.transition_blocked")).toContain(
      "transition.nextStep"
    );
  });

  it("builds distinct, actionable next-step copy for school_rounds_unfinished, rubrics_missing, and unknown reasons", () => {
    const competitionId = "01938a00-0000-7000-8000-00000000abcd";

    const schoolRounds = transitionBlockNextStep(
      "school_rounds_unfinished",
      competitionId
    );
    expect(schoolRounds).toContain(
      `/admin/competitions/${competitionId}/school-rounds`
    );
    expect(schoolRounds.toLowerCase()).not.toContain("rubric");

    const rubrics = transitionBlockNextStep("rubrics_missing", competitionId);
    expect(rubrics).toContain(`/admin/competitions/${competitionId}/rubrics`);
    expect(rubrics.toLowerCase()).toContain("rubric");

    const fallback = transitionBlockNextStep(
      "unexpected_future_guard",
      competitionId
    );
    expect(fallback).toContain("/admin/competitions");
    expect(fallback.toLowerCase()).not.toContain("rubric");
    expect(fallback.toLowerCase()).not.toContain("school-rounds");
  });

  it("loads transition.nextStep in transitionBlockValues for both block reasons", async () => {
    const h = await createHarness();
    const now = h.clock.now();
    const competitionId = randomUUID();
    await h.db.insert(competition).values({
      id: competitionId,
      code: "PAWS27",
      slug: "paws-27",
      name: "Paws on the Pavement",
      status: "school_judging",
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const schoolBlockId = randomUUID();
    const rubricsBlockId = randomUUID();
    await h.db.insert(competitionTransitionBlock).values([
      {
        id: schoolBlockId,
        competitionId,
        fromStatus: "school_judging",
        toStatus: "foa_judging",
        reason: "school_rounds_unfinished",
        details: { missing: 0, open: 1, overdue: 2 },
        blockedAt: now,
      },
      {
        id: rubricsBlockId,
        competitionId,
        fromStatus: "registration_closed",
        toStatus: "school_judging",
        reason: "rubrics_missing",
        details: { missingDisciplines: ["essay"] },
        blockedAt: now,
      },
    ]);

    const entry = EVENT_VARIABLES["competition.transition_blocked"];
    const schoolValues = await entry.load(
      h.db,
      {
        id: randomUUID(),
        eventId: randomUUID(),
        eventType: "competition.transition_blocked",
        occurredAt: now,
        attempt: 1,
        payload: { competitionId, blockId: schoolBlockId },
      },
      h.deps.cipher
    );
    expect(schoolValues["transition.nextStep"]).toContain(
      `/admin/competitions/${competitionId}/school-rounds`
    );
    expect(schoolValues["transition.nextStep"]?.toLowerCase()).not.toContain(
      "rubric"
    );

    const rubricsValues = await entry.load(
      h.db,
      {
        id: randomUUID(),
        eventId: randomUUID(),
        eventType: "competition.transition_blocked",
        occurredAt: now,
        attempt: 1,
        payload: { competitionId, blockId: rubricsBlockId },
      },
      h.deps.cipher
    );
    expect(rubricsValues["transition.nextStep"]).toContain(
      `/admin/competitions/${competitionId}/rubrics`
    );
    expect(rubricsValues["transition.nextStep"]?.toLowerCase()).toContain(
      "rubric"
    );
  });

  it("renders reason-specific email and inbox wording with no raw placeholders for both block reasons", async () => {
    const h = await createHarness();
    const now = h.clock.now();
    const manager = await h.seed.member({
      name: "Priya Nair",
      email: "priya.manager@example.test",
    });
    await h.seed.grant(manager, {
      role: "competition_manager",
      scope: { type: "global" },
    });
    const managerActor = await h.signIn(manager);

    const competitionId = randomUUID();
    await h.db.insert(competition).values({
      id: competitionId,
      code: "PAWS27",
      slug: "paws-render-27",
      name: "Paws on the Pavement",
      status: "school_judging",
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const schoolBlockId = randomUUID();
    const rubricsBlockId = randomUUID();
    await h.db.insert(competitionTransitionBlock).values([
      {
        id: schoolBlockId,
        competitionId,
        fromStatus: "school_judging",
        toStatus: "foa_judging",
        reason: "school_rounds_unfinished",
        details: { missing: 0, open: 0, overdue: 2 },
        blockedAt: now,
      },
      {
        id: rubricsBlockId,
        competitionId,
        fromStatus: "registration_closed",
        toStatus: "school_judging",
        reason: "rubrics_missing",
        details: { missingDisciplines: ["essay"] },
        blockedAt: now,
      },
    ]);

    const beforeSchool = h.email.sent.length;
    await emit(h.db, h.clock, {
      type: "competition.transition_blocked",
      aggregate: { type: "competition", id: competitionId },
      payload: { competitionId, blockId: schoolBlockId },
    });
    expect(await h.drain()).toMatchObject({ failed: 0 });
    const schoolEmail = h.email.sent
      .slice(beforeSchool)
      .find((m) => m.to === manager.email);
    expect(schoolEmail?.subject).toBe(
      "Paws on the Pavement can't move to FOA judging yet"
    );
    expect(schoolEmail?.text).toContain("2 school rounds are not finished yet");
    expect(schoolEmail?.text).toContain(
      `/admin/competitions/${competitionId}/school-rounds`
    );
    expect(schoolEmail?.text.toLowerCase()).not.toContain("rubric");
    expect(schoolEmail?.text).not.toMatch(/\{\{|\}\}/);
    expect(schoolEmail?.html).not.toMatch(/\{\{|\}\}/);

    const beforeRubrics = h.email.sent.length;
    await emit(h.db, h.clock, {
      type: "competition.transition_blocked",
      aggregate: { type: "competition", id: competitionId },
      payload: { competitionId, blockId: rubricsBlockId },
    });
    expect(await h.drain()).toMatchObject({ failed: 0 });
    const rubricsEmail = h.email.sent
      .slice(beforeRubrics)
      .find((m) => m.to === manager.email);
    expect(rubricsEmail?.subject).toBe(
      "Paws on the Pavement can't move to school judging yet"
    );
    expect(rubricsEmail?.text).toContain(
      "These disciplines have no published rubric yet: Essay."
    );
    expect(rubricsEmail?.text).toContain(
      `/admin/competitions/${competitionId}/rubrics`
    );
    expect(rubricsEmail?.text).not.toContain("school-rounds");
    expect(rubricsEmail?.text).not.toMatch(/\{\{|\}\}/);
    expect(rubricsEmail?.html).not.toMatch(/\{\{|\}\}/);

    const inbox = await h.as(managerActor).listInbox();
    expect(inbox).toHaveLength(2);
    for (const item of inbox) {
      expect(item.title).not.toMatch(/\{\{|\}\}/);
      expect(item.body).not.toMatch(/\{\{|\}\}/);
    }
  });
});
