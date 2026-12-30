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

const LINK =
  /\b(?:https?:\/\/|www\.)\S+|(?<![\w@.])(?:[a-z0-9-]+\.)+(?:com|org|net|in|co|gov|edu|info|xyz|io|me|shop|online|site|app|link|ly|page|club)\b(?:\/\S*)?/gi;
/** An email or a UPI address. */
const ADDRESS = /[\w.+-]+@[\w.-]*\w/g;
/**
 * Nine digits or more, in groups and on one line: a phone number. Never a
 * date, even when a digit follows it.
 */
const NUMBER =
  /(?!\p{Nd}{4}-\p{Nd}{2}-\p{Nd}{2}(?!\p{Nd}))\+?\p{Nd}(?:[^\S\n]?[().-]?[^\S\n]?\p{Nd}){8,}/gu;
/**
 * A short number someone is told to ring, such as 1962, in English, Hindi
 * or Hinglish. Only beside such words: years, fees and counts are as short.
 * Not the start of a longer number, which NUMBER has already looked at.
 */
const RING_THEN_NUMBER =
  /((?:\b(?:call|dial|ring|phone|helpline)\b|कॉल|फ़ोन|फोन|डायल|हेल्पलाइन)[\s:–-]*(?:(?:on|at|the|is|number|no\.?|helpline|नंबर|करें|करो|पर)[\s:–-]*){0,3})(\p{Nd}{3,8})(?![^\S\n]?[().-]?[^\S\n]?\p{Nd})/giu;
const NUMBER_THEN_RING =
  /(?<!\p{Nd}[^\S\n]?[().-]?[^\S\n]?)(\p{Nd}{3,8})(\s*(?:par|pe|ko|पर|को)\s*(?:call|phone|dial|ring|कॉल|फ़ोन|फोन|डायल))/giu;

/**
 * `text` without links, and without the emails, UPI addresses and phone
 * numbers that aren't in our own text. Says that something was left out:
 * a sentence with a silent hole misleads.
 */
export function withoutStrangeContacts(
  text: string,
  known: readonly string[],
  leftOut: LeftOut
): string {
  const ours = known.join("\n").toLowerCase();
  const ourNumbers = (ours.match(NUMBER) ?? []).map(numberIn);
  const ourShort = new Set(ours.match(/(?<!\d)\d{3,8}(?!\d)/g));
  const isOurs = (number: string) => ourShort.has(latinDigits(number));
  return text
    .replace(ADDRESS, (address) =>
      ours.includes(address.toLowerCase()) ? address : leftOut.contact
    )
    .replace(LINK, leftOut.link)
    .replace(NUMBER, (number) =>
      ourNumbers.includes(numberIn(number)) ? number : leftOut.contact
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
