import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { auditLog } from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

import type { CompetitionInput } from "./fields";
import {
  completeFields,
  seedPublishableTerms,
  signInManager,
  signInWith,
} from "./testing";
import { publishDocument } from "./terms/testing";

const OTHER_COMPETITION = "01938a00-0000-7000-8000-000000002001";

async function setUp(
  input: CompetitionInput = completeFields(),
  options: { terms?: boolean } = {}
) {
  const h = await createHarness();
  const manager = await signInManager(h);
  const created = await h.as(manager).createCompetition(input);
  if (!created.ok) throw new Error(created.error);
  if (options.terms !== false) {
    await seedPublishableTerms(h, created.competition.id);
  }
  return { h, manager, competitionId: created.competition.id };
}

async function entries(h: Harness, action: string) {
  return h.db.select().from(auditLog).where(eq(auditLog.action, action));
}

const DEFAULT_BANDS = [
  { band: "first", prize: null },
  { band: "second", prize: null },
  { band: "third", prize: null },
];

/**
 * The minimum terms seeded by `seedPublishableTerms` so a draft can
 * publish: free on every offered route, default award schemes, and the
 * three required consent documents pinned at version 1.
 */
const PUBLISHABLE_TERMS = {
  fees: [
    { route: "individual", kind: "free" },
    { route: "institution", kind: "free" },
  ],
  awards: [
    { roundKey: "school", scheme: "ranked_123", bands: DEFAULT_BANDS },
    { roundKey: "foa_final", scheme: "ranked_123", bands: DEFAULT_BANDS },
  ],
  documents: [
    {
      purpose: "competition_terms",
      title: "Draft competition_terms",
      version: 1,
      href: "/documents/competition-terms/1",
    },
    {
      purpose: "privacy_notice",
      title: "Draft privacy_notice",
      version: 1,
      href: "/documents/privacy-notice/1",
    },
    {
      purpose: "participation",
      title: "Draft participation",
      version: 1,
      href: "/documents/participation/1",
    },
  ],
};

/** What a visitor sees for the complete fields once published at `at`. */
function publicView(id: string, publishedAt: Date) {
  return {
    id,
    code: "NEIGH27",
    slug: "neighbours-on-my-street",
    name: "Neighbours on My Street",
    theme:
      "An animal that shares your street, and one kind thing you do for it.",
    welfareMessage: "Every street animal deserves water, shade and kindness.",
    eligibility: null,
    status: "published",
    participation: "both",
    disciplines: ["drawing", "painting"],
    ageGroups: [
      { label: "Group A", minAge: 5, maxAge: 8 },
      { label: "Group B", minAge: 9, maxAge: 12 },
    ],
    categories: [
      { discipline: "drawing", ageGroup: "Group A" },
      { discipline: "drawing", ageGroup: "Group B" },
      { discipline: "painting", ageGroup: "Group B" },
    ],
    ageCutoffDate: "2027-01-01",
    rules: "One original artwork per participant. No AI-generated work.",
    permittedMaterials:
      "Pencil, crayon, watercolour or poster colour on A3 paper.",
    duration: "2 hours",
    digitalScope: "shortlist_only",
    shortlistPerCategory: 6,
    schoolPositions: 3,
    physicalArtwork: { kind: "top_n", count: 4 },
    publicDisplay: true,
    auctionPermitted: false,
    keyDates: [
      {
        kind: "registration_opens",
        at: new Date("2027-01-15T04:30:00.000Z"),
      },
      {
        kind: "registration_closes",
        at: new Date("2027-02-15T18:29:00.000Z"),
      },
      { kind: "submissions_close", at: new Date("2027-02-28T18:29:00.000Z") },
      {
        kind: "school_round_closes",
        at: new Date("2027-03-10T12:30:00.000Z"),
      },
    ],
    publishedAt,
  };
}

