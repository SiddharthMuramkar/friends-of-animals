import { randomInt, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  competition,
  competitionTransitionBlock,
  messageTemplate,
} from "@/server/db/schema";
import { emit } from "@/server/outbox";
import { createPgWorld, type PgWorld } from "@/test/pg";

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

describe("competition.transition_blocked migration and rendering on Postgres", () => {
  it("migrates message_template and renders distinct, placeholder-free instructions for school_rounds_unfinished and rubrics_missing", async () => {
    const templates = await world.db
      .select({
        channel: messageTemplate.channel,
        body: messageTemplate.body,
        variables: messageTemplate.variables,
      })
      .from(messageTemplate)
      .where(eq(messageTemplate.key, "competition.transition_blocked"));

    const emailTemplate = templates.find((row) => row.channel === "email");
    const inAppTemplate = templates.find((row) => row.channel === "in_app");
    expect(emailTemplate?.variables).toContain("transition.nextStep");
    expect(emailTemplate?.body).toContain("{{transition.nextStep}}");
    expect(emailTemplate?.body).not.toContain("open the competition's rubrics");
    expect(inAppTemplate?.variables).toContain("transition.nextStep");

    const now = world.clock.now();
    const code = freshCode();
    const competitionId = randomUUID();
    await world.db.insert(competition).values({
      id: competitionId,
      code,
      slug: `tb-${code.toLowerCase()}`,
      name: `Transition Block Check ${code}`,
      status: "school_judging",
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const manager = await world.seed.member({
      name: "Meera Menon",
      email: world.uniqueEmail(),
    });
    await world.seed.grant(manager, {
      role: "competition_manager",
      scope: { type: "competition", id: competitionId },
    });
    const managerActor = await world.signedIn(manager);

    const schoolBlockId = randomUUID();
    const rubricsBlockId = randomUUID();
    await world.db.insert(competitionTransitionBlock).values([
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

    const beforeSchool = world.deps.email.sent.length;
    await emit(world.db, world.clock, {
      type: "competition.transition_blocked",
      aggregate: { type: "competition", id: competitionId },
      payload: { competitionId, blockId: schoolBlockId },
    });
    await world.drain();

    const schoolEmail = world.deps.email.sent
      .slice(beforeSchool)
      .find((message) => message.to === manager.email);
    expect(schoolEmail?.subject).toBe(
      `Transition Block Check ${code} can't move to FOA judging yet`
    );
    expect(schoolEmail?.text).toContain("3 school rounds are not finished yet");
    expect(schoolEmail?.text).toContain(
      `/admin/competitions/${competitionId}/school-rounds`
    );
    expect(schoolEmail?.text.toLowerCase()).not.toContain("rubric");
    expect(schoolEmail?.text).not.toMatch(/\{\{|\}\}/);
    expect(schoolEmail?.html).not.toMatch(/\{\{|\}\}/);

    const beforeRubrics = world.deps.email.sent.length;
    await emit(world.db, world.clock, {
      type: "competition.transition_blocked",
      aggregate: { type: "competition", id: competitionId },
      payload: { competitionId, blockId: rubricsBlockId },
    });
    await world.drain();

    const rubricsEmail = world.deps.email.sent
      .slice(beforeRubrics)
      .find((message) => message.to === manager.email);
    expect(rubricsEmail?.subject).toBe(
      `Transition Block Check ${code} can't move to school judging yet`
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

    const inbox = await world.as(managerActor).listInbox();
    expect(inbox).toHaveLength(2);
    for (const item of inbox) {
      expect(item.title).not.toMatch(/\{\{|\}\}/);
      expect(item.body).not.toMatch(/\{\{|\}\}/);
    }
  });
});
