import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  activeAnnouncement,
  homeCompetitions,
  openAnnouncement,
} from "@/app/_components/home-layout";
import { PUBLIC_READER } from "@/app/(public)/competitions/_lib/public-reader";
import { fromPublic } from "@/components/competitions/model";
import {
  completeFields,
  seedPublishableTerms,
  signInManager,
} from "@/server/modules/competitions/testing";
import { createHarness } from "@/test/harness";

const NOW = new Date("2026-12-01T06:30:00.000Z");

describe("home page competitions in production mode", () => {
  it("never reads sample competition data on the home page", () => {
    const files = [
      path.resolve(import.meta.dirname, "page.tsx"),
      path.resolve(import.meta.dirname, "../_components/home-layout.ts"),
    ];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/from\s+["']@\/content\/sample/);
      expect(source, file).not.toMatch(
        /getSampleCompetitions|SAMPLE_COMPETITIONS/
      );
    }
  });

  it("returns an empty list and hides the banner when no contests are published", async () => {
    const h = await createHarness({ now: NOW, appEnv: "production" });
    const list = (await h.as(PUBLIC_READER).listPublishedCompetitions()).map(
      fromPublic
    );

    expect(homeCompetitions(list)).toEqual([]);
    expect(
      activeAnnouncement(openAnnouncement(list, NOW.getTime()), NOW.getTime())
    ).toBeNull();
  });

  it("shows published contests (open first) and hides drafts in production", async () => {
    const h = await createHarness({ now: NOW, appEnv: "production" });
    const manager = await signInManager(h);
    const staff = h.as(manager);

    // 1. Draft: must never appear.
    const draft = await staff.createCompetition(
      completeFields({ code: "DRFT26", name: "Hidden Draft" })
    );
    expect(draft.ok).toBe(true);

    // 2. Upcoming (published, registration opens later).
    const upcoming = await staff.createCompetition(
      completeFields({
        code: "UPCM26",
        name: "Upcoming Contest",
        keyDates: {
          registration_opens: "2026-12-10T09:00",
          registration_closes: "2026-12-20T23:59",
          submissions_close: "2026-12-25T23:59",
          school_round_closes: "2026-12-30T23:59",
        },
      })
    );
    if (!upcoming.ok) throw new Error(upcoming.error);
    await seedPublishableTerms(h, upcoming.competition.id);
    expect(
      (
        await staff.publishCompetition({
          competitionId: upcoming.competition.id,
        })
      ).ok
    ).toBe(true);

    // 3. Open contest closing later.
    const openLater = await staff.createCompetition(
      completeFields({
        code: "OPNL26",
        name: "Open Later Contest",
        keyDates: {
          registration_opens: "2026-11-20T09:00",
          registration_closes: "2026-12-28T23:59",
          submissions_close: "2027-01-05T23:59",
          school_round_closes: "2027-01-12T23:59",
        },
      })
    );
    if (!openLater.ok) throw new Error(openLater.error);
    await seedPublishableTerms(h, openLater.competition.id);
    expect(
      (
        await staff.publishCompetition({
          competitionId: openLater.competition.id,
        })
      ).ok
    ).toBe(true);

    // 4. Open contest closing soonest.
    const openSoon = await staff.createCompetition(
      completeFields({
        code: "OPNS26",
        name: "Open Soonest Contest",
        keyDates: {
          registration_opens: "2026-11-25T09:00",
          registration_closes: "2026-12-15T23:59",
          submissions_close: "2026-12-22T23:59",
          school_round_closes: "2026-12-29T23:59",
        },
      })
    );
    if (!openSoon.ok) throw new Error(openSoon.error);
    await seedPublishableTerms(h, openSoon.competition.id);
    expect(
      (
        await staff.publishCompetition({
          competitionId: openSoon.competition.id,
        })
      ).ok
    ).toBe(true);

    // 5. Fourth published contest to check the home limit (3).
    const fourth = await staff.createCompetition(
      completeFields({
        code: "FRTH26",
        name: "Fourth Contest",
        keyDates: {
          registration_opens: "2026-12-12T09:00",
          registration_closes: "2026-12-22T23:59",
          submissions_close: "2026-12-28T23:59",
          school_round_closes: "2027-01-04T23:59",
        },
      })
    );
    if (!fourth.ok) throw new Error(fourth.error);
    await seedPublishableTerms(h, fourth.competition.id);
    expect(
      (await staff.publishCompetition({ competitionId: fourth.competition.id }))
        .ok
    ).toBe(true);

    // Drain status jobs so the two already-open contests move to registration_open.
    await h.drain();

    const views = (await h.as(PUBLIC_READER).listPublishedCompetitions()).map(
      fromPublic
    );

    const featured = homeCompetitions(views);
    expect(featured).toHaveLength(3);
    expect(featured.map((c) => c.name)).toEqual([
      "Open Soonest Contest",
      "Open Later Contest",
      "Upcoming Contest",
    ]);
    expect(featured.every((c) => c.sample === false)).toBe(true);
    expect(views.map((c) => c.name)).not.toContain("Hidden Draft");

    const banner = activeAnnouncement(
      openAnnouncement(views, NOW.getTime()),
      NOW.getTime()
    );
    expect(banner?.name).toBe("Open Soonest Contest");
    expect(banner?.slug).toBe(openSoon.competition.slug);
  });
});