describe("publishCompetition", () => {
  it("publishes a complete draft, stamped by the clock", async () => {
    const { h, manager, competitionId } = await setUp();
    h.clock.advance({ days: 1 });

    expect(await h.as(manager).publishCompetition({ competitionId })).toEqual({
      ok: true,
      competition: {
        id: competitionId,
        code: "NEIGH27",
        slug: "neighbours-on-my-street",
        status: "published",
        publishedAt: h.clock.now(),
      },
    });
    expect(
      await h.as(manager).getCompetitionForEdit({ competitionId })
    ).toMatchObject({
      ok: true,
      competition: { status: "published", publishedAt: h.clock.now() },
    });
  });

  it("refuses a draft missing what the public page needs, naming every gap", async () => {
    const { h, manager, competitionId } = await setUp(
      {
        code: "PAWS27",
        name: "Paws",
        participation: "individuals",
      },
      { terms: false }
    );

    const result = await h.as(manager).publishCompetition({ competitionId });

    expect(result).toEqual({
      ok: false,
      error: "not_ready",
      problems: [
        { field: "theme", code: "required" },
        { field: "welfareMessage", code: "required" },
        { field: "rules", code: "required" },
        { field: "permittedMaterials", code: "required" },
        { field: "duration", code: "required" },
        { field: "disciplines", code: "required" },
        { field: "ageCutoffDate", code: "required" },
        { field: "ageGroups", code: "none" },
        { field: "categories", code: "required" },
        { field: "keyDates", code: "required", kind: "registration_opens" },
        { field: "keyDates", code: "required", kind: "registration_closes" },
        { field: "keyDates", code: "required", kind: "submissions_close" },
        { field: "fees", code: "required", route: "individual" },
        { field: "documents", code: "required", purpose: "competition_terms" },
        { field: "documents", code: "required", purpose: "privacy_notice" },
        { field: "documents", code: "required", purpose: "participation" },
      ],
    });
  });

  it("refuses dates out of order and overlapping age groups, changing nothing", async () => {
    const { h, manager, competitionId } = await setUp(
      completeFields({
        ageGroups: [
          { label: "Group A", minAge: 5, maxAge: 9 },
          { label: "Group B", minAge: 9, maxAge: 12 },
        ],
        keyDates: {
          ...completeFields().keyDates,
          registration_closes: "2027-01-15T10:00",
        },
      })
    );

    expect(await h.as(manager).publishCompetition({ competitionId })).toEqual({
      ok: false,
      error: "not_ready",
      problems: [
        { field: "ageGroups", code: "overlaps", index: 1, other: 0 },
        {
          field: "keyDates",
          code: "must_follow",
          kind: "registration_closes",
          other: "registration_opens",
        },
      ],
    });
    expect(
      await h.as(manager).getCompetitionForEdit({ competitionId })
    ).toMatchObject({ competition: { status: "draft", publishedAt: null } });
    expect(await entries(h, "competition.published")).toEqual([]);
  });

  it("refuses to publish twice", async () => {
    const { h, manager, competitionId } = await setUp();
    await h.as(manager).publishCompetition({ competitionId });

    expect(await h.as(manager).publishCompetition({ competitionId })).toEqual({
      ok: false,
      error: "not_draft",
    });
    expect(await entries(h, "competition.published")).toHaveLength(1);
  });

  it("says not found for an id that names no competition", async () => {
    const { h, manager } = await setUp();

    expect(
      await h.as(manager).publishCompetition({
        competitionId: "01938a00-0000-7000-8000-0000000000ff",
      })
    ).toEqual({ ok: false, error: "not_found" });
  });

  it("records one audit entry for the status change", async () => {
    const { h, manager, competitionId } = await setUp();

    await h.as(manager).publishCompetition({ competitionId });

    expect(await entries(h, "competition.published")).toEqual([
      expect.objectContaining({
        entityType: "competition",
        entityId: competitionId,
        actorRole: "competition_manager",
        before: { status: "draft", publishedAt: null },
        after: {
          status: "published",
          publishedAt: h.clock.now().toISOString(),
        },
      }),
    ]);
  });

  describe("who may", () => {
    it("lets a manager scoped to that competition publish it", async () => {
      const { h, competitionId } = await setUp();
      const scoped = await signInManager(h, {
        type: "competition",
        id: competitionId,
      });

      expect(
        await h.as(scoped).publishCompetition({ competitionId })
      ).toMatchObject({ ok: true });
    });

    it.each([
      ["a manager scoped to another competition", "other"],
      ["a content manager", "content_manager"],
      ["a super admin", "super_admin"],
      ["a member", null],
      ["a visitor", "visitor"],
    ] as const)("refuses %s, changing nothing", async (_who, kind) => {
      const { h, manager, competitionId } = await setUp();
      const actor =
        kind === "visitor"
          ? h.visitor()
          : kind === "other"
            ? await signInManager(h, {
                type: "competition",
                id: OTHER_COMPETITION,
              })
            : await signInWith(h, kind);

      await expect(
        h.as(actor).publishCompetition({ competitionId })
      ).rejects.toMatchObject({ code: "forbidden" });
      expect(
        await h.as(manager).getCompetitionForEdit({ competitionId })
      ).toMatchObject({ competition: { status: "draft" } });
      expect(await entries(h, "competition.published")).toEqual([]);
    });
  });
});

