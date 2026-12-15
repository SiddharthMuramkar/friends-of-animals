import { cookies } from "next/headers";
import { connection, type NextRequest } from "next/server";

import { env } from "@/env";
import { APP_ROUTES } from "@/lib/app-routes";
import { secondFactorPath } from "@/lib/second-factor-routes";
import { as, currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";

import {
  googleSignInFailure,
  googleSignInRedirect,
  googleStateCookie,
  isGoogleSignInHost,
  matchGoogleState,
} from "../../../_lib/google-sign-in";

export async function GET(request: NextRequest) {
  await connection();
  const config = env();
  if (!isGoogleSignInHost(config.APP_ENV, config.APP_URL, request.headers)) {
    return googleSignInFailure("unavailable");
  }

  const params = request.nextUrl.searchParams;
  const cookie = googleStateCookie(config.APP_ENV);
  const state = matchGoogleState(
    request.cookies.get(cookie.name)?.value,
    params.getAll("state")
  );
  try {
    const actor = await currentActor();
    if (actor.kind !== "visitor") {
      return googleSignInRedirect(state?.next ?? APP_ROUTES.dashboard);
    }

    const scope = as(actor);
    if (state) {
      // A stale or unrelated callback must leave a newer start's state alone.
      (await cookies()).set({ ...cookie, value: "", maxAge: 0 });
    }
    if (!(await scope.signInMethods()).google) {
      return googleSignInFailure("unavailable", state?.next);
    }
    if (!state) return googleSignInFailure("invalid_state");

    const codes = params.getAll("code");
    const [code] = codes;
    const errors = params.getAll("error");
    if (errors.length === 1 && errors[0] === "access_denied" && !codes.length) {
      return googleSignInFailure("cancelled", state.next);
    }
    if (errors.length || codes.length !== 1 || !code) {
      return googleSignInFailure("provider_error", state.next);
    }

    const result = await scope.completeGoogleSignIn({ code });
    if (!result.ok) {
      switch (result.error) {
        case "no_account":
        case "rate_limited":
          return googleSignInFailure(result.error, state.next);
        case "provider_unavailable":
          return googleSignInFailure("unavailable", state.next);
        default:
          return googleSignInFailure("provider_error", state.next);
      }
    }

    const next = state.next ?? APP_ROUTES.dashboard;
    const access = await as({
      kind: "user",
      userId: result.userId,
      sessionId: result.sessionId,
      meta: actor.meta,
    })
      .staffAccess()
      .catch((error) => {
        console.error(
          `Google sign-in staff check failed: ${errorSummaryForLogs(error)}`
        );
        return null;
      });
    const prompt =
      access?.ok === false ? secondFactorPath(access.code, next) : null;
    return googleSignInRedirect(prompt ?? next);
  } catch (error) {
    console.error(
      `Google sign-in callback failed: ${errorSummaryForLogs(error)}`
    );
    return googleSignInFailure("unavailable", state?.next);
  }
}
