// Postgres-backed limits on email codes, wrong codes and Google sign-in.
//
// Fixed windows: each request adds one to each counter for its current
// window with an atomic upsert; a request that would pass any limit is
// rolled back, so refused requests don't count. Keys are HMACs, so the
// table holds no address, number or IP. An IP counts by its network
// (ipNetwork): one IPv6 connection holds a whole /64, and would otherwise
// get a fresh allowance per address.

import { createHmac } from "node:crypto";

import { and, eq, gt, gte, lt, sql } from "drizzle-orm";

import { ipNetwork } from "@/lib/ip-network";

import type { AppDb } from "../db/app-db";
import { otpRateLimit, type OtpRateLimitScope } from "../db/schema";
import type { CodeRequestLimits } from "./settings";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

type Allowance = { ok: true } | { ok: false; retryAfterSeconds: number };

class LimitReached extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("limit reached");
  }
}

function keyHash(secret: string, scope: OtpRateLimitScope, value: string) {
  return createHmac("sha256", secret)
    .update(`otp-rate-limit:${scope}:${value}`)
    .digest("base64url");
}

/** The fixed window of `windowMs` that `now` falls in. */
function windowAt(now: Date, windowMs: number) {
  const start = Math.floor(now.getTime() / windowMs) * windowMs;
  return {
    start: new Date(start),
    retryAfterSeconds: Math.ceil((start + windowMs - now.getTime()) / 1000),
  };
}

/** The email address a code goes to. */
export type CodeRecipient = { channel: "email"; key: string };

type Counter = {
  scope: OtpRateLimitScope;
  key: string;
  limit: number;
  windowMs: number;
};

type CodeAllowanceInput = {
  to: CodeRecipient;
  ip: string;
  now: Date;
  secret: string;
  /** CODE_REQUEST_LIMITS, or an environment's (codeRequestLimitsFor). */
  limits: CodeRequestLimits;
  /**
   * What the email is for. Guardian emails count against the address like
   * any other, but have their own allowance per network, so they and people
   * signing in can't use up each other's.
   */
  purpose?: "sign_in" | "guardian";
};

function countersFor({
  to,
  ip,
  limits,
  purpose,
}: Omit<CodeAllowanceInput, "now" | "secret">): Counter[] {
  const windowMs = limits.windowMinutes * MINUTE_MS;
  const counters: Counter[] = [
    {
      scope: to.channel,
      key: to.key,
      limit: limits.perRecipient,
      windowMs,
    },
    purpose === "guardian"
      ? {
          scope: "ip",
          key: `guardian-email:${ipNetwork(ip)}`,
          limit: limits.guardianPerIp,
          windowMs,
        }
      : {
          scope: "ip",
          key: ipNetwork(ip),
          limit: limits.perIp,
          windowMs,
        },
    {
      scope: "email_day",
      key: to.key,
      limit: limits.perRecipientPerDay,
      windowMs: DAY_MS,
    },
  ];
  return counters;
}

/**
 * Takes one code from the recipient's and the IP's allowance for this
 * window and from the recipient's allowance for the day; or reports when the last
 * of the full windows ends.
 */
export async function takeCodeAllowance(
  db: AppDb,
  { now, secret, ...input }: CodeAllowanceInput
): Promise<Allowance> {
  return takeAllowance(db, countersFor(input), now, secret);
}

/**
 * Commit the limiter transaction before contacting WorkOS. A provider outage
 * can return exactly this request's allowance without changing newer windows.
 */
export function reserveCodeAllowance(
  db: AppDb,
  { now, secret, ...input }: CodeAllowanceInput
) {
  return reserveAllowance(db, countersFor(input), now, secret);
}

/**
 * One guess at a code, taken before WorkOS checks it and refunded unless it
 * was wrong. The address counts with the network, so a stranger guessing
 * elsewhere can't lock its owner out.
 */
export async function reserveCodeGuess(
  db: AppDb,
  { to, ip, now, secret, limits }: Omit<CodeAllowanceInput, "purpose">
) {
  const network = ipNetwork(ip);
  const windowMs = limits.windowMinutes * MINUTE_MS;
  // Guesses for addresses that asked for no code count apart: made-up ones
  // must not stop the rest of a school from signing in.
  const [asked] = await db
    .select({ count: otpRateLimit.count })
    .from(otpRateLimit)
    .where(
      and(
        eq(otpRateLimit.scope, to.channel),
        eq(otpRateLimit.keyHash, keyHash(secret, to.channel, to.key)),
        gte(
          otpRateLimit.windowStart,
          new Date(windowAt(now, windowMs).start.getTime() - windowMs)
        ),
        gt(otpRateLimit.count, 0)
      )
    )
    .limit(1);
  return reserveAllowance(
    db,
    [
      {
        scope: "ip",
        key: `wrong-code:${network}:${to.key}`,
        limit: limits.wrongCodesPerRecipient,
        windowMs,
      },
      {
        scope: "ip",
        key: asked ? `wrong-code:${network}` : `wrong-code-unasked:${network}`,
        limit: limits.wrongCodesPerIp,
        windowMs,
      },
    ],
    now,
    secret
  );
}

