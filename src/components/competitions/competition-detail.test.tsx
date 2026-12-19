import { describe, expect, it, vi } from "vitest";

import type { PublicCompetition } from "@/server/modules/competitions";
import { renderHtml, visibleText } from "@/test/render";

import { CompetitionDetail } from "./competition-detail";
import { fromPublic, type CompetitionView } from "./model";

vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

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
    { kind: "submissions_close", at: new Date("2027-02-05T11:30:00Z") },
  ],
  publishedAt: new Date("2026-11-21T04:30:00Z"),
};

function competitionView(
  overrides: Partial<CompetitionView> = {}
): CompetitionView {
  return {
    ...fromPublic(BASE_PUBLIC),
    ...overrides,
  };
}

describe("<CompetitionDetail> judging criteria", () => {
  it("renders published rubric criteria, descriptions, weights and score ranges grouped by discipline", async () => {
    const view = fromPublic({
      ...BASE_PUBLIC,
      rubrics: [
        {
          discipline: "drawing",
          criteria: [
            {
              label: "Kindness in action",
              description: "Shows genuine care for a street animal.",
              weight: 55,
              minScore: 0,
              maxScore: 10,
            },
            {
              label: "Original idea",
              description: "Drawn from your own observation.",
              weight: 45,
              minScore: 1,
              maxScore: 5,
            },
          ],
        },
        {
          discipline: "painting",
          criteria: [
            {
              label: "Use of colour",
              description: "Expressive brushwork and tone.",
              weight: 100,
              minScore: 0,
              maxScore: 20,
            },
          ],
        },
      ],
    });

    const html = await renderHtml(<CompetitionDetail competition={view} />);
    const text = visibleText(html);

    expect(html).toContain('id="judging-criteria-title"');
    expect(text).toContain("Judging criteria for this competition");
    expect(text).toContain("Kindness in action");
    expect(text).toContain("Shows genuine care for a street animal.");
    expect(text).toContain("55%");
    expect(text).toContain("0 to 10");
    expect(text).toContain("Original idea");
    expect(text).toContain("Drawn from your own observation.");
    expect(text).toContain("45%");
    expect(text).toContain("1 to 5");
    expect(text).toContain("Use of colour");
    expect(text).toContain("Expressive brushwork and tone.");
    expect(text).toContain("100%");
    expect(text).toContain("0 to 20");
    // Grouped by discipline with accessible headings and table captions.
    expect(html).toMatch(
      /<article[^>]*aria-labelledby="judging-criteria-DRAWING"[^>]*>[\s\S]*?<h4[^>]*id="judging-criteria-DRAWING"[^>]*>Drawing<\/h4>/
    );
    expect(html).toMatch(
      /<article[^>]*aria-labelledby="judging-criteria-PAINTING"[^>]*>[\s\S]*?<h4[^>]*id="judging-criteria-PAINTING"[^>]*>Painting<\/h4>/
    );
    expect(html).toContain("Judging criteria for Drawing");
    expect(html).toContain("Judging criteria for Painting");
    // Static JudgingPath keeps the path and blind-judging promise, but hides
    // the generic default rubric once competition-specific rubrics are published.
    expect(text).toContain("How judging works");
    expect(text).not.toContain("Theme and message");
    expect(html).not.toContain(
      'aria-label="Share of the score for each part of the judging guide"'
    );
  });

  it("renders a single discipline rubric cleanly without extra grouping heading when only one discipline is offered", async () => {
    const view = fromPublic({
      ...BASE_PUBLIC,
      disciplines: ["drawing"],
      categories: [{ discipline: "drawing", ageGroup: "Group A" }],
      rubrics: [
        {
          discipline: "drawing",
          criteria: [
            {
              label: "Theme connection",
              description: "Clearly illustrates kindness.",
              weight: 100,
              minScore: 0,
              maxScore: 10,
            },
          ],
        },
      ],
    });

    const html = await renderHtml(<CompetitionDetail competition={view} />);
    const text = visibleText(html);

    expect(html).toContain('id="judging-criteria-title"');
    expect(text).toContain("Theme connection");
    expect(text).toContain("Clearly illustrates kindness.");
    expect(text).toContain("100%");
    expect(html).not.toContain('id="judging-criteria-DRAWING"');
    expect(text).not.toContain("Theme and message");
    expect(html).not.toContain(
      'aria-label="Share of the score for each part of the judging guide"'
    );
  });

  it("deduplicates identical rubrics across disciplines while keeping distinct rubrics separate", async () => {
    const sharedCriteria = [
      {
        label: "Kindness in action",
        description: "Shows genuine care for a street animal.",
        weight: 60,
        minScore: 0,
        maxScore: 10,
      },
      {
        label: "Original idea",
        description: "Created from your own observation.",
        weight: 40,
        minScore: 0,
        maxScore: 10,
      },
    ];
    const essayCriteria = [
      {
        label: "Kindness in action",
        description: "Shows genuine care for a street animal.",
        weight: 50,
        minScore: 0,
        maxScore: 10,
      },
      {
        label: "Clarity of writing",
        description: "Clear, honest voice in your own words.",
        weight: 50,
        minScore: 0,
        maxScore: 10,
      },
    ];
    const view = fromPublic({
      ...BASE_PUBLIC,
      disciplines: ["drawing", "painting", "essay", "photography"],
      categories: [
        { discipline: "drawing", ageGroup: "Group A" },
        { discipline: "painting", ageGroup: "Group A" },
        { discipline: "essay", ageGroup: "Group B" },
        { discipline: "photography", ageGroup: "Group B" },
      ],
      rubrics: [
        { discipline: "drawing", criteria: sharedCriteria },
        { discipline: "painting", criteria: sharedCriteria },
        { discipline: "essay", criteria: essayCriteria },
        { discipline: "photography", criteria: sharedCriteria },
      ],
    });

    const html = await renderHtml(<CompetitionDetail competition={view} />);
    const start = html.indexOf('aria-labelledby="judging-criteria-title"');
    const end = html.indexOf("<figure", start);
    const rubricBlock = html.slice(start, end);

    // Three identical rubrics collapse into one table; the distinct rubric stays separate.
    expect(rubricBlock.match(/<table\b/g)).toHaveLength(2);
    expect(rubricBlock).toMatch(
      /<article[^>]*aria-labelledby="judging-criteria-DRAWING-PAINTING-PHOTOGRAPHY"[^>]*>[\s\S]*?<h4[^>]*id="judging-criteria-DRAWING-PAINTING-PHOTOGRAPHY"[^>]*>Same criteria for Drawing, Painting and Photography<\/h4>/
    );
    expect(rubricBlock).toContain(
      "Judging criteria for Drawing, Painting and Photography"
    );
    expect(rubricBlock).toMatch(
      /<article[^>]*aria-labelledby="judging-criteria-ESSAY"[^>]*>[\s\S]*?<h4[^>]*id="judging-criteria-ESSAY"[^>]*>Essay<\/h4>/
    );
    expect(rubricBlock).toContain("Judging criteria for Essay");
    // Shared group appears before the distinct Essay rubric (first-seen order).
    expect(
      rubricBlock.indexOf("judging-criteria-DRAWING-PAINTING-PHOTOGRAPHY")
    ).toBeLessThan(rubricBlock.indexOf("judging-criteria-ESSAY"));
  });

  it("renders no judging criteria section when rubrics are empty, keeping static JudgingPath", async () => {
    const html = await renderHtml(
      <CompetitionDetail competition={competitionView()} />
    );
    const text = visibleText(html);

    expect(text).toContain("How judging works");
    expect(text).toContain("What judges look for");
    expect(html).not.toContain('id="judging-criteria-title"');
    expect(text).not.toContain("Judging criteria for this competition");
  });
});

