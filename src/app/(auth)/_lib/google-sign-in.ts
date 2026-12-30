import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { productionSiteOrigin } from "@/lib/canonical-site";
import { ROUTES } from "@/lib/routes";
import { signInNext } from "@/lib/sign-in-next";
import type { AppEnv } from "@/lib/site";

const STATE_COOKIE = "foa_google_state";
const STATE = /^[A-Za-z0-9_-]{43}$/;

export type GoogleAuthIntent = "sign-in" | "sign-up";

export type GoogleSignInErrorCode =
  | "unavailable"
  | "invalid_state"
  | "cancelled"
  | "provider_error"
  | "rate_limited"
  | "no_account"
  | "account_suspended"
  | "blocked"
  | "email_challenge"
  | "sms_challenge"
  | "signup_closed"
  | "signup_not_allowed";

export function parseGoogleIntent(
  value: string | null | undefined
): GoogleAuthIntent {
  return value === "sign-up" ? "sign-up" : "sign-in";
}

export function isGoogleSignInHost(
  appEnv: AppEnv,
  appUrl: string,
  headers: Headers
): boolean {
  const origin =
    appEnv === "production" ? productionSiteOrigin(appUrl) : appUrl;
  // Next standalone can use its internal listener when building nextUrl.
  return origin !== null && headers.get("host") === new URL(origin).host;
}

export function newGoogleState(): string {
  return randomBytes(32).toString("base64url");
}

export function encodeGoogleState(
  state: string,
  intent: GoogleAuthIntent,
  next: string | null
): string {
  return `${state}:${intent}:${next ?? ""}`;
}

export function googleStateCookie(appEnv: AppEnv) {
  const secure = appEnv === "production";
  return {
    name: secure ? `__Host-${STATE_COOKIE}` : STATE_COOKIE,
    httpOnly: true,
    maxAge: 10 * 60,
    path: "/",
    sameSite: "lax",
    secure,
  } as const;
}

export function matchGoogleState(
  cookie: string | undefined,
  states: string[]
): { intent: GoogleAuthIntent; next: string | null } | null {
  if (!cookie) return null;
  const sep = cookie.indexOf(":");
  if (sep < 0) return null;
  const expected = cookie.slice(0, sep);
  const rest = cookie.slice(sep + 1);
  const [received] = states;
  if (
    states.length !== 1 ||
    !received ||
    !expected ||
    !STATE.test(received) ||
    !STATE.test(expected) ||
    !timingSafeEqual(Buffer.from(received), Buffer.from(expected))
  ) {
    return null;
  }
  if (rest.startsWith("sign-in:")) {
    return {
      intent: "sign-in",
      next: signInNext(rest.slice("sign-in:".length)),
    };
  }
  if (rest.startsWith("sign-up:")) {
    return {
      intent: "sign-up",
      next: signInNext(rest.slice("sign-up:".length)),
    };
  }
  // Legacy cookie format `${state}:${next}` before sign-up intent existed.
  return { intent: "sign-in", next: signInNext(rest) };
}

export function googleSignInRedirect(location: string): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export function googleSignInFailure(
  error: GoogleSignInErrorCode,
  next: string | null = null,
  intent: GoogleAuthIntent = "sign-in"
): NextResponse {
  const params = new URLSearchParams({ googleError: error });
  if (next) params.set("next", next);
  const path = intent === "sign-up" ? ROUTES.signUp.path : ROUTES.signIn.path;
  return googleSignInRedirect(`${path}?${params}`);
}
