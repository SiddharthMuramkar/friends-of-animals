// Pre-filling a new announcement draft from a competition's details and
// FOA's confirmed site facts. Pure, so staff edits on existing drafts are
// never overwritten and every field stays editable before saving.
//
// Loads under plain Node (the worker, seed scripts): relative imports only.

import { createFormatter, createTranslator } from "next-intl";

import adminCompetitions from "../../../../messages/en-IN/adminCompetitions.json";
import competitions from "../../../../messages/en-IN/competitions.json";
import contact from "../../../../messages/en-IN/contact.json";
import { formats, LOCALE, TIME_ZONE } from "../../../i18n/formats";
import {
  orderedKeyDates,
  type KeyDates,
} from "../competitions/domain/key-dates";
import {
  schoolsTakePart,
  type DigitalScope,
  type Participation,
  type PhysicalArtworkKind,
} from "../competitions/domain/vocabulary";
import {
  ANNOUNCEMENT_LIMITS,
  type AnnouncementContent,
} from "./domain/content";

export type AnnouncementPrefillSource = {
  theme: string | null;
  permittedMaterials: string | null;
  duration: string | null;
  rules: string | null;
  participation: Participation | null;
  digitalScope: DigitalScope;
  shortlistPerCategory: number;
  schoolPositions: number;
  physicalArtwork: PhysicalArtworkKind;
  physicalArtworkTopN: number | null;
  keyDates: KeyDates;
  helpContact: {
    email: string | null;
    phone: string | null;
  };
};

function refuseFallback(error: Error): never {
  throw error;
}

const entriesText = createTranslator({
  locale: LOCALE,
  messages: competitions,
  namespace: "competitions.detail.entries",
  onError: refuseFallback,
});

const physicalText = createTranslator({
  locale: LOCALE,
  messages: competitions,
  namespace: "competitions.detail.physical",
  onError: refuseFallback,
});

const keyDateText = createTranslator({
  locale: LOCALE,
  messages: adminCompetitions,
  namespace: "adminCompetitions.vocabulary.keyDate",
  onError: refuseFallback,
});

const contactText = createTranslator({
  locale: LOCALE,
  messages: contact,
  namespace: "contact.details",
  onError: refuseFallback,
});

const format = createFormatter({
  locale: LOCALE,
  formats,
  timeZone: TIME_ZONE,
});

function cleanText(
  value: string | null | undefined,
  max: number
): string | null {
  if (!value) return null;
  const cleaned = value.replace(/\r\n?/g, "\n").replaceAll("\0", "").trim();
  if (!cleaned) return null;
  return cleaned.length > max ? cleaned.slice(0, max).trimEnd() : cleaned;
}

function buildSubmissionSteps(
  source: AnnouncementPrefillSource
): string | null {
  const parts: string[] = [
    source.digitalScope === "shortlist_only"
      ? entriesText("shortlist")
      : entriesText("all"),
  ];
  if (source.participation && schoolsTakePart(source.participation)) {
    parts.push(
      entriesText("schools", {
        count: source.shortlistPerCategory,
        positions: source.schoolPositions,
      })
    );
  }
  const rules = cleanText(source.rules, ANNOUNCEMENT_LIMITS.submissionSteps);
  if (rules) parts.push(rules);
  return cleanText(parts.join("\n\n"), ANNOUNCEMENT_LIMITS.submissionSteps);
}

function buildPhysicalArtworkRequirements(
  source: AnnouncementPrefillSource
): string | null {
  const text =
    source.physicalArtwork === "not_required"
      ? physicalText("notRequired")
      : source.physicalArtwork === "top_n"
        ? physicalText("topN", { count: source.physicalArtworkTopN ?? 0 })
        : physicalText("allShortlisted");
  return cleanText(text, ANNOUNCEMENT_LIMITS.physicalArtworkRequirements);
}

function buildDeadlines(dates: KeyDates): string | null {
  const lines = orderedKeyDates(dates).map(
    ({ kind, at }) =>
      `${keyDateText(kind)}: ${format.dateTime(at, "longDateTime")}`
  );
  return cleanText(lines.join("\n"), ANNOUNCEMENT_LIMITS.deadlines);
}

function buildHelpContacts(
  helpContact: AnnouncementPrefillSource["helpContact"]
): string | null {
  const lines: string[] = [];
  const email = cleanText(helpContact.email, ANNOUNCEMENT_LIMITS.helpContacts);
  const phone = cleanText(helpContact.phone, ANNOUNCEMENT_LIMITS.helpContacts);
  if (email) lines.push(`${contactText("email")}: ${email}`);
  if (phone) lines.push(`${contactText("phone")}: ${phone}`);
  return cleanText(lines.join("\n"), ANNOUNCEMENT_LIMITS.helpContacts);
}

/** Pre-fills the 8 structured composer fields from a competition and site facts. */
export function prefillAnnouncementFromCompetition(
  source: AnnouncementPrefillSource
): AnnouncementContent {
  const orderedDates = orderedKeyDates(source.keyDates);
  return {
    subject: "",
    eventAt: orderedDates[0]?.at ?? null,
    confirmedTheme: cleanText(source.theme, ANNOUNCEMENT_LIMITS.confirmedTheme),
    permittedMaterials: cleanText(
      source.permittedMaterials,
      ANNOUNCEMENT_LIMITS.permittedMaterials
    ),
    duration: cleanText(source.duration, ANNOUNCEMENT_LIMITS.duration),
    submissionSteps: buildSubmissionSteps(source),
    physicalArtworkRequirements: buildPhysicalArtworkRequirements(source),
    deadlines: buildDeadlines(source.keyDates),
    helpContacts: buildHelpContacts(source.helpContact),
    message: null,
  };
}
