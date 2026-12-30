// Sign-in defaults. the runtime settings may override
// them later; until then they live here.

/** Email sign-in codes. */
export const SIGN_IN_CODE = {
  /** Digits in a code. */
  length: 6,
  /** How long a code works. */
  lifetimeMinutes: 10,
} as const;

/**
 * Limits on signing in. A whole school shares one address, so a class of
 * teachers signing in together must fit: each per-IP number below counts on
 * its own, and per email address stays low.
 */
export const CODE_REQUEST_LIMITS = {
  windowMinutes: 15,
  perRecipient: 5,
  /** Sign-in and sign-up codes. */
  perIp: 30,
  /** Google sign-ins started, and the same again completed. */
  googlePerIp: 100,
  /** Emails to a guardian: their own code, a teen's or a parent's link. */
  guardianPerIp: 20,
  /** Per email address per day (midnight to midnight UTC). */
  perRecipientPerDay: 20,
  /** Wrong codes for one email address from one network. */
  wrongCodesPerRecipient: 10,
  wrongCodesPerIp: 100,
} as const;

/**
 * The limits a code request counts against: CODE_REQUEST_LIMITS, or for a
 * local run the looser ones from codeRequestLimitsFor (deps).
 */
export type CodeRequestLimits = {
  readonly [K in keyof typeof CODE_REQUEST_LIMITS]: number;
};

/**
 * How long a session lasts from sign-in. It is absolute: using the site
 * doesn't extend it.
 */
export const SESSION_LIFETIME_DAYS = 30;

/**
 * A local run without FOA_AUTH_SECRET signs with this. It is public, so
 * it protects nothing; ci and production must set their own
 * (src/env.schema.ts refuses to start without it). Here rather than in
 * deps.ts so the seed script, which can't load "server-only", reads it too.
 */
export const DEVELOPMENT_AUTH_SECRET =
  "foa-development-secret-not-for-staging-or-production";