describe("<CompetitionDetail> categories table", () => {
  it("renders a single semantic table with every age group labelled inline for narrow screens", async () => {
    const view = fromPublic({
      ...BASE_PUBLIC,
      ageGroups: [
        { label: "Group A", minAge: 5, maxAge: 8 },
        { label: "Group B", minAge: 9, maxAge: 12 },
        { label: "Group C", minAge: 13, maxAge: 17 },
        { label: "Group D", minAge: 18, maxAge: 99 },
      ],
      categories: [
        { discipline: "drawing", ageGroup: "Group A" },
        { discipline: "drawing", ageGroup: "Group C" },
        { discipline: "painting", ageGroup: "Group B" },
        { discipline: "painting", ageGroup: "Group D" },
      ],
    });

    const html = await renderHtml(<CompetitionDetail competition={view} />);
    const start = html.indexOf('aria-labelledby="categories-caption"');
    const end = html.indexOf("</section>", start) + "</section>".length;
    const tableBlock = html.slice(start, end);

    expect(tableBlock.match(/<table\b/g)).toHaveLength(1);
    expect(tableBlock).toContain("Categories by discipline and age group");
    expect(tableBlock).toMatch(/<thead[^>]*class="[^"]*max-sm:sr-only[^"]*"/);
    expect(tableBlock).toMatch(/<tbody[^>]*class="[^"]*max-sm:block[^"]*"/);
    expect(tableBlock).toMatch(
      /<th[^>]*scope="row"[^>]*class="[^"]*max-sm:static[^"]*max-sm:block[^"]*"/
    );
    expect(tableBlock).toMatch(
      /<td[^>]*class="[^"]*max-sm:flex[^"]*max-sm:justify-between[^"]*"/
    );
    // Every age group appears inline in each discipline row (2 disciplines = 2 occurrences each).
    for (const label of [
      "Group A (5 to 8)",
      "Group B (9 to 12)",
      "Group C (13 to 17)",
      "Group D (18 to 99)",
    ]) {
      const matches = tableBlock.match(
        new RegExp(
          `<span[^>]*class="[^"]*sm:hidden[^"]*"[^>]*>${label.replace(/[()]/g, "\\$&")}</span>`,
          "g"
        )
      );
      expect(matches, label).toHaveLength(2);
    }
  });
});

