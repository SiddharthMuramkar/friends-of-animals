// Sign-in defaults from #55 (HR-19). #62's runtime settings may override
// them later; until then they live here.

/** Email sign-in codes. */
export const SIGN_IN_CODE = {
  /** Digits in a code. */
  length: 6,
  /** How long a code works. */
  lifetimeMinutes: 10,
  /** Wrong guesses a code survives; the next try is refused. */
  attempts: 5,
} as const;

/** Limits on email sign-in codes. */
export const CODE_REQUEST_LIMITS = {
  windowMinutes: 15,
  perRecipient: 5,
  perIp: 20,
  /** Per email address per day (midnight to midnight UTC). */
  perRecipientPerDay: 20,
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
 * A local run without BETTER_AUTH_SECRET signs with this. It is public, so
 * it protects nothing; ci and production must set their own
 * (src/env.schema.ts refuses to start without it). Here rather than in
 * deps.ts so the seed script, which can't load "server-only", reads it too.
 */
export const DEVELOPMENT_AUTH_SECRET =
  "foa-development-secret-not-for-staging-or-production";
