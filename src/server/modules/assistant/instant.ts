// The questions answered at once, from our own records and copy: no model,
// no waiting and no cost, so they work when everything else is used up.

import type {
  HelperAnswer,
  HelperCard,
  InstantTopic,
} from "../../../lib/helper/protocol";
import { messages } from "../../../i18n/messages";
import {
  APP_ROUTES,
  institutionCompetitionsPath,
  institutionRegistrationPath,
} from "../../../lib/app-routes";
import { ROUTES, slugHref, type RouteId } from "../../../lib/routes";
import type { UseCaseContext } from "../../use-cases";
import { listPublishedCompetitions } from "../competitions/read-model";
import { listPublishedEvents } from "../events/admin";
import { isStart, nextStepsUseCases, type NextStep } from "../next-steps";
import { plainLine } from "./domain/untrusted";
import { ownSchools, schoolEntry, type OwnSchool } from "./own-state";
import { asVisitor } from "./tools/toolbox";
import { dayInIndia, helperWords, momentInIndia, rupees } from "./words";

type Draft = { lines: string[]; cards: HelperCard[] };

const pageCard = (href: string, label: string): HelperCard => ({
  kind: "page",
  href,
  label,
});

const publicPage = (id: RouteId): HelperCard =>
  pageCard(ROUTES[id].path, messages.nav.links[id]);

/** Pages that help whatever went wrong. */
export const helpPages = (): HelperCard[] => [
  publicPage("ngos"),
  publicPage("competitions"),
  publicPage("contact"),
];

const stepWords = ({ code }: NextStep) => messages.nextSteps.steps[code];

async function nextStep(ctx: UseCaseContext): Promise<Draft> {
  const [first, ...rest] = await nextStepsUseCases(ctx).myNextSteps();
  if (!first) {
    return {
      lines: [helperWords("instant.nextStep.none")],
      cards: [
        publicPage("competitions"),
        publicPage("ngos"),
        publicPage("events"),
      ],
    };
  }
  // Choices for someone new, not steps to take one after the other.
  if (isStart(first)) {
    return {
      lines: [helperWords("instant.nextStep.starts")],
      cards: [first, ...rest]
        .filter(isStart)
        .map((step) => pageCard(step.href, stepWords(step).title)),
    };
  }
  const { title, text } = stepWords(first);
  const more = rest
    .filter((step) => !isStart(step))
    .slice(0, 2)
    .map((step) => stepWords(step).title);
  return {
    lines: [
      helperWords("instant.nextStep.intro", { title }),
      text,
      first.dueAt
        ? helperWords("instant.nextStep.due", { date: dayInIndia(first.dueAt) })
        : "",
      first.waiting ? helperWords("instant.nextStep.waiting") : "",
      more.length > 0
        ? helperWords("instant.nextStep.more", { titles: more.join(", ") })
        : "",
    ],
    cards: [
      first.target
        ? { kind: "show", target: first.target, href: first.href }
        : pageCard(first.href, title),
    ],
  };
}

async function schoolStatus(ctx: UseCaseContext): Promise<Draft> {
  const schools = await ownSchools(ctx);
  if (schools.length === 0) {
    return {
      lines: [helperWords("instant.schoolStatus.none")],
      cards: [
        { kind: "show", target: "school.register", href: ROUTES.schools.path },
      ],
    };
  }
  const drafts = await Promise.all(
    schools.map((school) => oneSchool(ctx, school))
  );
  return {
    lines: drafts.flatMap(({ lines }) => lines),
    cards: drafts.flatMap(({ cards }) => cards),
  };
}

