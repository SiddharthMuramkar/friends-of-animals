// What a person can do next, decided from facts about their own records.
// The dashboard, the helper, /institution and /participant all ask here, so
// they can't disagree. A step carries no name: a code, a link, a count and a
// date at most.
//
// Pure: no I/O. Loads under plain Node: relative imports only.

import type { SiteCapabilities } from "../../../../content/help/types";
import {
  APP_ROUTES,
  DASHBOARD_INVITATIONS,
  DASHBOARD_VOLUNTEER,
  entryDetailPath,
  guardianChildConsentsPath,
  INSTITUTION_CERTIFICATES,
  institutionCompetitionsPath,
  institutionRegistrationPath,
  institutionSubmissionsPath,
  MY_CERTIFICATES,
  myListingPath,
  newEntryPath,
  NGO_REGISTER,
  payMyRegistrationPath,
  SCHOOL_DECLARATION_ID,
  schoolRoundPath,
} from "../../../../lib/app-routes";
import type { GuideTargetId } from "../../../../lib/guide-targets";
import { ROUTES, slugHref } from "../../../../lib/routes";
import type { PublicCompetition } from "../../competitions/public-view";
import type { ListingStatus } from "../../directory/domain/listing-status";
import type { MyEntry } from "../../entries/use-cases/list-my-entries";
import type { InstitutionStatus } from "../../institutions/domain/status";
import type { MyRegistration } from "../../participants/list-my-registrations";
import { registrationWindow } from "../../registration/domain/registration-window";

/** Every step, most useful first. Its words are `nextSteps.steps.<code>`. */
export const NEXT_STEP_CODES = [
  // Something sent back, or a place that isn't safe yet.
  "school_sent_back",
  "listing_sent_back",
  "give_consent",
  "declare_permission",
  "confirm_students",
  "pay_entry_fee",
  "confirm_entry",
  // Work for a competition already entered.
  "fix_entry",
  "send_entry",
  "fix_school_entries",
  "send_school_entries",
  "finish_school_round",
  "add_students",
  "enter_competition",
  "answer_invitation",
  // Good news to look at.
  "school_certificates_ready",
  "certificates_ready",
  "results_out",
  "competition_closing",
  // Where an account with nothing yet can start.
  "register_school",
  "find_competition",
  "add_organisation",
  "volunteer",
  // Nothing to do but wait.
  "school_checking",
  "listing_checking",
  "students_paused",
  "guardian_next",
  "entries_open_later",
  "school_suspended",
  "listing_suspended",
] as const;

export type NextStepCode = (typeof NEXT_STEP_CODES)[number];

/** Holds no name, contact or essay: a count and a date at most. */
export type NextStep = {
  code: NextStepCode;
  href: string;
  /** Nothing to do but wait for someone else. */
  waiting: boolean;
  count?: number | undefined;
  /** The last date for it or, for `entries_open_later`, when it opens. */
  dueAt?: Date | undefined;
  target?: GuideTargetId | undefined;
};

const STARTS: ReadonlySet<NextStepCode> = new Set([
  "register_school",
  "find_competition",
  "add_organisation",
  "volunteer",
]);