describe("editing a published competition", () => {
  async function published() {
    const set = await setUp();
    await set.h
      .as(set.manager)
      .publishCompetition({ competitionId: set.competitionId });
    return set;
  }

  it("saves a change that keeps it complete, and it stays published", async () => {
    const { h, manager, competitionId } = await published();

    expect(
      await h
        .as(manager)
        .updateCompetition({ competitionId, duration: "3 hours" })
    ).toEqual({ ok: true, changed: true });
    expect(
      await h.as(manager).getCompetitionForEdit({ competitionId })
    ).toMatchObject({
      competition: { status: "published", fields: { duration: "3 hours" } },
    });
  });

  it("refuses a change that would leave the public page with a gap", async () => {
    const { h, manager, competitionId } = await published();

    expect(
      await h.as(manager).updateCompetition({ competitionId, rules: "" })
    ).toEqual({
      ok: false,
      error: "not_ready",
      problems: [{ field: "rules", code: "required" }],
    });
    expect(
      await h.as(manager).getCompetitionForEdit({ competitionId })
    ).toMatchObject({
      competition: { fields: { rules: completeFields().rules } },
    });
  });

  it("refuses a new code: registration numbers are made from it", async () => {
    const { h, manager, competitionId } = await published();

    expect(
      await h.as(manager).updateCompetition({ competitionId, code: "NEIGH28" })
    ).toEqual({ ok: false, error: "code_locked" });
  });

  it("refuses expanding participation to an unpriced route once registration is open and fees are locked", async () => {
    const { h, manager, competitionId } = await setUp(
      completeFields({
        participation: "individuals",
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          registration_closes: "2027-02-15T23:59",
          submissions_close: "2027-02-28T23:59",
        },
      })
    );
    expect(
      await h.as(manager).publishCompetition({ competitionId })
    ).toMatchObject({ ok: true });
    h.clock.set(new Date("2027-01-15T04:30:00.000Z"));
    await h.drain();

    expect(
      await h.as(manager).updateCompetition({
        competitionId,
        participation: "both",
        keyDates: {
          registration_opens: "2027-01-15T10:00",
          registration_closes: "2027-02-15T23:59",
          submissions_close: "2027-02-28T23:59",
          school_round_closes: "2027-03-10T18:00",
        },
      })
    ).toEqual({
      ok: false,
      error: "not_ready",
      problems: [{ field: "fees", code: "required", route: "institution" }],
    });
  });
});

