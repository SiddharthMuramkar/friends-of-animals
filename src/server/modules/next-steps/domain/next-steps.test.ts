import { describe, expect, it } from "vitest";

import { GUIDE_TARGETS } from "@/lib/guide-targets";

import {
  isStart,
  NEXT_STEP_CODES,
  nextSteps,
  registrationStep,
  type EnteredCompetition,
  type NextStepCode,
  type NextStepFacts,
  type RegistrationFacts,
  type SchoolFacts,
} from "./next-steps";

const NOW = new Date("2027-03-01T06:00:00Z");
const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const SCHOOL = "11111111-1111-4111-8111-111111111111";

/** Someone with nothing at all, and nothing open. */
const NOBODY: NextStepFacts = {
  hasRole: false,
  ownSchool: null,
  schools: [],
  registrations: [],
  results: [],
  certificates: [],
  invitations: 0,
  listings: [],
  toEnter: [],
  capabilities: { schoolStudents: true, volunteering: true },
};

const see = (facts: Partial<NextStepFacts>) =>
  nextSteps({ ...NOBODY, ...facts }, NOW);
const codes = (facts: Partial<NextStepFacts>) =>
  see(facts).map(({ code }) => code);

const school = (facts: Partial<SchoolFacts> = {}): Partial<NextStepFacts> => ({
  hasRole: true,
  ownSchool: "verified",
  schools: [
    {
      institutionId: SCHOOL,
      verified: true,
      openCompetitions: [],
      entered: [],
      certificates: [],
      ...facts,
    },
  ],
});

const entered = (
  facts: Partial<EnteredCompetition> = {}
): EnteredCompetition => ({ reference: "PAWS27-SCH-1", ...facts });

const STUDENTS = {
  open: true,
  closesAt: inDays(20),
  unconfirmed: 0,
  confirmed: 0,
  declarationDue: false,
};

const place = (facts: Partial<RegistrationFacts> = {}): RegistrationFacts => ({
  registrationId: "22222222-2222-4222-8222-222222222222",
  childId: null,
  status: "confirmed",
  amountDue: null,
  heldFor: null,
  maySubmitEntry: false,
  competition: {
    status: "registration_open",
    keyDates: [
      { kind: "registration_closes", at: inDays(20) },
      { kind: "submissions_open", at: inDays(-1) },
      { kind: "submissions_close", at: inDays(40) },
    ],
  },
  ...facts,
});

const FEE = { currency: "INR", amountMinor: 25_000n } as const;

