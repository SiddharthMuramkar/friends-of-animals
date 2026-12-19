import { afterEach, describe, expect, it, vi } from "vitest";

import { fromPublic } from "@/components/competitions/model";
import type { PublicCompetition } from "@/server/modules/competitions";
import { renderHtml, visibleText } from "@/test/render";

import { CompetitionCard } from "./competition-card";

vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

afterEach(() => {
  vi.unstubAllEnvs();
});

const BASE_PUBLIC: PublicCompetition = {
  id: "0190f5a2-0000-7000-8000-000000000001",
  code: "NEIGH27",
  slug: "neighbours-on-my-street",
  name: "Neighbours on My Street",
  theme: "Show one kind thing you do for an animal on your street.",
  welfareMessage: "Watch from a distance and keep animals safe.",
  eligibility: null,
  status: "registration_open",
  participation: "both",
  disciplines: ["drawing", "painting"],
  ageGroups: [
    { label: "Group A", minAge: 5, maxAge: 8 },
    { label: "Group B", minAge: 9, maxAge: 12 },
  ],
  categories: [
    { discipline: "drawing", ageGroup: "Group A" },
    { discipline: "painting", ageGroup: "Group B" },
  ],
  ageCutoffDate: "2027-01-01",
  rules: "One entry per category.",
  permittedMaterials: "Pencils, crayons or watercolour.",
  duration: "Two weeks",
  digitalScope: "all_participants",
  shortlistPerCategory: 5,
  schoolPositions: 3,
  physicalArtwork: { kind: "not_required" },
  publicDisplay: true,
  auctionPermitted: false,
  keyDates: [
    { kind: "registration_opens", at: new Date("2026-12-01T03:30:00Z") },
    { kind: "registration_closes", at: new Date("2027-01-15T18:29:00Z") },
  ],
  publishedAt: new Date("2026-11-21T04:30:00Z"),
};

describe("<CompetitionCard> fees", () => {
  it("shows Free once when both routes are free, including in production", async () => {
    vi.stubEnv("APP_ENV", "production");
    const card = fromPublic({
      ...BASE_PUBLIC,
      fees: [
        { route: "institution", kind: "free" },
        { route: "individual", kind: "free" },
      ],
    });
    const html = await renderHtml(<CompetitionCard competition={card} />);
    const feeMatches = visibleText(html).match(/Free/g) ?? [];
    expect(feeMatches).toHaveLength(1);
    expect(html).not.toMatch(/<dd\b[^>]*>\s*<\/dd>/);
  });

  it("shows one formatted rupee amount when both routes charge the same fee", async () => {
    vi.stubEnv("APP_ENV", "production");
    const card = fromPublic({
      ...BASE_PUBLIC,
      fees: [
        { route: "institution", kind: "amount", paise: 15000n },
        { route: "individual", kind: "amount", paise: 15000n },
      ],
    });
    const html = await renderHtml(<CompetitionCard competition={card} />);
    const text = visibleText(html);
    expect(text.match(/₹150/g)).toHaveLength(1);
  });

  it("labels each route when fees differ between school and individual routes", async () => {
    vi.stubEnv("APP_ENV", "production");
    const card = fromPublic({
      ...BASE_PUBLIC,
      fees: [
        { route: "institution", kind: "free" },
        { route: "individual", kind: "amount", paise: 15050n },
      ],
    });
    const html = await renderHtml(<CompetitionCard competition={card} />);
    const text = visibleText(html);
    expect(text).toContain("School: Free");
    expect(text).toContain("On your own: ₹150.50");
  });

  it("never leaves the fee value blank in production when fees are unset", async () => {
    vi.stubEnv("APP_ENV", "production");
    const card = fromPublic(BASE_PUBLIC);
    const html = await renderHtml(<CompetitionCard competition={card} />);
    expect(visibleText(html)).toContain("To be announced");
    expect(html).not.toMatch(/<dd\b[^>]*>\s*<\/dd>/);
  });
});

describe("<CompetitionCard> footer status", () => {
  it("shows cancelled status instead of upcoming dates or judging for cancelled competitions", async () => {
    const card = fromPublic({
      ...BASE_PUBLIC,
      status: "cancelled",
      keyDates: [
        { kind: "registration_opens", at: new Date("2028-01-01T03:30:00Z") },
        { kind: "registration_closes", at: new Date("2028-02-01T18:29:00Z") },
      ],
    });
    const html = await renderHtml(<CompetitionCard competition={card} />);
    const text = visibleText(html);
    expect(text).toContain("This competition was cancelled");
    expect(text).not.toContain("Registration opens");
    expect(text).not.toContain("Judging is under way");
    expect(html).not.toContain("bg-section-pink");
  });

  it("shows Results published for finished competitions instead of Judging is under way", async () => {
    const pastDates = [
      {
        kind: "registration_opens" as const,
        at: new Date("2025-01-01T00:00:00Z"),
      },
      {
        kind: "registration_closes" as const,
        at: new Date("2025-02-01T00:00:00Z"),
      },
    ];
    for (const status of ["RESULTS_PUBLISHED", "ARCHIVED"] as const) {
      const card = {
        ...fromPublic({ ...BASE_PUBLIC, keyDates: pastDates }),
        status,
      };
      const html = await renderHtml(<CompetitionCard competition={card} />);
      const text = visibleText(html);
      expect(text).toContain("Results published");
      expect(text).not.toContain("Judging is under way");
    }
  });

  it("renders Submissions open when submissions_open is the next upcoming key date", async () => {
    const card = fromPublic({
      ...BASE_PUBLIC,
      keyDates: [
        { kind: "registration_opens", at: new Date("2026-12-01T03:30:00Z") },
        { kind: "submissions_open", at: new Date("2027-01-05T03:30:00Z") },
        { kind: "registration_closes", at: new Date("2027-01-15T18:29:00Z") },
      ],
    });
    const html = await renderHtml(<CompetitionCard competition={card} />);
    expect(visibleText(html)).toContain("Submissions open 5 January 2027");
  });

  it("keeps Judging is under way for active judging competitions whose dates passed", async () => {
    const card = fromPublic({
      ...BASE_PUBLIC,
      status: "foa_judging",
      keyDates: [
        { kind: "registration_opens", at: new Date("2025-01-01T00:00:00Z") },
        { kind: "registration_closes", at: new Date("2025-02-01T00:00:00Z") },
      ],
    });
    const html = await renderHtml(<CompetitionCard competition={card} />);
    expect(visibleText(html)).toContain("Judging is under way");
  });
});

describe("<CompetitionCard> mobile compacting", () => {
  it("uses compact mobile cover aspect ratio and spacing while preserving sm+ layout", async () => {
    const card = fromPublic(BASE_PUBLIC);
    const html = await renderHtml(<CompetitionCard competition={card} />);
    const text = visibleText(html);

    expect(html).toContain("aspect-16/9");
    expect(html).toContain("sm:aspect-4/3");
    expect(html).not.toMatch(/class="[^"]*(?<!sm:)aspect-4\/3/);
    expect(html).toContain("gap-2.5 p-4 sm:gap-4 sm:p-6");
    expect(text).toContain(BASE_PUBLIC.name);
    expect(text).toContain(BASE_PUBLIC.theme);
    expect(text).toContain("Drawing and Painting");
    expect(text).toContain("5 to 12");
    expect(text).toContain("Registration closes 15 January 2027");
  });
});