/** Whether a step is one of the choices offered to an account with nothing. */
export function isStart(step: Pick<NextStep, "code">): boolean {
  return STARTS.has(step.code);
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** A last date this close puts its step first. */
const SOON_MS = 7 * DAY_MS;
/** How long results and certificates count as news. */
const NEWS_MS = 30 * DAY_MS;

const todo = (
  code: NextStepCode,
  href: string,
  extra: Pick<NextStep, "count" | "dueAt" | "target"> = {}
): NextStep => ({ code, href, waiting: false, ...extra });

const wait = (code: NextStepCode, href: string, dueAt?: Date): NextStep => ({
  code,
  href,
  waiting: true,
  dueAt,
});

/** The dates of a published competition that decide what can be done. */
export type CompetitionDates = Pick<PublicCompetition, "status" | "keyDates">;

type KeyDateKind = CompetitionDates["keyDates"][number]["kind"];

const dateOf = (
  competition: CompetitionDates | undefined,
  kind: KeyDateKind
): Date | undefined =>
  competition?.keyDates.find((date) => date.kind === kind)?.at;

// ─── A school ──────────────────────────────────────────────────────────

/** What the school's own standing asks for; null once it is verified. */
export function schoolStatusStep(status: InstitutionStatus): NextStep | null {
  switch (status) {
    case "pending_verification":
      return wait("school_checking", APP_ROUTES.myInstitution);
    case "rejected":
      return todo("school_sent_back", APP_ROUTES.institutionRegister);
    case "suspended":
      return wait("school_suspended", APP_ROUTES.myInstitution);
    case "verified":
      return null;
  }
}

/** One competition a school has entered. A part left out wasn't read. */
export type EnteredCompetition = {
  reference: string;
  /** The students page: whether more can be added, and how many there are. */
  students?:
    | {
        open: boolean;
        closesAt: Date | null;
        unconfirmed: number;
        confirmed: number;
        /** The school still has to declare that parents gave permission. */
        declarationDue: boolean;
      }
    | undefined;
  uploads?:
    | { closesAt: Date | null; missing: number; sentBack: number }
    | undefined;
  /** The school round, while the school can still work on it. */
  round?: { closesAt: Date | null } | null | undefined;
  results?: { slug: string; publishedAt: Date } | null | undefined;
};

export type SchoolFacts = {
  institutionId: string;
  verified: boolean;
  /** Open for registration and not entered yet. */
  openCompetitions: readonly { closesAt: Date | null }[];
  entered: readonly EnteredCompetition[];
  /** When each certificate that can be downloaded was issued. */
  certificates: readonly Date[];
};

function schoolSteps(
  school: SchoolFacts,
  studentsTaken: boolean,
  now: Date
): NextStep[] {
  const { institutionId } = school;
  if (!school.verified) {
    return [wait("school_suspended", APP_ROUTES.myInstitution)];
  }
  const news = school.certificates.filter((at) => isNews(at, now)).length;
  return [
    ...school.openCompetitions.map(({ closesAt }) =>
      todo("enter_competition", institutionCompetitionsPath(institutionId), {
        dueAt: closesAt ?? undefined,
        target: "competition.enter",
      })
    ),
    ...school.entered.flatMap((each) =>
      enteredSteps(each, institutionId, studentsTaken, now)
    ),
    ...(news > 0
      ? [
          todo("school_certificates_ready", INSTITUTION_CERTIFICATES, {
            count: news,
          }),
        ]
      : []),
  ];
}

function enteredSteps(
  entered: EnteredCompetition,
  institutionId: string,
  studentsTaken: boolean,
  now: Date
): NextStep[] {
  const { reference, students, uploads, round, results } = entered;
  const page = institutionRegistrationPath(reference, institutionId);
  const steps: NextStep[] = [];
  if (students?.open) {
    const dueAt = students.closesAt ?? undefined;
    if (!studentsTaken) {
      // Until school consent is switched on no place can be confirmed, so
      // nobody is sent to type students' details.
      steps.push(wait("students_paused", page));
    } else if (students.unconfirmed + students.confirmed === 0) {
      steps.push(todo("add_students", page, { dueAt, target: "student.add" }));
    } else if (students.unconfirmed > 0) {
      const count = students.unconfirmed;
      steps.push(
        // The fees page refuses until the declaration is made.
        students.declarationDue
          ? todo("declare_permission", `${page}#${SCHOOL_DECLARATION_ID}`, {
              dueAt,
              count,
            })
          : todo("confirm_students", page, {
              dueAt,
              count,
              target: "fees.open",
            })
      );
    }
  }
  if (uploads && studentsTaken) {
    const href = institutionSubmissionsPath(reference, institutionId);
    if (uploads.sentBack > 0) {
      steps.push(todo("fix_school_entries", href, { count: uploads.sentBack }));
    }
    if (uploads.missing > 0) {
      steps.push(
        todo("send_school_entries", href, {
          count: uploads.missing,
          dueAt: uploads.closesAt ?? undefined,
        })
      );
    }
  }
  if (round) {
    steps.push(
      todo("finish_school_round", schoolRoundPath(reference, institutionId), {
        dueAt: round.closesAt ?? undefined,
      })
    );
  }
  if (results && isNews(results.publishedAt, now)) {
    steps.push(resultsStep(results.slug));
  }
  return steps;
}

// ─── A participant, or a parent or guardian ────────────────────────────

/** One of the person's own or their children's registrations. */
export type RegistrationFacts = Pick<
  MyRegistration,
  | "registrationId"
  | "childId"
  | "status"
  | "amountDue"
  | "heldFor"
  | "maySubmitEntry"
> & {
  entry?: Pick<MyEntry, "code" | "status" | "checking"> | undefined;
  /** Left out when it wasn't read. */
  competition?: CompetitionDates | undefined;
};

/** What one registration asks of the person looking at it, if anything. */
export function registrationStep(
  registration: RegistrationFacts,
  now: Date
): NextStep | null {
  const { registrationId, competition, entry, heldFor } = registration;
  const closes = dateOf(competition, "registration_closes");
  if (registration.amountDue) {
    return todo(
      registration.amountDue.amountMinor === 0n
        ? "confirm_entry"
        : "pay_entry_fee",
      payMyRegistrationPath(registrationId),
      { dueAt: closes }
    );
  }
  if (heldFor === "consent" && registration.childId) {
    return todo(
      "give_consent",
      guardianChildConsentsPath(registration.childId),
      { dueAt: closes }
    );
  }
  if (
    heldFor === "guardian" ||
    heldFor === "consent" ||
    (heldFor === null && registration.status === "pending_payment")
  ) {
    return wait("guardian_next", APP_ROUTES.participant);
  }
  const sendBy = dateOf(competition, "submissions_close");
  if (entry) {
    if (entry.checking) return null;
    // FOA sets a sent-back entry's own last date, so none is shown here.
    if (entry.status === "sent_back") {
      return todo("fix_entry", entryDetailPath(entry.code));
    }
    return entry.status === "rejected" || entry.status === "failed"
      ? todo("fix_entry", entryDetailPath(entry.code), { dueAt: sendBy })
      : null;
  }
  if (!registration.maySubmitEntry) return null;
  const opens =
    dateOf(competition, "submissions_open") ??
    dateOf(competition, "registration_opens");
  return opens && now < opens
    ? wait("entries_open_later", APP_ROUTES.participant, opens)
    : todo("send_entry", newEntryPath(registrationId), { dueAt: sendBy });
}

/**
 * Each registration's step, those of one kind as one step to /participant,
 * which names whose each is.
 */
function participantSteps(
  registrations: readonly RegistrationFacts[],
  now: Date
): NextStep[] {
  const steps = registrations.flatMap((each) => {
    // Nothing more happens to an entry of a finished competition.
    if (each.competition?.status === "results_published") return [];
    const step = registrationStep(each, now);
    return step && isLive(step, now) ? [step] : [];
  });
  return [...Map.groupBy(steps, (step) => step.code).values()].map((same) =>
    same.length === 1
      ? same[0]!
      : {
          ...soonest(same),
          href: APP_ROUTES.participant,
          count: same.length,
          target:
            same[0]!.code === "send_entry"
              ? ("entry.choose" as const)
              : undefined,
        }
  );
}

// ─── An NGO, shelter or clinic ─────────────────────────────────────────

/** What a directory listing's standing asks for, if anything. */
export function listingStep(listing: {
  id: string;
  status: ListingStatus;
}): NextStep | null {
  const href = myListingPath(listing.id);
  switch (listing.status) {
    case "pending_verification":
      return wait("listing_checking", href);
    case "rejected":
      // The listing's page says why, and how to send a new one.
      return todo("listing_sent_back", href);
    case "suspended":
      return wait("listing_suspended", href);
    case "verified":
    case "withdrawn":
      return null;
  }
}

// ─── Everything together ───────────────────────────────────────────────

/** `undefined` is a part that couldn't be read: it hides no other. */
export type NextStepFacts = {
  /** The person holds a role beyond taking part: staff, judge, school. */
  hasRole: boolean | undefined;
  /** The school they registered, if any. */
  ownSchool: InstitutionStatus | null | undefined;
  /** The schools they act for. */
  schools: readonly SchoolFacts[] | undefined;
  registrations: readonly RegistrationFacts[] | undefined;
  results: readonly { slug: string; publishedAt: Date }[] | undefined;
  /** When each of their certificates that can be downloaded was issued. */
  certificates: readonly Date[] | undefined;
  /** Competition invitations they haven't answered. */
  invitations: number | undefined;
  listings: readonly { id: string; status: ListingStatus }[] | undefined;
  /** Published competitions an individual can enter and hasn't. */
  toEnter: readonly ({ slug: string } & CompetitionDates)[] | undefined;
  capabilities:
    | Pick<SiteCapabilities, "schoolStudents" | "volunteering">
    | undefined;
};

/** What the person can do next, most useful first. */
export function nextSteps(facts: NextStepFacts, now: Date): NextStep[] {
  const school = facts.ownSchool ? schoolStatusStep(facts.ownSchool) : null;
  const listings = facts.listings ?? [];
  // A newer listing replaces a refused one.
  const replaced = listings.some(
    ({ status }) => status !== "rejected" && status !== "withdrawn"
  );
  const certificates = (facts.certificates ?? []).filter((at) =>
    isNews(at, now)
  ).length;
  const found = [
    // Someone who has joined another school since has nothing to send again.
    ...(school && !(school.code === "school_sent_back" && facts.schools?.length)
      ? [school]
      : []),
    ...(facts.schools ?? []).flatMap((each) =>
      // Unread counts as open: the student page itself says when it isn't.
      schoolSteps(each, facts.capabilities?.schoolStudents ?? true, now)
    ),
    ...participantSteps(facts.registrations ?? [], now),
    ...(facts.results ?? [])
      .filter(({ publishedAt }) => isNews(publishedAt, now))
      .map(({ slug }) => resultsStep(slug)),
    ...(certificates > 0
      ? [todo("certificates_ready", MY_CERTIFICATES, { count: certificates })]
      : []),
    ...(facts.invitations
      ? [
          todo("answer_invitation", DASHBOARD_INVITATIONS, {
            count: facts.invitations,
          }),
        ]
      : []),
    ...listings.flatMap((listing) => {
      const step = listingStep(listing);
      return step && !(replaced && step.code === "listing_sent_back")
        ? [step]
        : [];
    }),
  ].filter((step) => isLive(step, now));

  const open = (facts.toEnter ?? []).filter(
    (each) =>
      registrationWindow(
        {
          status: each.status,
          registrationClosesAt: dateOf(each, "registration_closes") ?? null,
        },
        now
      ) === "open"
  );
  const takesPartAlone = facts.hasRole === false && facts.ownSchool === null;
  if (takesPartAlone) {
    for (const { slug, ...dates } of open) {
      const dueAt = dateOf(dates, "registration_closes");
      if (dueAt && dueAt.getTime() - now.getTime() <= SOON_MS) {
        found.push(
          todo("competition_closing", slugHref("competition", slug), {
            dueAt,
            target: "participant.register",
          })
        );
      }
    }
  }

  // Only when everything was read: a school whose records failed to load
  // must not be told to register.
  const isNew =
    takesPartAlone &&
    facts.registrations?.length === 0 &&
    facts.invitations === 0 &&
    facts.listings !== undefined &&
    listings.every(({ status }) => status === "withdrawn");
  if (isNew) {
    found.push(
      todo("register_school", APP_ROUTES.institutionRegister),
      ...(open.length > 0
        ? [todo("find_competition", ROUTES.competitions.path)]
        : []),
      todo("add_organisation", NGO_REGISTER),
      ...(facts.capabilities?.volunteering
        ? [todo("volunteer", DASHBOARD_VOLUNTEER)]
        : [])
    );
  }

  return [...Map.groupBy(found, (step) => step.code).values()]
    .map(soonest)
    .sort((a, b) => compare(a, b, now));
}

const resultsStep = (slug: string): NextStep =>
  todo("results_out", slugHref("competitionResults", slug));

const isNews = (at: Date, now: Date): boolean =>
  now.getTime() - at.getTime() <= NEWS_MS;

/**
 * A step whose last date has passed is a closed door, except the school
 * round: a school can still finish it late.
 */
function isLive(step: NextStep, now: Date): boolean {
  return (
    step.waiting ||
    step.code === "finish_school_round" ||
    !step.dueAt ||
    now < step.dueAt
  );
}

const due = (step: NextStep) => step.dueAt?.getTime() ?? Infinity;

/** Two steps alike can't be told apart without names: the first due stands. */
function soonest(steps: readonly NextStep[]): NextStep {
  return steps.reduce((first, step) => (due(step) < due(first) ? step : first));
}

function compare(a: NextStep, b: NextStep, now: Date): number {
  const rank = (step: NextStep) =>
    step.waiting
      ? 2
      : // An offer, however close its last date, never outranks a duty.
        step.code !== "competition_closing" &&
          due(step) - now.getTime() <= SOON_MS
        ? 0
        : 1;
  const [first, second] = [rank(a), rank(b)];
  if (first !== second) return first - second;
  return (
    (first === 0 ? due(a) - due(b) : 0) ||
    NEXT_STEP_CODES.indexOf(a.code) - NEXT_STEP_CODES.indexOf(b.code)
  );
}
