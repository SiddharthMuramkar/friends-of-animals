import { z } from "zod";

import {
  ANIMAL_HELPLINES,
  type AnimalHelpline,
} from "../../../../content/awareness/helplines";
import {
  EMERGENCY_CARDS,
  type HelpLine,
} from "../../../../content/help/emergency";
import { messages } from "../../../../i18n/messages";
import { publicListingPath } from "../../../../lib/app-routes";
import { EMERGENCY_TOPICS } from "../../../../lib/helper/protocol";
import { ROUTES } from "../../../../lib/routes";
import { INDIAN_STATES, type IndianState } from "../../adoption/domain/details";
import {
  DIRECTORY_SERVICES,
  isIndividualListing,
} from "../../directory/domain/catalogue";
import { RADIUS_OPTIONS_KM } from "../../directory/domain/search-input";
import { searchListings, type SearchResult } from "../../directory/search";
import { strangersLine } from "../domain/untrusted";
import { helperWords } from "../words";
import { asVisitor, defineTool, offerPage, type Desk } from "./toolbox";

const MAX_LISTED = 6;
const PIN_CODE = /^[1-9]\d{5}$/;

const ELSEWHERE =
  "Nobody on our list matches. Say so. Give the helpline below if it takes " +
  "that animal. If you can search the web, search now for an animal rescue " +
  "or a vet in that town, name one or two and show the source. If not, " +
  "suggest a bigger town nearby, a government animal hospital or a local vet.";

const STATES = INDIAN_STATES.map(({ key }) => key) as [
  IndianState,
  ...IndianState[],
];

const TAKES: Record<AnimalHelpline["animals"], string> = {
  any: "any animal",
  farm: "farm animals only",
  wild: "wild animals and birds",
};

/** The government lines of a State, from our own hurt-animal page. */
function helplinesOf(desk: Desk, state: IndianState | undefined) {
  if (!state) return [];
  const lines = ANIMAL_HELPLINES.filter((line) => line.state === state).map(
    ({ name, number, hours, place, animals }) => ({
      name: place ? `${name} (${place})` : name,
      number,
      hours: hours ?? "hours not given",
      takes: TAKES[animals],
    })
  );
  desk.findings.known.push(...lines.map(({ number }) => number));
  return lines;
}

function listed(desk: Desk, { listing, distance }: SearchResult) {
  const kind = messages.directory.type[listing.type];
  const city = strangersLine(listing.city, 60);
  // One person's own name stays on their page.
  const name = isIndividualListing(listing.type)
    ? null
    : strangersLine(listing.name, 80);
  return {
    name: name ?? kind,
    kind,
    city,
    state: listing.state,
    away: distance && `about ${distance.km} km`,
    helpsWith: listing.services.map(
      (service) => messages.directory.services[service]
    ),
    page: offerPage(
      desk,
      publicListingPath(listing.slug),
      name
        ? helperWords("pages.listing", { name, city })
        : helperWords("pages.person", { kind, city })
    ),
  };
}

export const findAnimalHelp = (desk: Desk) =>
  defineTool(desk, {
    description:
      "Rescuers, shelters and vets on this site's checked list, near a town " +
      "or a 6-digit PIN code, and the State government's animal helplines. " +
      "The rescuers' phone numbers are on their pages, never in this answer: " +
      "give the page. You may give a helpline's number.",
    input: z.strictObject({
      place: z
        .string()
        .trim()
        .min(2)
        .max(60)
        .describe("A 6-digit PIN code, or a town, district or state."),
      state: z
        .enum(STATES)
        .optional()
        .describe("The State or Union Territory it is in. Always give it."),
      service: z.enum(DIRECTORY_SERVICES).optional(),
      withinKm: z
        .literal(RADIUS_OPTIONS_KM)
        .optional()
        .describe("With a PIN code only. 25 when left out."),
    }),
    async run({ place, state, service, withinKm }) {
      const pin = place.replace(/\s/g, "");
      const byPin = PIN_CODE.test(pin);
      const found = await searchListings(asVisitor(desk.ctx), {
        ...(byPin ? { pin, radius: String(withinKm ?? 25) } : { q: place }),
        ...(service ? { service } : {}),
      });
      const helplines = helplinesOf(desk, state);
      if (!found.ok) {
        return {
          found: [],
          helplines,
          note:
            found.error === "unknown_pin_code"
              ? "We don't know this PIN code. Try again with the name of the town or district."
              : "Not a place we can search. Ask for a town or a PIN code.",
        };
      }
      return {
        searchPage: ROUTES.ngos.path,
        found: found.results
          .slice(0, MAX_LISTED)
          .map((result) => listed(desk, result)),
        helplines,
        note:
          found.results.length === 0
            ? ELSEWHERE
            : "Friends of Animals checked these, but can't promise who answers. Names were written by the organisations.",
      };
    },
  });

const sayLine = ({ name, number, hours }: HelpLine) =>
  `${name}: ${number}${hours ? ` (${hours})` : ""}`;

export const showHelpCard = (desk: Desk) =>
  defineTool(desk, {
    description:
      "Shows a card with the safe first steps and the numbers to call. Use it " +
      "at once for any danger to a person or an animal.",
    input: z.strictObject({ topic: z.enum(EMERGENCY_TOPICS) }),
    async run({ topic }) {
      const { cards, known } = desk.findings;
      if (
        !cards.some((card) => card.kind === "emergency" && card.topic === topic)
      ) {
        cards.push({ kind: "emergency", topic });
      }
      const { title, steps, lines } = EMERGENCY_CARDS[topic];
      const numbers = lines.map(sayLine);
      known.push(...numbers);
      return {
        shown: true,
        title,
        steps,
        numbers,
        note: "The person sees this card with your answer. Don't repeat all of it.",
      };
    },
  });
