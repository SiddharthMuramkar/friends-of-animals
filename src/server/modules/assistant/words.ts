// The helper's own fixed sentences and the site's names for things, so an
// answer uses the words people see on the page.

import { createFormatter, createTranslator } from "next-intl";

import { formats, LOCALE, TIME_ZONE } from "../../../i18n/formats";
import { messages } from "../../../i18n/messages";

export const helperWords = createTranslator({
  locale: LOCALE,
  timeZone: TIME_ZONE,
  formats,
  messages: { helperAnswers: messages.helperAnswers },
  namespace: "helperAnswers",
});

const format = createFormatter({
  locale: LOCALE,
  timeZone: TIME_ZONE,
  formats,
});

/** "5 January 2027" in India. */
export const dayInIndia = (at: Date) => format.dateTime(at, "long");

/** "5 January 2027 at 11:59 pm IST": a deadline. */
export const momentInIndia = (at: Date) => format.dateTime(at, "longDateTime");

export const rupees = (paise: bigint) =>
  paise === 0n
    ? messages.competitions.detail.free
    : format.number(Number(paise) / 100, "inr");
