// How a participant is named wherever their work is shown in public: the
// gallery, results, social media and auctions all ask here, so a minor is
// never shown with more than their guardian allowed. A minor is credited by
// first name and last initial; school, city and country are added only for
// the fields opted in to (country follows the city opt-in), and never on a
// minor's auction credit. Nothing is stored: the credit is worked out from
// the profile and the consents each time.
//
// Pure: loads under plain Node, relative imports only.

import {
  publicUseOf,
  type GuardianPurpose,
  type PublicUse,
} from "./guardian-purposes";

export type CreditPerson = {
  firstName: string;
  lastName: string;
  /** The whole stored name, when available, for adult credit. */
  fullName?: string;
  schoolName?: string | null;
  city?: string | null;
  /** ISO 3166-1 alpha-2 country code; follows the city consent rule. */
  country?: string | null;
  /**
   * Under 18 when the work was entered. Work made as a child keeps a
   * child's credit after the creator turns 18.
   */
  minor: boolean;
};

/** Everything a public page may show about who made the work. */
export type PublicCredit = {
  name: string;
  school?: string;
  city?: string;
  country?: string;
};

/**
 * The credit for one public use of this person's work, or null when the
 * consents don't allow that use (or there is no name to show).
 */
export function resolvePublicCredit(
  person: CreditPerson,
  use: PublicUse,
  given: ReadonlySet<GuardianPurpose>
): PublicCredit | null {
  const permission = publicUseOf(given, use, person);
  if (!permission.allowed) return null;
  const name = person.minor
    ? firstNameAndInitial(person.firstName, person.lastName)
    : tidy(person.fullName ?? `${person.firstName} ${person.lastName}`);
  if (!name) return null;
  const credit: PublicCredit = { name };
  const school = present(person.schoolName);
  if (school && permission.showSchool) credit.school = school;
  const city = present(person.city);
  if (city && permission.showCity) credit.city = city;
  const country = present(person.country);
  if (country && permission.showCity) credit.country = country;
  return credit;
}

/**
 * A profile keeps one full name: its first word is the first
 * name and its last word the surname. Middle names are left out of both,
 * so a minor's credit never shows more than first name and initial.
 */
export function nameParts(fullName: string): {
  firstName: string;
  lastName: string;
} {
  const words = tidy(fullName).split(" ").filter(Boolean);
  return {
    firstName: words[0] ?? "",
    lastName: words.length > 1 ? words[words.length - 1]! : "",
  };
}

const graphemes = new Intl.Segmenter("en-IN", { granularity: "grapheme" });
const LETTER = /\p{L}/u;

/** NFC, trimmed, with runs of white space as one space. */
function tidy(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ");
}

/**
 * The surname's first letter as the reader sees it: a whole grapheme, so a
 * Devanagari consonant keeps its vowel sign and an accent stays on its
 * letter. Punctuation before it is skipped.
 */
function initialOf(lastName: string): string | undefined {
  for (const { segment } of graphemes.segment(tidy(lastName))) {
    if (LETTER.test(segment)) return segment.toLocaleUpperCase("en-IN");
  }
  return undefined;
}

export function firstNameAndInitial(
  firstName: string,
  lastName: string
): string {
  const initial = initialOf(lastName);
  return [tidy(firstName), initial && `${initial}.`].filter(Boolean).join(" ");
}

function present(value: string | null | undefined): string | undefined {
  const tidied = value ? tidy(value) : "";
  return tidied || undefined;
}

const regionNames = new Intl.DisplayNames(["en-IN"], {
  type: "region",
  fallback: "none",
});

/** Formats an ISO 3166-1 alpha-2 country code (e.g. "IN" → "India") for display. */
export function formatCountryName(code: string): string {
  const tidied = tidy(code);
  const upper = tidied.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || upper === "ZZ") return tidied;
  return regionNames.of(upper) ?? upper;
}

/** Formats the optional school, city and country fields of a public credit. */
export function formatPublicCreditDetails(
  credit: Pick<PublicCredit, "school" | "city" | "country">
): string {
  const place = [
    credit.city,
    credit.country ? formatCountryName(credit.country) : undefined,
  ]
    .filter(Boolean)
    .join(", ");
  return [credit.school, place].filter(Boolean).join(" · ");
}

/** Formats a public credit as one line: name, then any opted-in school and place. */
export function formatPublicCredit(credit: PublicCredit): string {
  return [credit.name, formatPublicCreditDetails(credit)]
    .filter(Boolean)
    .join(" · ");
}
