// Text from outside our own code, on its way to the model or the web.

/** Addresses, numbers and dates that could tell a stranger who someone is. */
const PRIVATE = [
  // Emails and UPI addresses.
  /[\w.+-]+@[\w.-]*\w/g,
  // A date of birth.
  /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g,
  // Phone, Aadhaar and card numbers, in one run or in groups. A PIN code
  // or a year stays: people search near a place and for a year.
  /\+?\d(?:[\s().-]{0,2}\d){8,}/g,
  /\d{7,}/g,
];

/** The zero of each script whose digits people in India type. */
const ZEROS = [
  0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66,
  0xff10,
];

/** `text` with the digits of every Indian script as 0 to 9. */
export function latinDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    const zero = ZEROS.findLast((start) => start <= code) ?? 0;
    return code - zero < 10 ? String(code - zero) : digit;
  });
}

/** What may be sent to a web search: the subject, never who asked. */
export function publicQuery(query: string): string {
  return PRIVATE.reduce(
    (text, pattern) => text.replace(pattern, " "),
    latinDigits(query)
  )
    .replace(/\s+/g, " ")
    .trim();
}

/** Characters nobody sees, which can carry hidden instructions. */
const UNSEEN =
  /[\p{Cc}\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]+/gu;

/** `text` without them. Lines and tabs stay. */
export const seen = (text: string): string =>
  text.replace(UNSEEN, (run) => run.replace(/[^\n\t]/g, ""));

