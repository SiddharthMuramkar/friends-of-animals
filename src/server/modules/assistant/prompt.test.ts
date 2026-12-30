import { describe, expect, it } from "vitest";

import { HELP_GUIDE } from "@/content/help/guide";
import type { HelpSection, SiteCapabilities } from "@/content/help/types";
import { messages } from "@/i18n/messages";

import { FIRST_PROMPT_TOKENS } from "./domain/money";
import { renderGuide, withLiveCopy } from "./guide";
import { describeSituation, instructionsFor, type Situation } from "./prompt";

const CLOSED: SiteCapabilities = {
  signUp: false,
  schoolStudents: false,
  childAccounts: false,
  donations: false,
  monthlyDonations: false,
  volunteering: false,
  clubs: false,
  auctions: false,
  contactForm: false,
  competitionOpen: false,
  emails: false,
  uploads: false,
  consentUploads: false,
};
const OPEN = Object.fromEntries(
  Object.keys(CLOSED).map((need) => [need, true])
) as SiteCapabilities;

const GUIDE: HelpSection[] = [
  {
    id: "find-help",
    title: "Find help for an animal",
    route: "/ngos",
    intro: ["We keep a list."],
    steps: ["Open [[nav.links.ngos]].", "Type your town."],
    notes: ["It is free."],
  },
  {
    id: "give",
    title: "Give money",
    route: "/donate",
    steps: ["Press [[nav.links.donate]]."],
    needs: ["donations"],
    closed: "Giving isn't open yet. Write to us on [[nav.links.contact]].",
  },
];

describe("the guide", () => {
  it("names buttons with their live words", () => {
    expect(renderGuide(GUIDE, OPEN)).toBe(
      `## Find help for an animal (page: /ngos)
We keep a list.
1. Open ${messages.nav.links.ngos}.
2. Type your town.
- It is free.

## Give money (page: /donate)
1. Press ${messages.nav.links.donate}.`
    );
  });

  it("tells what to do instead of steps that can't be taken", () => {
    const guide = renderGuide(GUIDE, CLOSED);
    expect(guide).toContain("## Give money (page: /donate): NOT OPEN NOW");
    expect(guide).toContain("Giving isn't open yet.");
    expect(guide).not.toContain(`Press ${messages.nav.links.donate}`);
  });

  it("refuses a name that no longer exists", () => {
    expect(() => withLiveCopy("Press [[nav.links.gone]]")).toThrow(
      "No copy at nav.links.gone"
    );
    expect(() => withLiveCopy("Press [[nav.links]]")).toThrow("No copy");
  });

  it.each([
    ["everything is open", OPEN],
    ["nothing is open", CLOSED],
  ])("reads the real guide whole when %s", (_, open) => {
    const instructions = instructionsFor(open, HELP_GUIDE);
    expect(instructions).not.toMatch(/\[\[|\]\]/);
    // English is about four letters a token; the tools and a full
    // conversation need the rest of the first prompt.
    expect(instructions.length / 4).toBeLessThan(FIRST_PROMPT_TOKENS / 2);
  });
});

describe("the instructions", () => {
  it("say which model answers, and stay the same from one question to the next", () => {
    const instructions = instructionsFor(OPEN, GUIDE);
    expect(instructions).toContain("Kimi K3.1 Pro");
    expect(instructions).toContain("max effort");
    expect(instructionsFor(OPEN, GUIDE)).toBe(instructions);
  });
});

describe("what is true for this person now", () => {
  const situation: Situation = {
    now: new Date("2027-01-31T19:00:00Z"),
    page: "/institution/registrations/[ref]",
    roles: ["institution_admin"],
    open: { ...CLOSED, signUp: true },
    nextSteps: [
      {
        code: "register_school",
        href: "/institution/registrations/PAWS27-I-Q2W9R",
        waiting: false,
        count: 3,
        dueAt: new Date("2027-02-20T12:30:00Z"),
      },
    ],
    canSearchWeb: false,
    contact: { email: null, phone: null },
  };

  it("says so in plain lines, with no reference in them", () => {
    expect(describeSituation(situation)).toBe(`<now>
Today in India: Monday, 1 February 2027
They are on the page: /institution/registrations/[ref]
They are signed in.
Their roles: institution_admin
Open now: making an account
Not open now: adding school students, children's own accounts, donations, monthly donations, volunteer applications, clubs, auctions, the contact form, registration for a competition, emails from us, apart from sign-in codes, sending photos and files, adding a parent's paper form
Waiting for them on the site: register_school, 3 of them, by 20 February 2027 (page: /institution/registrations/[ref])
Friends of Animals' contact: none published yet
You can't search the web now. If they need that, say so.
</now>`);
  });
});
