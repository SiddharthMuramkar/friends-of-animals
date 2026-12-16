// Phone numbers as people type them, read into one canonical form (E.164) so
// "+91 98765 43210", "098765 43210" and "9876543210" are one number: one
// contact number and one blind index.
//
// `parsePhoneNumber` accepts Indian mobile numbers only (for SMS / sign-in
// contact rules). `parseInternationalPhoneNumber` and
// `parsePhoneNumberForCountry` accept international E.164 contact numbers
// outside India.

/** A phone number in E.164 form, e.g. "+919876543210". */
export type E164Phone = string & { readonly __brand: "E164Phone" };

export type PhoneParseResult =
  | { ok: true; e164: E164Phone }
  | { ok: false; reason: "invalid" | "unsupported_country" };

const INVALID: PhoneParseResult = { ok: false, reason: "invalid" };

/** E.164: leading '+', country code starting 1-9, 7 to 15 digits total. */
const E164_DIGITS = /^\+[1-9]\d{6,14}$/;

/**
 * Reads a phone number as a person types it: spaces, dashes, dots and
 * brackets are ignored, and +91, 0091, 91 or a trunk 0 may lead.
 */
export function parsePhoneNumber(input: string): PhoneParseResult {
  let digits = input.replace(/[\s\-.()]/g, "");
  if (digits.startsWith("+")) digits = `00${digits.slice(1)}`;
  if (digits.startsWith("00") && !digits.startsWith("0091")) {
    // E.164 allows at most 15 digits after the country's leading digit.
    return /^00[1-9]\d{6,14}$/.test(digits)
      ? { ok: false, reason: "unsupported_country" }
      : INVALID;
  }
  const national = digits.startsWith("0091")
    ? digits.slice(4)
    : digits.length === 12 && digits.startsWith("91")
      ? digits.slice(2)
      : digits.length === 11 && digits.startsWith("0")
        ? digits.slice(1)
        : digits;
  // Indian mobile numbers are ten digits starting 6 to 9; landlines and
  // other services can't receive a text.
  if (!/^[6-9]\d{9}$/.test(national)) return INVALID;
  return { ok: true, e164: `+91${national}` as E164Phone };
}

/**
 * Reads an international E.164 contact number (`+<country code><number>`,
 * 7 to 15 digits total), normalizing spaces, hyphens, dots and balanced
 * parentheses without accepting malformed strings.
 */
export function parseInternationalPhoneNumber(input: string): PhoneParseResult {
  const trimmed = input.trim();
  if (!/^\+[1-9][\d\s\-.()]*\d$/.test(trimmed)) return INVALID;
  let inParens = false;
  let parenDigits = 0;
  for (let i = 1; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "(") {
      if (inParens) return INVALID;
      inParens = true;
      parenDigits = 0;
    } else if (ch === ")") {
      if (!inParens || parenDigits === 0) return INVALID;
      inParens = false;
    } else if (inParens && ch >= "0" && ch <= "9") {
      parenDigits++;
    }
  }
  if (inParens) return INVALID;
  if (/[-.]{2,}/.test(trimmed)) return INVALID;
  const normalized = trimmed.replace(/[\s().-]/g, "");
  if (!E164_DIGITS.test(normalized)) return INVALID;
  return { ok: true, e164: normalized as E164Phone };
}

/**
 * Reads a contact phone number for `country`: strict Indian mobile rules
 * when `country === "IN"`, and international E.164 otherwise.
 */
export function parsePhoneNumberForCountry(
  input: string,
  country: string
): PhoneParseResult {
  return country === "IN"
    ? parsePhoneNumber(input)
    : parseInternationalPhoneNumber(input);
}

/** A number as people read it: "+91 98765 43210" for India, E.164 otherwise. */
export function formatPhoneNumber(phone: E164Phone): string {
  if (phone.startsWith("+91") && phone.length === 13) {
    return `${phone.slice(0, 3)} ${phone.slice(3, 8)} ${phone.slice(8)}`;
  }
  return phone;
}
