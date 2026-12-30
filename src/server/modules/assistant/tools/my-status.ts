import { z } from "zod";

import { messages } from "../../../../i18n/messages";
import {
  APP_ROUTES,
  institutionCompetitionsPath,
  institutionRegistrationPath,
} from "../../../../lib/app-routes";
import { listMyEntries } from "../../entries/use-cases/list-my-entries";
import { listMyEventRegistrations } from "../../events/registrations";
import { listMyRecurringDonations } from "../../donations/recurring/list";
import { countUnread } from "../../notifications/inbox";
import { listMyRegistrations } from "../../participants/list-my-registrations";
import { listMyResults } from "../../results/list-my-results";
import { myVolunteerApplication } from "../../volunteers/read";
import {
  ownSchools,
  schoolEntry,
  type OwnSchool,
  type SchoolEntry,
} from "../own-state";
import { dayInIndia, helperWords, momentInIndia, rupees } from "../words";
import { plainLine } from "../domain/untrusted";
import { defineTool, offerOwnPage, offerPage, type Desk } from "./toolbox";

const MAX_ROWS = 8;

const ENROLMENT = {
  open: "students can be added now",
  institution_not_verified: "not until the school is checked",
  not_open_yet: "registration hasn't opened yet",
  closed: "registration has closed: no one can be added now",
} as const;

function feesToPay(fees: SchoolEntry["fees"]): string {
  if (!fees) return "nothing now";
  const one = fees.students === 1;
  const students = one ? "1 student" : `${fees.students} students`;
  return fees.totalPaise > 0n
    ? `${rupees(fees.totalPaise)} for ${students}`
    : `nothing, it is free, but ${students} still ${one ? "has" : "have"} to be confirmed on that page`;
}

async function aboutSchools(desk: Desk) {
  const { ctx } = desk;
  const schools = await ownSchools(ctx);
  if (schools.length === 0) {
    return {
      school: "none",
      note: "They have no school on this site. A teacher or principal can register one on /institutions/register, or ask their school's authorised person to invite them.",
    };
  }
  return { schools: await Promise.all(schools.map(describe)) };

  async function describe(school: OwnSchool) {
    return {
      school: plainLine(school.name, 120),
      status: messages.institutions.status[school.status],
      page: offerPage(
        desk,
        APP_ROUTES.myInstitution,
        helperWords("pages.school")
      ),
      ...(school.acts && school.status === "verified"
        ? {
            competitionsPage: offerOwnPage(
              desk,
              institutionCompetitionsPath(school.id),
              helperWords("pages.schoolCompetitions")
            ),
            competitions: await Promise.all(
              school.competitions
                .slice(0, MAX_ROWS)
                .map((competition) => inCompetition(school, competition))
            ),
          }
        : {}),
    };
  }

  async function inCompetition(
    school: OwnSchool,
    competition: OwnSchool["competitions"][number]
  ) {
    const { name, window, opensAt, closesAt, registration } = competition;
    const entry = registration
      ? await schoolEntry(ctx, school.id, registration.reference)
      : null;
    return {
      competition: name,
      registration: window.replaceAll("_", " "),
      opens: opensAt && momentInIndia(opensAt),
      closes: closesAt && momentInIndia(closesAt),
      schoolIsEntered: registration !== null,
      ...(registration && entry
        ? {
            page: offerOwnPage(
              desk,
              institutionRegistrationPath(registration.reference, school.id),
              helperWords("pages.students", { competition: name })
            ),
            studentsAdded: entry.students,
            studentsConfirmed: entry.confirmed,
            addingStudents: ENROLMENT[entry.enrolment],
            feesToPay: feesToPay(entry.fees),
            schoolRound: entry.round
              ? {
                  status: messages.schoolRound.status[entry.round.status],
                  entries: entry.round.entries,
                  stillMissing: entry.round.missing,
                }
              : "not started",
          }
        : {}),
    };
  }
}

const HELD = {
  guardian: "a parent or guardian has to confirm it first",
  consent: "a parent or guardian has to give consent first",
  unavailable: "this isn't open on the site yet",
} as const;

async function aboutTakingPart(desk: Desk) {
  const { ctx } = desk;
  const [registrations, entries, results] = await Promise.all([
    listMyRegistrations(ctx),
    listMyEntries(ctx),
    listMyResults(ctx),
  ]);
  // Children are told apart by a number, in the order of the list.
  const children = [
    ...new Set(registrations.flatMap(({ childId }) => childId ?? [])),
  ];
  const who = (row: { whose: "mine" | "child"; childId?: string | null }) =>
    row.whose === "mine"
      ? "themselves"
      : row.childId
        ? `their child ${children.indexOf(row.childId) + 1}`
        : "a child of theirs";
  return {
    page: offerPage(desk, APP_ROUTES.participant, helperWords("pages.entry")),
    registrations: registrations.slice(0, MAX_ROWS).map((row) => ({
      for: who(row),
      competition: row.competition.name,
      status: messages.registration.status[row.status],
      waitingBecause: row.heldFor && HELD[row.heldFor],
      feeToPay: row.amountDue && rupees(row.amountDue.amountMinor),
      canSendWorkNow: row.maySubmitEntry,
    })),
    entries: entries.slice(0, MAX_ROWS).map((row) => ({
      for: who(row),
      competition: row.competition.name,
      kind: row.discipline,
      status: messages.entries.status[row.status],
      stillBeingChecked: row.checking,
      sent: row.submittedAt && dayInIndia(row.submittedAt),
    })),
    results: results.slice(0, MAX_ROWS).map((row) => ({
      for: who(row),
      competition: row.competition.name,
      result: messages.results.outcomes[row.outcome],
      certificateReady: row.certificates.some(
        ({ downloadable }) => downloadable
      ),
    })),
  };
}

async function aboutTheRest(desk: Desk) {
  const { ctx } = desk;
  const [unread, volunteer, events, monthly] = await Promise.all([
    countUnread(ctx),
    myVolunteerApplication(ctx),
    listMyEventRegistrations(ctx),
    listMyRecurringDonations(ctx),
  ]);
  const now = ctx.clock.now();
  return {
    unreadMessages: unread,
    inboxPage: offerPage(
      desk,
      APP_ROUTES.accountInbox,
      helperWords("pages.inbox")
    ),
    isVolunteer: volunteer.isVolunteer,
    volunteerApplication: volunteer.application?.status ?? "none",
    comingEvents: events
      .filter(({ event }) => event.endsAt > now)
      .slice(0, MAX_ROWS)
      .map(({ status, position, event }) => ({
        event: plainLine(event.title, 120),
        starts: momentInIndia(event.startsAt),
        status: messages.events.registrationStatus[status],
        placeInWaitingList: position,
      })),
    monthlyDonations: monthly
      .slice(0, MAX_ROWS)
      .map(({ status }) => status.replaceAll("_", " ")),
    note: "One-off donations aren't listed here: a receipt can be asked for on /receipts/request.",
  };
}

const ABOUT = {
  school: aboutSchools,
  taking_part: aboutTakingPart,
  other: aboutTheRest,
};

export const myStatus = (desk: Desk) =>
  defineTool(desk, {
    description:
      "How far this person is on the site, from their own records. " +
      "school: their school's check, the competitions it can enter, students " +
      "added, fees to pay, the school round. taking_part: registrations, " +
      "entries and results of their own or of their children. other: unread " +
      "messages, volunteering, events, monthly donation. No names of " +
      "children are ever shown.",
    input: z.strictObject({
      about: z.enum(["school", "taking_part", "other"]),
    }),
    run: ({ about }) => ABOUT[about](desk),
  });
