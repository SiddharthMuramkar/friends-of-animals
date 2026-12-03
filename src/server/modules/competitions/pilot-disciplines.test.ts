// #353: outside local and ci fakes no video is processed, so videography
// can't be chosen when a competition is created or edited.

import { describe, expect, it } from "vitest";

import { createHarness, TEST_FILES, type Harness } from "@/test/harness";

import { signInManager } from "./testing";

function production(h: Harness) {
  h.deps.files = {
    ...TEST_FILES,
    appEnv: "production",
    processing: { storage: true, steps: ["scan", "images"] },
  };
}

describe("videography in production", () => {
  it("can't be chosen for a new competition", async () => {
    const h = await createHarness();
    production(h);
    const manager = await signInManager(h);

    expect(
      await h.as(manager).createCompetition({
        code: "WATER27",
        name: "A Bowl of Water",
        disciplines: ["photography", "videography"],
      })
    ).toEqual({ ok: false, error: "invalid_input", fields: ["disciplines"] });
    expect(
      await h.as(manager).createCompetition({
        code: "WATER27",
        name: "A Bowl of Water",
        disciplines: ["photography", "essay"],
      })
    ).toMatchObject({ ok: true });
  });

  it("can't be added to a competition, which stays editable otherwise", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const created = await h.as(manager).createCompetition({
      code: "WATER27",
      name: "A Bowl of Water",
      disciplines: ["videography"],
    });
    if (!created.ok) throw new Error(JSON.stringify(created));
    const competitionId = created.competition.id;
    production(h);

    // Already chosen (before production's rule): kept, and editable.
    expect(
      await h.as(manager).updateCompetition({
        competitionId,
        name: "Bowls of Water",
        disciplines: ["videography", "essay"],
      })
    ).toMatchObject({ ok: true });

    const fresh = await h.as(manager).createCompetition({
      code: "BOWL27",
      name: "Another Bowl",
      disciplines: ["essay"],
    });
    if (!fresh.ok) throw new Error(JSON.stringify(fresh));
    expect(
      await h.as(manager).updateCompetition({
        competitionId: fresh.competition.id,
        disciplines: ["essay", "videography"],
      })
    ).toEqual({ ok: false, error: "invalid_input", fields: ["disciplines"] });
  });

  it("is offered locally, where fakes process videos", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    expect(
      await h.as(manager).createCompetition({
        code: "WATER27",
        name: "A Bowl of Water",
        disciplines: ["videography"],
      })
    ).toMatchObject({ ok: true });
  });
});
