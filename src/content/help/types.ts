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
  | "competitionOpen"
  /** Our own emails go out; sign-in codes don't depend on this. */
  | "emails"
  /** A photo or a file can be sent. */
  | "uploads"
  /** A parent's paper form can be added. */
  | "consentUploads";

/** Whether each is open now (the `siteCapabilities` use case). */
export type SiteCapabilities = Readonly<Record<HelpNeed, boolean>>;

/** One line, or one that is only true while something is open. */
export type HelpText =
  | string
  | {
      needs: HelpNeed;
      open: string;
      /** Said instead, also when we can't tell. Without it, nothing is. */
      closed?: string;
    };

/** What `lines` say now. */
export function linesNow(
  lines: readonly HelpText[] | undefined,
  capabilities: SiteCapabilities | null
): string[] {
  return (lines ?? []).flatMap((line) => {
    if (typeof line === "string") return [line];
    return (capabilities?.[line.needs] ? line.open : line.closed) ?? [];
  });
}

/** Whether what `section` says depends on what is open. */
export const isChanging = ({ needs, intro, steps, notes }: HelpSection) =>
  Boolean(needs) ||
  [intro, steps, notes].some((lines) =>
    lines?.some((line) => typeof line !== "string")
  );

export type HelpSection = {
  /** Its anchor on /help, and its name to the helper. */
  id: string;
  title: string;
  /** The page it is about, as a route template. */
  route?: `/${string}`;
  /** One short paragraph each. */
  intro?: readonly HelpText[];
  /** What to do, in order, one action a step. */
  steps?: readonly HelpText[];
  /** Short facts and answers to what people ask next. */
  notes?: readonly HelpText[];
  needs?: readonly HelpNeed[];
  /** With `needs`: what to do instead while it isn't open. */
  closed?: string;
};
