import { describe, expect, it } from "vitest";

import { ANNOUNCEMENT_LIMITS } from "./domain/content";
import {
  prefillAnnouncementFromCompetition,
  type AnnouncementPrefillSource,
} from "./prefill";

const BASE: AnnouncementPrefillSource = {
  theme: "Street dogs of our city",
  permittedMaterials: "Pencils and crayons",
  duration: "2 hours",
  rules: "One original artwork per participant.",
  participation: "individuals",
  digitalScope: "all_participants",
  shortlistPerCategory: 5,
  schoolPositions: 3,
  physicalArtwork: "all_shortlisted",
  physicalArtworkTopN: null,
  keyDates: {
    registration_opens: new Date("2027-01-15T04:30:00.000Z"),
    submissions_close: new Date("2027-02-15T18:29:00.000Z"),
  },
  helpContact: {
    email: "help@foa.example.test",
    phone: null,
  },
};

describe("prefillAnnouncementFromCompetition", () => {
  it("formats physical artwork requirements for each policy", () => {
    expect(
      prefillAnnouncementFromCompetition({
        ...BASE,
        physicalArtwork: "not_required",
      }).physicalArtworkRequirements
    ).toContain("does not ask for originals");

    expect(
      prefillAnnouncementFromCompetition({
        ...BASE,
        physicalArtwork: "all_shortlisted",
      }).physicalArtworkRequirements
    ).toContain("shortlisted");

    expect(
      prefillAnnouncementFromCompetition({
        ...BASE,
        physicalArtwork: "top_n",
        physicalArtworkTopN: 5,
      }).physicalArtworkRequirements
    ).toContain("top 5");
  });

  it("omits school shortlist details for individual-only competitions and includes them when schools take part", () => {
    const individual = prefillAnnouncementFromCompetition({
      ...BASE,
      participation: "individuals",
      digitalScope: "all_participants",
    });
    expect(individual.submissionSteps).toContain("Everyone sends their entry");
    expect(individual.submissionSteps).not.toContain("Each school sends");

    const schools = prefillAnnouncementFromCompetition({
      ...BASE,
      participation: "institutions",
      digitalScope: "shortlist_only",
      shortlistPerCategory: 3,
      schoolPositions: 2,
    });
    expect(schools.submissionSteps).toContain("Only its shortlist");
    expect(schools.submissionSteps).toContain("up to 3 entries");
  });

  it("includes Submissions open in deadlines when configured", () => {
    const withSubmissionsOpen = prefillAnnouncementFromCompetition({
      ...BASE,
      keyDates: {
        ...BASE.keyDates,
        submissions_open: new Date("2027-01-25T04:30:00.000Z"),
      },
    });
    expect(withSubmissionsOpen.deadlines).toContain("Submissions open:");
  });

  it("handles blank optional fields and clamps values to announcement limits", () => {
    const empty = prefillAnnouncementFromCompetition({
      ...BASE,
      theme: "   ",
      permittedMaterials: null,
      duration: null,
      rules: null,
      keyDates: {},
      helpContact: { email: null, phone: null },
    });
    expect(empty.eventAt).toBeNull();
    expect(empty.confirmedTheme).toBeNull();
    expect(empty.permittedMaterials).toBeNull();
    expect(empty.duration).toBeNull();
    expect(empty.deadlines).toBeNull();
    expect(empty.helpContacts).toBeNull();

    const long = prefillAnnouncementFromCompetition({
      ...BASE,
      theme: "a".repeat(ANNOUNCEMENT_LIMITS.confirmedTheme + 50),
    });
    expect(long.confirmedTheme).toHaveLength(
      ANNOUNCEMENT_LIMITS.confirmedTheme
    );
  });
});