/** A start and a callback each have their own per-network allowance. */
export function reserveGoogleSignInAllowance(
  db: AppDb,
  {
    phase,
    ip,
    now,
    secret,
    limits,
  }: Omit<CodeAllowanceInput, "to" | "purpose"> & {
    phase: "start" | "complete";
  }
) {
  return reserveAllowance(
    db,
    [
      {
        scope: "ip",
        key: `google-sign-in:${phase}:${ipNetwork(ip)}`,
        limit: limits.googlePerIp,
        windowMs: limits.windowMinutes * MINUTE_MS,
      },
    ],
    now,
    secret
  );
}

async function reserveAllowance(
  db: AppDb,
  counters: readonly Counter[],
  now: Date,
  secret: string
): Promise<
  { ok: true; refund: () => Promise<void> } | Extract<Allowance, { ok: false }>
> {
  const reservationTime = new Date(now);
  const result = await takeAllowance(db, counters, reservationTime, secret);
  if (!result.ok) return result;
  const held = counters.map(({ scope, key, windowMs }) => ({
    scope,
    hash: keyHash(secret, scope, key),
    start: windowAt(reservationTime, windowMs).start,
  }));
  let refunded: Promise<void> | undefined;
  return {
    ok: true,
    refund: () =>
      (refunded ??= db.transaction(async (tx) => {
        for (const { scope, hash, start } of held) {
          await tx
            .update(otpRateLimit)
            .set({ count: sql`${otpRateLimit.count} - 1` })
            .where(
              and(
                eq(otpRateLimit.scope, scope),
                eq(otpRateLimit.keyHash, hash),
                eq(otpRateLimit.windowStart, start),
                gt(otpRateLimit.count, 0)
              )
            );
        }
      })),
  };
}

/** Consent codes share hourly allowances per guardian contact and per IP. */
export function takeConsentLinkCodeAllowance(
  db: AppDb,
  {
    contactHash,
    ip,
    now,
    secret,
  }: { contactHash: string; ip: string; now: Date; secret: string }
): Promise<Allowance> {
  return takeAllowance(
    db,
    [
      {
        scope: "consent_link_contact",
        key: contactHash,
        limit: 5,
        windowMs: HOUR_MS,
      },
      {
        scope: "ip",
        key: `consent-link:${ipNetwork(ip)}`,
        limit: 10,
        windowMs: HOUR_MS,
      },
    ],
    now,
    secret
  );
}

async function takeAllowance(
  db: AppDb,
  counters: readonly Counter[],
  now: Date,
  secret: string
): Promise<Allowance> {
  try {
    await db.transaction(async (tx) => {
      // Check every counter: with two full, the visitor must wait for the
      // later one to reopen.
      let wait = 0;
      for (const { scope, key, limit, windowMs: length } of counters) {
        const window = windowAt(now, length);
        const [row] = await tx
          .insert(otpRateLimit)
          .values({
            scope,
            keyHash: keyHash(secret, scope, key),
            windowStart: window.start,
            count: 1,
          })
          .onConflictDoUpdate({
            target: [
              otpRateLimit.scope,
              otpRateLimit.keyHash,
              otpRateLimit.windowStart,
            ],
            set: { count: sql`${otpRateLimit.count} + 1` },
          })
          .returning({ count: otpRateLimit.count });
        if (!row || row.count > limit) {
          wait = Math.max(wait, window.retryAfterSeconds);
        }
      }
      if (wait > 0) throw new LimitReached(wait);
      // Windows that started over a day ago have ended: even a day's
      // window starts at most a day before now.
      await tx
        .delete(otpRateLimit)
        .where(lt(otpRateLimit.windowStart, new Date(now.getTime() - DAY_MS)));
    });
  } catch (error) {
    if (error instanceof LimitReached) {
      return { ok: false, retryAfterSeconds: error.retryAfterSeconds };
    }
    throw error;
  }
  return { ok: true };
}