async function oneSchool(
  ctx: UseCaseContext,
  { id, name, status, acts, competitions }: OwnSchool
): Promise<Draft> {
  const words = (
    key: "pending_verification" | "verified" | "rejected" | "suspended"
  ) =>
    helperWords(`instant.schoolStatus.${key}`, {
      school: plainLine(name, 120),
    });
  const lines = [words(status)];
  const cards: HelperCard[] = [];
  if (status !== "verified" || !acts) {
    cards.push(pageCard(APP_ROUTES.myInstitution, helperWords("pages.school")));
    return { lines, cards };
  }
  const entered = competitions.filter(({ registration }) => registration);
  for (const competition of entered.slice(0, 2)) {
    const { registration, closesAt } = competition;
    if (!registration) continue;
    const entry = await schoolEntry(ctx, id, registration.reference);
    if (!entry) continue;
    lines.push(
      [
        helperWords("instant.schoolStatus.entered", {
          competition: competition.name,
          students: entry.students,
          confirmed: entry.confirmed,
        }),
        entry.fees
          ? helperWords(
              entry.fees.totalPaise > 0n
                ? "instant.schoolStatus.fees"
                : "instant.schoolStatus.free",
              {
                total: rupees(entry.fees.totalPaise),
                students: entry.fees.students,
              }
            )
          : "",
        entry.enrolment === "open" && closesAt
          ? helperWords("instant.schoolStatus.addUntil", {
              date: momentInIndia(closesAt),
            })
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
    cards.push(
      pageCard(
        institutionRegistrationPath(registration.reference, id),
        helperWords("pages.students", { competition: competition.name })
      )
    );
  }
  const next = competitions.find(
    ({ window, registration }) => window === "open" && !registration
  );
  if (next?.closesAt) {
    lines.push(
      helperWords("instant.schoolStatus.enter", {
        competition: next.name,
        date: momentInIndia(next.closesAt),
      })
    );
    cards.push({
      kind: "show",
      target: "competition.enter",
      href: institutionCompetitionsPath(id),
    });
  } else if (entered.length === 0) {
    lines.push(helperWords("instant.schoolStatus.nothingOpen"));
    cards.push(publicPage("competitions"));
  }
  return { lines, cards };
}

async function dates(ctx: UseCaseContext): Promise<Draft> {
  const visitor = asVisitor(ctx);
  const now = ctx.clock.now();
  const [listed, { items }, steps] = await Promise.all([
    listPublishedCompetitions(visitor),
    listPublishedEvents(visitor),
    nextStepsUseCases(ctx).myNextSteps(),
  ]);
  // Their own last dates first: a list of open competitions alone would
  // read as if those were all.
  const own = steps
    .filter(({ code }) => code !== "competition_closing")
    .flatMap((step) => (step.dueAt ? [{ ...step, dueAt: step.dueAt }] : []))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  const open = listed
    .filter(({ status }) => status !== "cancelled")
    .map(({ name, slug, keyDates }) => ({
      name,
      slug,
      keyDates: keyDates.filter(({ at }) => at > now),
    }))
    .filter(({ keyDates }) => keyDates.length > 0);
  const coming = open.slice(0, 2);
  const [event] = items.filter(({ startsAt }) => startsAt > now);
  return {
    lines: [
      own.length > 0
        ? [
            helperWords("instant.dates.own"),
            ...own.map(
              (step) =>
                `- ${helperWords("instant.dates.date", {
                  what: stepWords(step).title,
                  date: dayInIndia(step.dueAt),
                })}`
            ),
          ].join("\n")
        : "",
      ...(coming.length === 0 ? [helperWords("instant.dates.none")] : []),
      ...coming.map(({ name, keyDates }) =>
        [
          helperWords("instant.dates.title", { competition: name }),
          ...keyDates.map(
            ({ kind, at }) =>
              `- ${helperWords("instant.dates.date", {
                what: helperWords(`dateKind.${kind}`),
                date: momentInIndia(at),
              })}`
          ),
        ].join("\n")
      ),
      open.length > coming.length ? helperWords("instant.dates.more") : "",
      event
        ? helperWords("instant.dates.event", {
            title: plainLine(event.title, 120),
            date: momentInIndia(event.startsAt),
          })
        : "",
    ],
    cards: [
      ...own
        .slice(0, 2)
        .map((step) => pageCard(step.href, stepWords(step).title)),
      ...coming.map(({ name, slug }) =>
        pageCard(slugHref("competition", slug), name)
      ),
      ...(coming.length === 0 || open.length > coming.length
        ? [publicPage("competitions")]
        : []),
      ...(event
        ? [pageCard(slugHref("event", event.slug), plainLine(event.title, 80))]
        : []),
    ],
  };
}

const ANSWERS: Record<InstantTopic, (ctx: UseCaseContext) => Promise<Draft>> = {
  next_step: nextStep,
  school_status: schoolStatus,
  dates,
  hurt_animal: async () => ({
    lines: [helperWords("instant.hurtAnimal")],
    cards: [
      { kind: "emergency", topic: "hurt_animal" },
      { kind: "show", target: "ngo.search", href: ROUTES.ngos.path },
    ],
  }),
  which_model: async () => ({
    lines: [helperWords("instant.whichModel")],
    cards: [],
  }),
};

export async function instantAnswer(
  ctx: UseCaseContext,
  topic: InstantTopic
): Promise<HelperAnswer> {
  const { lines, cards } = await ANSWERS[topic](ctx);
  return { text: lines.filter(Boolean).join("\n\n"), lang: "en-IN", cards };
}