describe("nextSteps", () => {
  it("asks for what is due within the week first, soonest first, then by usefulness, and leaves waiting to the end", () => {
    expect(
      codes({
        ...school({
          openCompetitions: [{ closesAt: inDays(30) }],
          entered: [
            entered({
              students: { ...STUDENTS, unconfirmed: 2 },
              uploads: { closesAt: inDays(5), missing: 3, sentBack: 0 },
              round: { closesAt: inDays(2) },
            }),
          ],
        }),
        invitations: 1,
        listings: [{ id: "listing", status: "pending_verification" }],
      })
    ).toEqual([
      "finish_school_round",
      "send_school_entries",
      "confirm_students",
      "enter_competition",
      "answer_invitation",
      "listing_checking",
    ]);
  });

  it("gives one step of each kind, the first due, so two that look alike never show", () => {
    const steps = see(
      school({
        openCompetitions: [
          { closesAt: null },
          { closesAt: inDays(30) },
          { closesAt: inDays(12) },
        ],
      })
    );
    expect(steps).toMatchObject([
      { code: "enter_competition", dueAt: inDays(12) },
    ]);
  });

  it("drops what can no longer be done, but not a late school round", () => {
    expect(
      codes(
        school({
          openCompetitions: [{ closesAt: inDays(-1) }],
          entered: [
            entered({
              students: { ...STUDENTS, closesAt: inDays(-1) },
              uploads: { closesAt: inDays(-1), missing: 3, sentBack: 0 },
              round: { closesAt: inDays(-1) },
            }),
          ],
        })
      )
    ).toEqual(["finish_school_round"]);
  });

  it("doesn't ask for more students once some are confirmed", () => {
    expect(
      codes(
        school({
          entered: [entered({ students: { ...STUDENTS, confirmed: 4 } })],
        })
      )
    ).toEqual([]);
  });

  it("tells a school which entries FOA sent back", () => {
    expect(
      see(
        school({
          entered: [
            entered({
              uploads: { closesAt: inDays(40), missing: 0, sentBack: 2 },
            }),
          ],
        })
      )
    ).toMatchObject([
      {
        code: "fix_school_entries",
        href: `/institution/registrations/PAWS27-SCH-1/submissions?institution=${SCHOOL}`,
        count: 2,
      },
    ]);
  });

  it("asks nobody to type students' details while places can't be confirmed", () => {
    const paused = { schoolStudents: false, volunteering: false };
    for (const students of [STUDENTS, { ...STUDENTS, unconfirmed: 3 }]) {
      expect(
        see({
          ...school({
            entered: [
              entered({
                students,
                uploads: { closesAt: null, missing: 1, sentBack: 1 },
              }),
            ],
          }),
          capabilities: paused,
        })
      ).toMatchObject([{ code: "students_paused", waiting: true }]);
    }
  });

  it("follows a school's coordinator too, who registered no school", () => {
    expect(
      codes({
        ...school({ verified: false }),
        ownSchool: null,
      })
    ).toEqual(["school_suspended"]);
  });

  it("doesn't ask someone with a school since to correct a refused form", () => {
    expect(codes({ ...school(), ownSchool: "rejected" })).toEqual([]);
  });

  it("counts results and certificates as news for 30 days", () => {
    const facts = (days: number) => ({
      results: [{ slug: "paws", publishedAt: inDays(-days) }],
      certificates: [inDays(-days), inDays(-days)],
    });
    expect(see({ ...facts(30), hasRole: true })).toMatchObject([
      { code: "certificates_ready", count: 2 },
      { code: "results_out", href: "/competitions/paws/results" },
    ]);
    expect(codes({ ...facts(31), hasRole: true })).toEqual([]);
  });

  it("offers a new account its choices only when all of it was read", () => {
    const starts = ["register_school", "add_organisation", "volunteer"];
    expect(codes({})).toEqual(starts);
    expect(see({}).every(isStart)).toBe(true);
    // A withdrawn listing leaves nothing behind.
    expect(codes({ listings: [{ id: "x", status: "withdrawn" }] })).toEqual(
      starts
    );
    for (const part of [
      "hasRole",
      "ownSchool",
      "registrations",
      "invitations",
      "listings",
    ] as const) {
      expect(codes({ [part]: undefined })).toEqual([]);
    }
  });

  it("drops a refused listing's step once another stands in its place", () => {
    expect(
      codes({
        listings: [
          { id: "old", status: "rejected" },
          { id: "new", status: "verified" },
        ],
      })
    ).toEqual([]);
    expect(
      codes({
        listings: [
          { id: "old", status: "rejected" },
          { id: "gone", status: "withdrawn" },
        ],
      })
    ).toEqual(["listing_sent_back"]);
    expect(codes({ listings: [{ id: "x", status: "suspended" }] })).toEqual([
      "listing_suspended",
    ]);
  });

  it("asks nothing of an entry whose competition is over", () => {
    const over = place({
      entry: { code: "E1", status: "rejected", checking: false },
      competition: { status: "results_published", keyDates: [] },
    });
    expect(codes({ registrations: [over] })).toEqual([]);
  });

  it("points at the button to press when there are several entries to send", () => {
    const two = [
      place({ maySubmitEntry: true }),
      place({ maySubmitEntry: true, registrationId: "another" }),
    ];
    expect(see({ registrations: two })).toMatchObject([
      {
        code: "send_entry",
        href: "/participant",
        count: 2,
        dueAt: inDays(40),
        target: "entry.choose",
      },
    ]);
  });

  it("only points at a control on the page the step opens", () => {
    const steps = [
      ...see({ toEnter: [{ slug: "paws", ...place().competition! }] }),
      ...see({
        toEnter: [
          {
            slug: "paws",
            status: "registration_open",
            keyDates: [{ kind: "registration_closes", at: inDays(3) }],
          },
        ],
      }),
      ...see({ hasRole: false, ownSchool: "rejected" }),
      ...see(school({ openCompetitions: [{ closesAt: null }] })),
      ...see(school({ entered: [entered({ students: STUDENTS })] })),
      ...see(
        school({
          entered: [entered({ students: { ...STUDENTS, unconfirmed: 1 } })],
        })
      ),
      ...see({
        registrations: [
          place({ maySubmitEntry: true }),
          place({ maySubmitEntry: true }),
        ],
      }),
    ].filter(({ target }) => target);
    expect(new Set(steps.map(({ target }) => target)).size).toBe(6);
    for (const { target, href } of steps) {
      const route = GUIDE_TARGETS[target!].route.replace(/\[\w+\]/g, "[^/?]+");
      expect(href).toMatch(new RegExp(`^${route}(\\?|$)`));
    }
  });
});

describe("registrationStep", () => {
  it.each<[string, Partial<RegistrationFacts>, NextStepCode | null]>([
    [
      "a fee to pay",
      { status: "pending_payment", amountDue: FEE },
      "pay_entry_fee",
    ],
    [
      "a free place to confirm",
      { status: "pending_payment", amountDue: { ...FEE, amountMinor: 0n } },
      "confirm_entry",
    ],
    [
      "a child's place without consent",
      { status: "pending_guardian", heldFor: "consent", childId: "child" },
      "give_consent",
    ],
    [
      "a teen whose guardian hasn't given consent",
      { status: "pending_guardian", heldFor: "consent" },
      "guardian_next",
    ],
    [
      "a teen whose guardian hasn't confirmed",
      { status: "pending_guardian", heldFor: "guardian" },
      "guardian_next",
    ],
    [
      "a teen whose guardian pays",
      { status: "pending_payment" },
      "guardian_next",
    ],
    ["an entry to send", { maySubmitEntry: true }, "send_entry"],
    [
      "sending that opens later",
      {
        maySubmitEntry: true,
        competition: {
          status: "registration_open",
          keyDates: [{ kind: "submissions_open", at: inDays(10) }],
        },
      },
      "entries_open_later",
    ],
    [
      "an entry FOA sent back",
      { entry: { code: "E1", status: "sent_back", checking: false } },
      "fix_entry",
    ],
    [
      "a file that failed its checks",
      { entry: { code: "E1", status: "failed", checking: false } },
      "fix_entry",
    ],
    [
      "a new file being checked",
      { entry: { code: "E1", status: "failed", checking: true } },
      null,
    ],
    [
      "an entry safely in",
      {
        maySubmitEntry: true,
        entry: { code: "E1", status: "submitted", checking: false },
      },
      null,
    ],
    ["a place FOA hasn't opened", { heldFor: "unavailable" }, null],
    ["a cancelled place", { status: "cancelled" }, null],
  ])("%s", (_case, facts, code) => {
    expect(registrationStep(place(facts), NOW)?.code ?? null).toBe(code);
  });
});

it("has no code twice", () => {
  expect(new Set(NEXT_STEP_CODES).size).toBe(NEXT_STEP_CODES.length);
});
