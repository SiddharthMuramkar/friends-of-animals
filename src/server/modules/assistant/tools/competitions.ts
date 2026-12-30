import { z } from "zod";

import { messages } from "../../../../i18n/messages";
import { slugHref } from "../../../../lib/routes";
import {
  getPublishedCompetition,
  listPublishedCompetitions,
  type ListedCompetition,
} from "../../competitions/read-model";
import { plainLine } from "../domain/untrusted";
import { helperWords, momentInIndia, rupees } from "../words";
import { asVisitor, defineTool, offerPage, type Desk } from "./toolbox";

/** Open and coming ones first (the read model's order). */
const MAX_LISTED = 6;

/** Every fee is for one person, also when a school pays for many. */
const FEE_FOR = {
  institution: { who: "through a school or college", each: "each student" },
  individual: { who: "on your own", each: "one person" },
} as const;

const TAKING_PART = {
  institutions: "through a school or college only",
  individuals: "on your own only, aged 18 or over",
  both: "through a school or college, or on your own if 18 or over",
} as const;

function summaryOf(desk: Desk, competition: ListedCompetition) {
  return {
    slug: competition.slug,
    name: competition.name,
    page: offerPage(
      desk,
      slugHref("competition", competition.slug),
      competition.name
    ),
    status: messages.competitionStatus.inSentence[competition.status],
    theme: plainLine(competition.theme, 300),
    takingPart: TAKING_PART[competition.participation],
    kindsOfWork: competition.disciplines,
    ages: competition.ageGroups.map(
      ({ label, minAge, maxAge }) => `${label}: ${minAge} to ${maxAge}`
    ),
    dates: Object.fromEntries(
      competition.keyDates.map(({ kind, at }) => [
        helperWords(`dateKind.${kind}`),
        momentInIndia(at),
      ])
    ),
    fees: Object.fromEntries(
      competition.fees.map((fee) => [
        FEE_FOR[fee.route].who,
        fee.kind === "amount"
          ? `${rupees(fee.paise)} for ${FEE_FOR[fee.route].each}`
          : fee.kind === "free"
            ? "free"
            : "not decided yet",
      ])
    ),
  };
}

export const competitions = (desk: Desk) =>
  defineTool(desk, {
    description:
      "Competitions on this site: status, dates in India, ages, fees and who " +
      "can take part. Without a slug: the list. With a slug from the list: " +
      "also the rules, prizes and what judges look for.",
    input: z.strictObject({
      slug: z.string().trim().min(1).max(120).optional(),
    }),
    async run({ slug }) {
      const ctx = asVisitor(desk.ctx);
      if (slug === undefined) {
        const listed = await listPublishedCompetitions(ctx);
        return listed.length === 0
          ? { competitions: [], note: "There are none on the site now." }
          : {
              competitions: listed
                .slice(0, MAX_LISTED)
                .map((competition) => summaryOf(desk, competition)),
            };
      }
      const found = await getPublishedCompetition(ctx, { slug });
      if (!found) return { problem: "No competition has that slug." };
      return {
        ...summaryOf(desk, { ...found, fees: found.terms.fees }),
        whoCanEnter: found.eligibility && plainLine(found.eligibility, 500),
        agesCountedOn: found.ageCutoffDate,
        rules: plainLine(found.rules, 1500),
        materials: plainLine(found.permittedMaterials, 400),
        timeToMakeIt: plainLine(found.duration, 200),
        prizes: found.terms.awards.flatMap(({ bands }) =>
          bands.flatMap(({ band, prize }) =>
            prize ? [`${band}: ${plainLine(prize, 200)}`] : []
          )
        ),
        judgesLookFor: found.rubrics.map(({ discipline, criteria }) => ({
          discipline,
          criteria: criteria.map(({ label, weight }) => `${label} (${weight})`),
        })),
      };
    },
  });