describe("<CompetitionDetail> eligibility", () => {
  it("renders the eligibility text when set and omits the block when empty", async () => {
    const withEligibility = fromPublic({
      ...BASE_PUBLIC,
      eligibility:
        "Open to students enrolled in recognised schools in India.\nResidents abroad may enter individually.",
    });
    const htmlWith = await renderHtml(
      <CompetitionDetail competition={withEligibility} />
    );
    const textWith = visibleText(htmlWith);
    expect(htmlWith).toContain('id="eligibility-title"');
    expect(textWith).toContain("Eligibility");
    expect(textWith).toContain(
      "Open to students enrolled in recognised schools in India."
    );
    expect(textWith).toContain("Residents abroad may enter individually.");

    const withoutEligibility = fromPublic({
      ...BASE_PUBLIC,
      eligibility: null,
    });
    const htmlWithout = await renderHtml(
      <CompetitionDetail competition={withoutEligibility} />
    );
    expect(htmlWithout).not.toContain('id="eligibility-title"');
  });
});

describe("<CompetitionDetail> cancelled state", () => {
  it("omits Next date and mutes future timeline steps on cancelled competitions", async () => {
    const cancelled = fromPublic({
      ...BASE_PUBLIC,
      status: "cancelled",
      keyDates: [
        { kind: "registration_opens", at: new Date("2028-01-01T03:30:00Z") },
        { kind: "registration_closes", at: new Date("2028-02-01T18:29:00Z") },
      ],
    });
    const html = await renderHtml(
      <CompetitionDetail competition={cancelled} />
    );
    const text = visibleText(html);
    expect(text).not.toContain("Next date");
    expect(html).not.toContain("bg-pink-700");
    expect(html).not.toContain("data-competition-sticky-cta");
  });
});

