import { describe, expect, it } from "vitest";

import { createHarness, type Harness } from "@/test/harness";

import type { CompetitionInput } from "./fields";
import { completeFields, seedPublishableTerms, signInManager } from "./testing";

async function createPublishableDraft(h: Harness, input: CompetitionInput) {
  const manager = await signInManager(h);
  const created = await h.as(manager).createCompetition(input);
  if (!created.ok) throw new Error(`Create failed: ${JSON.stringify(created)}`);
  await seedPublishableTerms(h, created.competition.id);
  return { manager, competitionId: created.competition.id };
}

describe("competitions with optional submissions_open key date", () => {
  it("persists, publishes, updates, and reads submissions_open in chronological timeline order", async () => {
    const h = await createHarness();
    const { manager, competitionId } = await createPublishableDraft(
      h,
      completeFields({
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          registration_closes: "2027-02-01T23:59",
          submissions_open: "2027-02-05T09:00",
          submissions_close: "2027-02-28T23:59",
          school_round_closes: "2027-03-10T18:00",
        },
      })
    );

    const published = await h.as(manager).publishCompetition({ competitionId });
    expect(published).toMatchObject({ ok: true });

    const edit = await h.as(manager).getCompetitionForEdit({ competitionId });
    expect(edit).toMatchObject({
      ok: true,
      competition: {
        fields: {
          keyDates: {
            registration_opens: "2027-01-15T10:00",
            submissions_open: "2027-02-05T09:00",
            registration_closes: "2027-02-01T23:59",
            submissions_close: "2027-02-28T23:59",
            school_round_closes: "2027-03-10T18:00",
          },
        },
      },
    });

    const publicView = await h
      .as(h.visitor())
      .getPublishedCompetition({ slug: "neighbours-on-my-street" });
    expect(publicView).not.toBeNull();
    if (!publicView) return;
    // registration_closes (1 Feb) comes chronologically before submissions_open (5 Feb).
    expect(publicView.keyDates.map((d) => d.kind)).toEqual([
      "registration_opens",
      "registration_closes",
      "submissions_open",
      "submissions_close",
      "school_round_closes",
    ]);

    // Clearing submissions_open on a published competition remains valid (optional).
    const cleared = await h.as(manager).updateCompetition({
      competitionId,
      ...completeFields({
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          registration_closes: "2027-02-01T23:59",
          submissions_close: "2027-02-28T23:59",
          school_round_closes: "2027-03-10T18:00",
        },
      }),
    });
    expect(cleared).toEqual({ ok: true, changed: true });

    const afterClear = await h
      .as(h.visitor())
      .getPublishedCompetition({ slug: "neighbours-on-my-street" });
    expect(afterClear).not.toBeNull();
    if (!afterClear) return;
    expect(afterClear.keyDates.map((d) => d.kind)).toEqual([
      "registration_opens",
      "registration_closes",
      "submissions_close",
      "school_round_closes",
    ]);
  });

  it("refuses publishing when submissions_open is before registration_opens or not before submissions_close", async () => {
    const h = await createHarness();
    const { manager, competitionId } = await createPublishableDraft(
      h,
      completeFields({
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          submissions_open: "2027-01-14T10:00",
          registration_closes: "2027-02-15T23:59",
          submissions_close: "2027-02-28T23:59",
          school_round_closes: "2027-03-10T18:00",
        },
      })
    );

    expect(await h.as(manager).publishCompetition({ competitionId })).toEqual({
      ok: false,
      error: "not_ready",
      problems: [
        {
          field: "keyDates",
          code: "must_follow",
          kind: "submissions_open",
          other: "registration_opens",
        },
      ],
    });

    await h.as(manager).updateCompetition({
      competitionId,
      ...completeFields({
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          submissions_open: "2027-02-28T23:59",
          registration_closes: "2027-02-15T23:59",
          submissions_close: "2027-02-28T23:59",
          school_round_closes: "2027-03-10T18:00",
        },
      }),
    });

    expect(await h.as(manager).publishCompetition({ competitionId })).toEqual({
      ok: false,
      error: "not_ready",
      problems: [
        {
          field: "keyDates",
          code: "must_follow",
          kind: "submissions_close",
          other: "submissions_open",
        },
      ],
    });
  });

  it("handles the scheduled submissions_open job cleanly as a status no-op", async () => {
    const h = await createHarness();
    const { manager, competitionId } = await createPublishableDraft(
      h,
      completeFields({
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          submissions_open: "2027-01-20T09:00",
          registration_closes: "2027-02-15T23:59",
          submissions_close: "2027-02-28T23:59",
          school_round_closes: "2027-03-10T18:00",
        },
      })
    );
    await h.as(manager).publishCompetition({ competitionId });

    // Move past registration_opens and submissions_open and drain scheduled jobs.
    h.clock.set(new Date("2027-01-20T03:35:00.000Z"));
    await h.drain();

    const current = await h
      .as(manager)
      .getCompetitionForEdit({ competitionId });
    expect(current).toMatchObject({
      ok: true,
      competition: { status: "registration_open" },
    });
  });
});
