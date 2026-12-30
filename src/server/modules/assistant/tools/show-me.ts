import { z } from "zod";

import {
  APP_ROUTES,
  institutionCompetitionsPath,
  institutionRegistrationPath,
} from "../../../../lib/app-routes";
import {
  GUIDE_TARGET_IDS,
  GUIDE_TARGETS,
  type GuideTargetId,
} from "../../../../lib/guide-targets";
import { slugHref } from "../../../../lib/routes";
import { listPublishedCompetitions } from "../../competitions/read-model";
import { listMyRegistrations } from "../../participants/list-my-registrations";
import { ownSchools, schoolEntry } from "../own-state";
import { helperWords } from "../words";
import { asVisitor, defineTool, offerPage, type Desk } from "./toolbox";

type Place = { href: string } | { instead: string };

/** What each control is for, as the model reads it. */
const MEANING: Record<GuideTargetId, string> = {
  "school.register": "a teacher begins to register a school",
  "school.send": "the last button of the school form, once it is filled in",
  "competition.enter": "enter a checked school for a competition",
  "student.add": "add one student",
  "student.import": "add many students from a sheet",
  "fees.open": "see a school's fees, or confirm a free competition",
  "entry.choose": "send your own work",
  "participant.register": "an adult enters a competition alone",
  "ngo.search": "find a vet, shelter or rescuer near a place",
  "ngo.register": "an NGO, shelter or rescuer asks to be listed",
  "menu.dashboard": "their own first page, with their next step",
};
const TARGETS = Object.entries(MEANING)
  .map(([id, meaning]) => `${id}: ${meaning}`)
  .join("; ");

const NO_SCHOOL =
  "They have no school on this site yet. The first step is to register it: use the target school.register.";
const BEING_CHECKED =
  "Our team is still checking their school. Nothing can be pressed yet; when it is done, a message is waiting in their Inbox.";

const schoolPage = (desk: Desk) =>
  offerPage(desk, APP_ROUTES.myInstitution, helperWords("pages.school"));

/** The school they act for, or what stands in the way. */
async function readySchool(desk: Desk) {
  const schools = await ownSchools(desk.ctx);
  if (schools.length === 0) return { instead: NO_SCHOOL };
  const ready = schools.find(
    ({ acts, status }) => acts && status === "verified"
  );
  if (ready) return { school: ready };
  return {
    instead: schools.some(({ status }) => status === "pending_verification")
      ? BEING_CHECKED
      : `Their school is refused or paused. The reason is on the page ${schoolPage(desk)}.`,
  };
}

/** The page of the competition their school is in, where `wanted` is true. */
async function studentsPage(
  desk: Desk,
  competition: string | undefined,
  wanted: "adding" | "fees"
): Promise<Place> {
  const found = await readySchool(desk);
  if (!found.school) return { instead: found.instead };
  const { school } = found;
  const entered = school.competitions.flatMap(({ slug, registration }) =>
    registration && (competition === undefined || slug === competition)
      ? [registration.reference]
      : []
  );
  if (entered.length === 0) {
    return {
      instead:
        "Their school isn't entered in that competition yet. That comes first: use the target competition.enter.",
    };
  }
  for (const reference of entered) {
    const entry = await schoolEntry(desk.ctx, school.id, reference);
    if (wanted === "adding" ? entry?.enrolment === "open" : entry?.fees) {
      return { href: institutionRegistrationPath(reference, school.id) };
    }
  }
  return {
    instead:
      wanted === "adding"
        ? "Students can't be added now: registration isn't open. Say when it opens or that it has closed (myStatus knows)."
        : "No student is waiting for a fee or to be confirmed.",
  };
}

async function place(
  desk: Desk,
  target: GuideTargetId,
  competition: string | undefined
): Promise<Place> {
  switch (target) {
    case "school.register":
    case "school.send": {
      const schools = await ownSchools(desk.ctx);
      return schools.some(({ status }) => status !== "rejected")
        ? {
            instead: `They already have a school on this site: look it up with myStatus. The page ${schoolPage(desk)} shows it.`,
          }
        : { href: GUIDE_TARGETS[target].route };
    }
    case "ngo.search":
    case "ngo.register":
    case "menu.dashboard":
      return { href: GUIDE_TARGETS[target].route };
    case "competition.enter": {
      const found = await readySchool(desk);
      if (!found.school) return { instead: found.instead };
      return found.school.competitions.some(
        ({ window, registration }) => window === "open" && !registration
      )
        ? { href: institutionCompetitionsPath(found.school.id) }
        : {
            instead:
              "There is no open competition left to enter: their school is in every open one, or none is open.",
          };
    }
    case "student.add":
    case "student.import":
      return desk.open.schoolStudents
        ? studentsPage(desk, competition, "adding")
        : { instead: "Adding students isn't open on this site yet." };
    case "fees.open":
      return studentsPage(desk, competition, "fees");
    case "entry.choose": {
      const mine = await listMyRegistrations(desk.ctx);
      return mine.some(({ maySubmitEntry }) => maySubmitEntry)
        ? { href: GUIDE_TARGETS[target].route }
        : {
            instead:
              "They have no confirmed registration, so there is no entry to send yet. School students' work is sent by their teacher.",
          };
    }
    case "participant.register": {
      const open = (
        await listPublishedCompetitions(asVisitor(desk.ctx))
      ).filter(
        ({ status, participation }) =>
          status === "registration_open" && participation !== "institutions"
      );
      const chosen = competition
        ? open.find(({ slug }) => slug === competition)
        : open[0];
      return chosen
        ? { href: slugHref("competition", chosen.slug) }
        : {
            instead:
              "No competition is open for people on their own right now. The page /competitions lists what is coming.",
          };
    }
  }
}

export const showMe = (desk: Desk) =>
  defineTool(desk, {
    description:
      'Puts a "Show me" card under your answer. Pressing it opens the right ' +
      "page and points at the button. It never presses anything. If there is " +
      "nothing to point at, it says what to tell the person instead.",
    input: z.strictObject({
      target: z.enum(GUIDE_TARGET_IDS).describe(TARGETS),
      competition: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .optional()
        .describe("A competition's slug, when there is more than one."),
    }),
    async run({ target, competition }) {
      const found = await place(desk, target, competition);
      if ("instead" in found) return { shown: false, instead: found.instead };
      const { cards } = desk.findings;
      if (!cards.some((card) => card.kind === "show")) {
        cards.push({ kind: "show", target, href: found.href });
      }
      return {
        shown: true,
        note: 'The card is under your answer. Tell them to press "Show me".',
      };
    },
  });