describe("<CompetitionDetail> mobile sticky action bar", () => {
  it("renders a hidden-by-default mobile-only sticky action bar on non-cancelled open competitions", async () => {
    const html = await renderHtml(
      <CompetitionDetail competition={competitionView()} />
    );

    expect(html).toContain("data-competition-hero-cta");
    const barStart = html.indexOf("data-competition-sticky-cta");
    expect(barStart).toBeGreaterThan(-1);
    const barHtml = html.slice(barStart);

    expect(barHtml).toContain('aria-hidden="true"');
    expect(barHtml).toContain("inert");
    expect(barHtml).toContain("sm:hidden");
    expect(barHtml).toContain("motion-safe:transition-[translate,opacity]");
    expect(barHtml).toMatch(
      /<a[^>]*tabindex="-1"[^>]*href="#take-part"[^>]*>Register for this competition/
    );
  });

  it("links the sticky action bar to the results page once results are published", async () => {
    const view = fromPublic({
      ...BASE_PUBLIC,
      status: "results_published",
    });
    const html = await renderHtml(<CompetitionDetail competition={view} />);
    const barStart = html.indexOf("data-competition-sticky-cta");
    expect(barStart).toBeGreaterThan(-1);
    const barHtml = html.slice(barStart);

    expect(barHtml).toContain(
      'href="/competitions/neighbours-on-my-street/results"'
    );
    expect(barHtml).toContain("See the results");
  });
});

describe("<CompetitionDetail> mobile compacting", () => {
  it("tightens mobile spacing, hero cover, file-rules strip and consent links while preserving sm+ layout and all content", async () => {
    const html = await renderHtml(
      <CompetitionDetail competition={competitionView()} />
    );
    const text = visibleText(html);

    expect(html).toContain("max-sm:py-7");
    expect(html).toContain("aspect-16/10 sm:aspect-4/3");
    expect(html).toContain("max-sm:overflow-x-auto");
    expect(html).toContain("max-sm:snap-x");
    expect(html).toContain("sm:grid-cols-2");
    expect(html).toContain("lg:grid-cols-3");
    expect(html).toContain(
      "mt-2.5 flex flex-wrap gap-x-5 gap-y-0.5 sm:mt-4 sm:grid sm:gap-1"
    );

    for (const expected of [
      BASE_PUBLIC.name,
      BASE_PUBLIC.theme,
      "The kindness behind it",
      "Who can enter, and with what",
      "Dates to remember",
      "How to send your entry",
      "The rules",
      "How entries reach the judges",
      "If we ask for your original",
      "Showing your work",
      "Consent and policies",
    ]) {
      expect(text).toContain(expected);
    }
  });
});

describe("<CompetitionDetail> submissions_open timeline", () => {
  it("renders Submissions open in the timeline when configured and omits it when unset", async () => {
    const withoutHtml = await renderHtml(
      <CompetitionDetail competition={competitionView()} />
    );
    expect(visibleText(withoutHtml)).not.toContain("Submissions open");

    const withSubmissionsOpen = fromPublic({
      ...BASE_PUBLIC,
      keyDates: [
        { kind: "registration_opens", at: new Date("2026-12-01T03:30:00Z") },
        { kind: "registration_closes", at: new Date("2027-01-15T18:29:00Z") },
        { kind: "submissions_open", at: new Date("2027-01-20T04:30:00Z") },
        { kind: "submissions_close", at: new Date("2027-02-05T11:30:00Z") },
      ],
    });
    const withHtml = await renderHtml(
      <CompetitionDetail competition={withSubmissionsOpen} />
    );
    const text = visibleText(withHtml);
    expect(text).toContain("Submissions open");
    expect(text.indexOf("Registration closes")).toBeLessThan(
      text.indexOf("Submissions open")
    );
    expect(text.indexOf("Submissions open")).toBeLessThan(
      text.indexOf("Last day to send entries")
    );
  });
});