describe("the public read model", () => {
  it("never shows a draft, and shows the competition once published", async () => {
    const { h, manager, competitionId } = await setUp();
    const visitor = h.visitor();
    const slug = "neighbours-on-my-street";

    expect(await h.as(visitor).listPublishedCompetitions()).toEqual([]);
    expect(await h.as(visitor).getPublishedCompetition({ slug })).toBeNull();
    expect(await h.as(visitor).publishedCompetitionSlugs()).toEqual([]);

    await h.as(manager).publishCompetition({ competitionId });

    const view = publicView(competitionId, h.clock.now());
    expect(await h.as(visitor).listPublishedCompetitions()).toEqual([
      { ...view, fees: PUBLISHABLE_TERMS.fees },
    ]);
    expect(await h.as(visitor).getPublishedCompetition({ slug })).toEqual({
      ...view,
      terms: PUBLISHABLE_TERMS,
      rubrics: [],
    });
    expect(await h.as(visitor).publishedCompetitionSlugs()).toEqual([slug]);
  });

  it("lists published competitions by when registration opens, beside drafts it leaves out", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const later = await h.as(manager).createCompetition(
      completeFields({
        code: "WATER27",
        name: "A Bowl of Water",
        keyDates: {
          registration_opens: "2027-02-01T09:00",
          registration_closes: "2027-03-31T23:59",
          submissions_close: "2027-04-25T23:59",
          school_round_closes: "2027-05-05T23:59",
        },
      })
    );
    const sooner = await h.as(manager).createCompetition(completeFields());
    await h
      .as(manager)
      .createCompetition(completeFields({ code: "DRAFT27", name: "Draft" }));
    for (const created of [later, sooner]) {
      if (!created.ok) throw new Error(created.error);
      await seedPublishableTerms(h, created.competition.id);
      await h
        .as(manager)
        .publishCompetition({ competitionId: created.competition.id });
    }

    const listed = await h.as(h.visitor()).listPublishedCompetitions();

    expect(listed.map((c) => c.code)).toEqual(["NEIGH27", "WATER27"]);
    expect(await h.as(h.visitor()).publishedCompetitionSlugs()).toEqual([
      "a-bowl-of-water",
      "neighbours-on-my-street",
    ]);
  });

  it("finds nothing for a slug that can't be one", async () => {
    const h = await createHarness();

    expect(
      await h.as(h.visitor()).getPublishedCompetition({ slug: "No Such/Slug" })
    ).toBeNull();
  });

  it("is open to visitors, members and staff alike", async () => {
    const h = await createHarness();
    const member = await signInWith(h, null);

    expect(await h.as(member).listPublishedCompetitions()).toEqual([]);
    expect(
      await h
        .as({ kind: "system", process: "worker" })
        .publishedCompetitionSlugs()
    ).toEqual([]);
  });
});

