import { connection, type NextRequest } from "next/server";

import { env } from "@/env";
import { APP_ROUTES } from "@/lib/app-routes";
import { signInNext } from "@/lib/sign-in-next";
import { as, currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";

import {
  googleSignInFailure,
  googleSignInRedirect,
  googleStateCookie,
  isGoogleSignInHost,
  newGoogleState,
} from "../../_lib/google-sign-in";

export async function GET(request: NextRequest) {
  await connection();
  const config = env();
  const next = signInNext(request.nextUrl.searchParams.get("next"));
  if (!isGoogleSignInHost(config.APP_ENV, config.APP_URL, request.headers)) {
    return googleSignInFailure("unavailable", next);
  }

  try {
    const actor = await currentActor();
    if (actor.kind !== "visitor") {
      return googleSignInRedirect(next ?? APP_ROUTES.dashboard);
    }

    const state = newGoogleState();
    const redirectUri = new URL("/sign-in/google/callback", config.APP_URL)
      .href;
    const result = await as(actor).startGoogleSignIn({ state, redirectUri });
    if (!result.ok) {
      return googleSignInFailure(
        result.error === "rate_limited" ? "rate_limited" : "unavailable",
        next
      );
    }

    const response = googleSignInRedirect(result.url);
    response.cookies.set({
      ...googleStateCookie(config.APP_ENV),
      value: `${state}:${next ?? ""}`,
    });
    return response;
  } catch (error) {
    console.error(`Google sign-in start failed: ${errorSummaryForLogs(error)}`);
    return googleSignInFailure("unavailable", next);
  }
}
