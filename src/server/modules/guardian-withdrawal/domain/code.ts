// The one-time code and verified session behind a no-account guardian
// withdrawal (#408). A guardian asks for a code to an email address; a new
// code replaces the last one. The right code, within 10 minutes and five
// tries, opens a 15-minute session in which the guardian sees and
// withdraws for the children recorded under that address.
//
// Pure: no database, no clock of its own.

import { createHmac, timingSafeEqual } from "node:crypto";

import { normaliseOneTimeCode } from "../../consent-links/domain/one-time-code";

const MINUTE_MS = 60 * 1000;

/** How long one emailed code works. */
export const CODE_TTL_MS = 10 * MINUTE_MS;
/** Wrong guesses allowed on one code before it stops working. */
export const CODE_MAX_ATTEMPTS = 5;
/** How long a verified guardian has to withdraw before verifying again. */
export const SESSION_TTL_MS = 15 * MINUTE_MS;

/** The parts of a code row its decisions depend on. */
export type CodeState = {
  codeHash: string | null;
  codeExpiresAt: Date | null;
  codeAttempts: number;
  expiresAt: Date;
};

export type VerifyDecision =
  | { ok: true }
  | { ok: false; reason: "no_code" | "code_expired" | "code_locked" }
  | { ok: false; reason: "wrong_code"; attemptsLeft: number };

const reached = (now: Date, instant: Date) =>
  now.getTime() >= instant.getTime();

/**
 * The outcome of entering a code. `matches` is ignored once the code is
 * spent, locked or expired, so no guess is ever checked late.
 */
export function decideVerify(
  row: CodeState | undefined,
  now: Date,
  matches: boolean
): VerifyDecision {
  if (!row || row.codeHash === null || row.codeExpiresAt === null) {
    return { ok: false, reason: "no_code" };
  }
  if (row.codeAttempts >= CODE_MAX_ATTEMPTS) {
    return { ok: false, reason: "code_locked" };
  }
  if (reached(now, row.codeExpiresAt) || reached(now, row.expiresAt)) {
    return { ok: false, reason: "code_expired" };
  }
  if (!matches) {
    return {
      ok: false,
      reason: "wrong_code",
      attemptsLeft: CODE_MAX_ATTEMPTS - row.codeAttempts - 1,
    };
  }
  return { ok: true };
}

/** The digest a code is stored as: HMAC-SHA-256 hex, scoped to the email. */
export function hashWithdrawalCode(
  secret: string,
  emailHash: string,
  code: string
): string {
  return createHmac("sha256", secret)
    .update(`guardian-withdrawal-code:${emailHash}\0${code}`)
    .digest("hex");
}

/** Whether `entered` is the code stored as `storedHash`, in constant time. */
export function withdrawalCodeMatches(
  secret: string,
  emailHash: string,
  entered: unknown,
  storedHash: string | null
): boolean {
  if (typeof entered !== "string" || entered.length > 64) return false;
  const code = normaliseOneTimeCode(entered);
  if (code === null || storedHash === null) return false;
  const expected = Buffer.from(storedHash, "hex");
  const actual = Buffer.from(
    hashWithdrawalCode(secret, emailHash, code),
    "hex"
  );
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