describe("previewCompetition", () => {
  it("shows a complete draft as the public page will once it is published", async () => {
    const { h, manager, competitionId } = await setUp();

    expect(await h.as(manager).previewCompetition({ competitionId })).toEqual({
      ok: true,
      status: "draft",
      problems: [],
      competition: {
        ...publicView(competitionId, h.clock.now()),
        terms: PUBLISHABLE_TERMS,
        rubrics: [],
      },
    });
  });

  it("lists what an incomplete draft still needs, with nothing to show yet", async () => {
    const { h, manager, competitionId } = await setUp(
      completeFields({ theme: "" })
    );

    expect(await h.as(manager).previewCompetition({ competitionId })).toEqual({
      ok: true,
      status: "draft",
      problems: [{ field: "theme", code: "required" }],
      competition: null,
    });
  });

  it("says not found for an id that names no competition", async () => {
    const { h, manager } = await setUp();

    expect(
      await h.as(manager).previewCompetition({
        competitionId: "01938a00-0000-7000-8000-0000000000ff",
      })
    ).toEqual({ ok: false, error: "not_found" });
  });

  describe("fees and required consent documents (D23)", () => {
    it("refuses to publish or preview a contest missing fees and all three required documents, listing every gap", async () => {
      const h = await createHarness();
      const manager = await signInManager(h);
      const created = await h.as(manager).createCompetition(completeFields());
      if (!created.ok) throw new Error(created.error);
      const competitionId = created.competition.id;

      const expectedProblems = [
        { field: "fees", code: "required", route: "individual" },
        { field: "fees", code: "required", route: "institution" },
        { field: "documents", code: "required", purpose: "competition_terms" },
        { field: "documents", code: "required", purpose: "privacy_notice" },
        { field: "documents", code: "required", purpose: "participation" },
      ];

      expect(await h.as(manager).publishCompetition({ competitionId })).toEqual(
        {
          ok: false,
          error: "not_ready",
          problems: expectedProblems,
        }
      );
      expect(await h.as(manager).previewCompetition({ competitionId })).toEqual(
        {
          ok: true,
          status: "draft",
          problems: expectedProblems,
          competition: null,
        }
      );
    });

    it("only requires the fee for routes the contest actually offers", async () => {
      const h = await createHarness();
      const manager = await signInManager(h);
      for (const purpose of [
        "competition_terms",
        "privacy_notice",
        "participation",
      ] as const) {
        await publishDocument(h, purpose);
      }

      const solo = await h.as(manager).createCompetition(
        completeFields({
          code: "SOLO27",
          name: "Solo Contest",
          participation: "individuals",
          keyDates: {
            registration_opens: "2027-01-15T10:00",
            registration_closes: "2027-02-15T23:59",
            submissions_close: "2027-02-28T23:59",
          },
        })
      );
      if (!solo.ok) throw new Error(solo.error);
      for (const purpose of [
        "competition_terms",
        "privacy_notice",
        "participation",
      ] as const) {
        await h.as(manager).attachConsentDocument({
          competitionId: solo.competition.id,
          purpose,
        });
      }
      expect(
        await h
          .as(manager)
          .publishCompetition({ competitionId: solo.competition.id })
      ).toEqual({
        ok: false,
        error: "not_ready",
        problems: [{ field: "fees", code: "required", route: "individual" }],
      });

      const school = await h.as(manager).createCompetition(
        completeFields({
          code: "SCHL27",
          name: "School Contest",
          participation: "institutions",
        })
      );
      if (!school.ok) throw new Error(school.error);
      for (const purpose of [
        "competition_terms",
        "privacy_notice",
        "participation",
      ] as const) {
        await h.as(manager).attachConsentDocument({
          competitionId: school.competition.id,
          purpose,
        });
      }
      expect(
        await h
          .as(manager)
          .publishCompetition({ competitionId: school.competition.id })
      ).toEqual({
        ok: false,
        error: "not_ready",
        problems: [{ field: "fees", code: "required", route: "institution" }],
      });
    });

    it("publishes once a free (0) fee and all three required documents are pinned, and blocks detaching them afterwards", async () => {
      const h = await createHarness();
      const manager = await signInManager(h);
      for (const purpose of [
        "competition_terms",
        "privacy_notice",
        "participation",
      ] as const) {
        await publishDocument(h, purpose);
      }
      const created = await h.as(manager).createCompetition(completeFields());
      if (!created.ok) throw new Error(created.error);
      const competitionId = created.competition.id;

      await h.as(manager).setCompetitionFees({ competitionId, free: true });
      for (const purpose of [
        "competition_terms",
        "privacy_notice",
        "participation",
      ] as const) {
        await h.as(manager).attachConsentDocument({ competitionId, purpose });
      }

      expect(
        await h.as(manager).publishCompetition({ competitionId })
      ).toMatchObject({ ok: true, competition: { status: "published" } });

      for (const purpose of [
        "competition_terms",
        "privacy_notice",
        "participation",
      ] as const) {
        expect(
          await h.as(manager).detachConsentDocument({ competitionId, purpose })
        ).toEqual({ ok: false, error: "required_while_published" });
      }
    });
  });

  it.each([
    ["a manager scoped to another competition", "other"],
    ["a content manager", "content_manager"],
    ["a member", null],
    ["a visitor", "visitor"],
  ] as const)("refuses %s", async (_who, kind) => {
    const { h, competitionId } = await setUp();
    const actor =
      kind === "visitor"
        ? h.visitor()
        : kind === "other"
          ? await signInManager(h, {
              type: "competition",
              id: OTHER_COMPETITION,
            })
          : await signInWith(h, kind);

    await expect(
      h.as(actor).previewCompetition({ competitionId })
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
