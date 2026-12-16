import { describe, expect, it } from "vitest";

import {
  type CompetitionCardModel,
  fromSample,
} from "@/components/competitions/model";
import { SAMPLE_COMPETITIONS } from "@/content/sample";
import { homeKind } from "@/server/modules/cms/kinds/home";

import {
  activeAnnouncement,
  homeCompetitions,
  type HomeLayout,
  openAnnouncement,
  visibleSections,
} from "./home-layout";

const HOME_LAYOUT = homeKind.seedBody();
const CARDS: CompetitionCardModel[] = SAMPLE_COMPETITIONS.map(fromSample);

const base: HomeLayout = {
  ...HOME_LAYOUT,
  sections: [
    { key: "competitions", visible: true },
    { key: "gallery", visible: false },
    { key: "stories", visible: true },
  ],
};

describe("visibleSections", () => {
  it("keeps the configured order and drops hidden sections", () => {
    expect(visibleSections(base)).toEqual(["competitions", "stories"]);
  });

  it("puts the shipped sections in home page order", () => {
    const keys = visibleSections(HOME_LAYOUT);
    const at = (k: string) => keys.indexOf(k as never);
    expect(at("competitions")).toBeLessThan(at("gallery"));
    expect(at("gallery")).toBeLessThan(at("impact"));
    expect(at("impact")).toBeLessThan(at("stories"));
    expect(at("stories")).toBeLessThan(at("donate"));
    expect(keys).toContain("events");
  });
});

describe("homeCompetitions", () => {
  const card = (
    slug: string,
    status: CompetitionCardModel["status"],
    closes: string
  ) => ({
    name: slug.toUpperCase(),
    slug,
    status,
    keyDates: [{ kind: "registrationCloses" as const, at: closes }],
  });

  it("puts open registrations first, soonest closing first, and includes judging statuses", () => {
    const list = [
      card("upcoming", "PUBLISHED", "2027-01-20T23:59:00+05:30"),
      card("open-later", "REGISTRATION_OPEN", "2027-02-01T23:59:00+05:30"),
      card("draft", "DRAFT", "2027-01-01T23:59:00+05:30"),
      card("open-soon", "REGISTRATION_OPEN", "2027-01-10T23:59:00+05:30"),
      card("school", "SCHOOL_JUDGING", "2026-12-10T23:59:00+05:30"),
      card("foa", "FOA_JUDGING", "2026-12-15T23:59:00+05:30"),
      card("results", "RESULTS_PUBLISHED", "2026-11-01T23:59:00+05:30"),
      card("cancelled", "CANCELLED", "2026-11-05T23:59:00+05:30"),
    ];

    expect(homeCompetitions(list).map((c) => c.slug)).toEqual([
      "open-soon",
      "open-later",
      "school",
    ]);
    expect(homeCompetitions(list, 10).map((c) => c.slug)).toEqual([
      "open-soon",
      "open-later",
      "school",
      "foa",
      "upcoming",
    ]);
  });
});

describe("openAnnouncement", () => {
  it("announces the open competition that closes soonest", () => {
    const a = openAnnouncement(CARDS);
    expect(a?.slug).toBe("neighbours-on-my-street");
    expect(a?.expiresAt).toBe("2027-01-15T23:59:00+05:30");
  });

  it("skips an already-expired open competition when now is given", () => {
    const expired = {
      name: "Expired",
      slug: "expired",
      status: "REGISTRATION_OPEN" as const,
      keyDates: [
        {
          kind: "registrationCloses" as const,
          at: "2026-11-01T23:59:00+05:30",
        },
      ],
    };
    const next = {
      name: "Next Open",
      slug: "next-open",
      status: "REGISTRATION_OPEN" as const,
      keyDates: [
        {
          kind: "registrationCloses" as const,
          at: "2027-01-15T23:59:00+05:30",
        },
      ],
    };
    const now = Date.parse("2026-12-01T00:00:00Z");
    expect(openAnnouncement([expired, next], now)?.slug).toBe("next-open");
  });

  it("is null when nothing is open", () => {
    expect(openAnnouncement([])).toBeNull();
    expect(
      openAnnouncement(CARDS.filter((c) => c.status !== "REGISTRATION_OPEN"))
    ).toBeNull();
  });
});

describe("activeAnnouncement", () => {
  const a = { name: "X", slug: "x", expiresAt: "2027-01-15T23:59:00+05:30" };

  it("shows before expiry", () => {
    expect(activeAnnouncement(a, Date.parse("2026-11-18T00:00:00Z"))).toBe(a);
  });

  it("hides at and after expiry", () => {
    expect(activeAnnouncement(a, Date.parse(a.expiresAt))).toBeNull();
    expect(
      activeAnnouncement(a, Date.parse("2027-02-01T00:00:00Z"))
    ).toBeNull();
    expect(activeAnnouncement(null, 0)).toBeNull();
  });
});
