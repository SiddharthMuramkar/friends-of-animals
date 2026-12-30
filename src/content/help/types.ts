// The shape of the site guide: the text of /help, and what the helper knows.
//
// A button or page is named by its message key in double square brackets,
// e.g. "Press [[schools.register.action]]". The text shown is the live copy,
// so the guide can't name a button that was renamed; a test refuses a key
// that no longer exists.

/** Something that must be open for a section to be true. */
export type HelpNeed =
  | "signUp"
  | "schoolStudents"
  | "childAccounts"
  | "donations"
  | "monthlyDonations"
  | "volunteering"
  | "clubs"
  | "auctions"
  | "contactForm"
  | "competitionOpen";

/** Whether each is open now (the `siteCapabilities` use case). */
export type SiteCapabilities = Readonly<Record<HelpNeed, boolean>>;

export type HelpSection = {
  /** Its anchor on /help, and its name to the helper. */
  id: string;
  title: string;
  /** The page it is about, as a route template. */
  route?: `/${string}`;
  /** One short paragraph each. */
  intro?: readonly string[];
  /** What to do, in order, one action a step. */
  steps?: readonly string[];
  /** Short facts and answers to what people ask next. */
  notes?: readonly string[];
  needs?: readonly HelpNeed[];
  /** With `needs`: what to do instead while it isn't open. */
  closed?: string;
};
