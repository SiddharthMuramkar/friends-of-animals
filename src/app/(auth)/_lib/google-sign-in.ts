import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { productionSiteOrigin } from "@/lib/canonical-site";
import { ROUTES } from "@/lib/routes";
import { signInNext } from "@/lib/sign-in-next";
import type { AppEnv } from "@/lib/site";

const STATE_COOKIE = "foa_google_state";
const STATE = /^[A-Za-z0-9_-]{43}$/;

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
): { next: string | null } | null {
  const [expected, next] = cookie?.split(":") ?? [];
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
  return { next: signInNext(next) };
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
  error:
    | "unavailable"
    | "invalid_state"
    | "cancelled"
    | "provider_error"
    | "rate_limited"
    | "no_account",
  next: string | null = null
): NextResponse {
  const params = new URLSearchParams({ googleError: error });
  if (next) params.set("next", next);
  return googleSignInRedirect(`${ROUTES.signIn.path}?${params}`);
}