/** One line of someone else's text, bounded, with nothing hidden in it. */
export function plainLine(text: string, limit: number): string {
  const line = text.replace(UNSEEN, " ").replace(/\s+/g, " ").trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

export type LeftOut = { link: string; contact: string };

/** A phone number however it is written: +91, a leading 0 or neither. */
const numberIn = (text: string) =>
  latinDigits(text)
    .replace(/\D/g, "")
    .replace(/^0+/, "")
    .replace(/^91(?=\d{10}$)/, "");

/**
 * Anything that could be opened: a scheme, "www.", an IP address, or words
 * joined by dots that end like a site's name. Endings aren't listed: there
 * are too many. FILE and SENTENCE say what is no link after all.
 */
const LINK =
  /(?<![\p{L}\p{N}])(?:[a-z][a-z\d+.-]{1,20}:\/\/\S+|www\.\S+|(?:\d{1,3}\.){3}\d{1,3}(?!\d)(?:[/:]\S*)?)|(?<![\p{L}\p{M}\p{N}_@.-])(?:[\p{L}\p{M}\p{N}-]+\.)+([a-z]{2,}|भारत)(?![\p{L}\p{N}])(?:[/:?#]\S*)?/giu;
/** The endings of files people make here. */
const FILE = /^(?:csv|xlsx?|pdf|docx?|jpe?g|png|webp|mp[34])$/i;
/** A full stop or a list number with no space after it: "Wait.Then press". */
const SENTENCE = /^(?:[^.]+\.[A-Z][a-z]*|\d{1,2}\.[a-z]+)$/;
/** Words that are also the ends of sites, so they could be either. */
const SITE_WORD =
  /^(?:app|art|biz|blog|cam|cc|click|club|co|com|dev|edu|fun|gov|in|info|io|life|link|live|me|mobi|net|news|one|online|org|page|pay|pro|shop|site|space|store|support|tech|to|today|top|us|website|work|world|xyz)$/i;
/** An email or a UPI address. */
const ADDRESS =
  /(?<![\w.+-])[\w.+-]+(?:[^\S\n]?[@＠][^\S\n]?(?=[a-z])[\w.-]*\w|[@＠][\w.-]*\w)/gi;

/** What people put between the digits of one number, on one line. */
const GAP = String.raw`(?:[^\S\n]|,(?!\s)|[\p{Pd}().\/_*~|·•−\u200C\u200D\uFE0E\uFE0F\u20E3]){0,4}`;
/** A day of our time, written in numbers. */
const DATE = String.raw`(?<!\p{Nd})(?:(?:19|20)\d\d([./-])(?:0?[1-9]|1[0-2])\1(?:[12]\d|3[01]|0?[1-9])|(?:[12]\d|3[01]|0?[1-9])([./-])(?:0?[1-9]|1[0-2])\2(?:19|20)\d\d)(?!\p{Nd})`;
/** Nine digits or more with nothing but gaps between them: a phone number. */
const DATE_OR_NUMBER = new RegExp(
  String.raw`${DATE}|\+?\p{Nd}(?:${GAP}\p{Nd}){8,}`,
  "gu"
);
const NUMBER = new RegExp(String.raw`\+?\p{Nd}(?:${GAP}\p{Nd}){8,}`, "gu");

const isYear = (group: string) => /^(?:19|20)\d\d$/.test(group);

/**
 * A short number someone is told to ring, such as 1962, in English, Hindi
 * or Hinglish. Only beside such words: years, fees and counts are as short.
 * Not the start of a longer number, which NUMBER has already looked at.
 */
const RING_THEN_NUMBER =
  /((?:\b(?:call|dial|ring|phone|helpline)\b|कॉल|फ़ोन|फोन|डायल|हेल्पलाइन)[\s:–-]*(?:(?:on|at|the|is|number|no\.?|helpline|नंबर|करें|करो|पर)[\s:–-]*){0,3})(\p{Nd}{3,8})(?![^\S\n]?[().\p{Pd}]?[^\S\n]?\p{Nd})/giu;
const NUMBER_THEN_RING =
  /(?<!\p{Nd}[^\S\n]?[().\p{Pd}]?[^\S\n]?)(\p{Nd}{3,8})(\s*(?:par|pe|ko|पर|को)\s*(?:call|phone|dial|ring|कॉल|फ़ोन|फोन|डायल))/giu;

/** A link as it is compared: without its scheme or what follows it. */
const linkIn = (link: string) =>
  link
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/.,:;!?)'"”’]+$/, "");

/**
 * `text` without the links, emails, UPI addresses and phone numbers that
 * aren't in our own text. Says that something was left out:
 * a sentence with a silent hole misleads.
 */
export function withoutStrangeContacts(
  text: string,
  known: readonly string[],
  leftOut: LeftOut
): string {
  const ours = known.join("\n").toLowerCase();
  const ourNumbers = (ours.match(NUMBER) ?? []).map(numberIn);
  const ourLinks = new Set((ours.match(LINK) ?? []).map(linkIn));
  const ourShort = new Set(ours.match(/(?<!\d)\d{3,8}(?!\d)/g));
  const isOurs = (number: string) => ourShort.has(latinDigits(number));
  /** Ours, or several of ours in a row, or years. */
  const areOurs = (number: string) => {
    const rest = ourNumbers.reduce(
      (left, known) => left.replaceAll(known, ""),
      numberIn(number)
    );
    return (
      /^(?:0|91)*$/.test(rest) ||
      ourShort.has(rest) ||
      (latinDigits(number).match(/\d+/g) ?? []).every(
        (group) => ourShort.has(group) || isYear(group)
      )
    );
  };
  return text
    .replace(ADDRESS, (address) =>
      ours.includes(address.toLowerCase()) ? address : leftOut.contact
    )
    .replace(LINK, (link, ending = "") =>
      ourLinks.has(linkIn(link)) ||
      (link.endsWith(ending) &&
        (FILE.test(ending) || (SENTENCE.test(link) && !SITE_WORD.test(ending))))
        ? link
        : leftOut.link
    )
    .replace(DATE_OR_NUMBER, (found, yearFirst?: string, dayFirst?: string) =>
      yearFirst || dayFirst || areOurs(found) ? found : leftOut.contact
    )
    .replace(RING_THEN_NUMBER, (whole, ring: string, number: string) =>
      isOurs(number) ? whole : ring + leftOut.contact
    )
    .replace(NUMBER_THEN_RING, (whole, number: string, ring: string) =>
      isOurs(number) ? whole : leftOut.contact + ring
    );
}

/** A stranger's line without links or anyone's contacts in it. */
export const strangersLine = (text: string, limit: number): string =>
  withoutStrangeContacts(plainLine(text, limit), [], {
    link: "…",
    contact: "…",
  });
