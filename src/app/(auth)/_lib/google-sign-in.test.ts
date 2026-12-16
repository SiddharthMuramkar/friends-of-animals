import { describe, expect, it } from "vitest";

import {
  encodeGoogleState,
  googleSignInFailure,
  matchGoogleState,
  newGoogleState,
  parseGoogleIntent,
} from "./google-sign-in";

describe("Google OAuth state and routing helpers", () => {
  it("parses valid Google auth intents with a safe sign-in default", () => {
    expect(parseGoogleIntent("sign-up")).toBe("sign-up");
    expect(parseGoogleIntent("sign-in")).toBe("sign-in");
    expect(parseGoogleIntent(null)).toBe("sign-in");
    expect(parseGoogleIntent("other")).toBe("sign-in");
  });

  it("round-trips state, intent, and approved return paths", () => {
    const state = newGoogleState();
    const encoded = encodeGoogleState(
      state,
      "sign-up",
      "/events/compassion-day-2026"
    );

    expect(matchGoogleState(encoded, [state])).toEqual({
      intent: "sign-up",
      next: "/events/compassion-day-2026",
    });
    expect(
      matchGoogleState(
        encodeGoogleState(state, "sign-in", "/account/auctions"),
        [state]
      )
    ).toEqual({
      intent: "sign-in",
      next: "/account/auctions",
    });
    expect(
      matchGoogleState(encodeGoogleState(state, "sign-in", null), [state])
    ).toEqual({
      intent: "sign-in",
      next: null,
    });
    expect(
      matchGoogleState(
        encodeGoogleState(state, "sign-up", "https://evil.example/steal"),
        [state]
      )
    ).toEqual({
      intent: "sign-up",
      next: null,
    });
  });

  it("accepts the legacy cookie format without an intent segment", () => {
    const state = newGoogleState();
    expect(matchGoogleState(`${state}:/account/auctions`, [state])).toEqual({
      intent: "sign-in",
      next: "/account/auctions",
    });
    expect(matchGoogleState(`${state}:`, [state])).toEqual({
      intent: "sign-in",
      next: null,
    });
  });

  it("rejects missing, duplicate, malformed, or mismatched states", () => {
    const state = newGoogleState();
    const other = newGoogleState();
    const cookie = encodeGoogleState(state, "sign-in", "/account");

    expect(matchGoogleState(undefined, [state])).toBeNull();
    expect(matchGoogleState(state, [state])).toBeNull();
    expect(matchGoogleState(cookie, [])).toBeNull();
    expect(matchGoogleState(cookie, [state, state])).toBeNull();
    expect(matchGoogleState(cookie, [other])).toBeNull();
    expect(matchGoogleState("short:sign-in:", ["short"])).toBeNull();
  });

  it("redirects failures back to the originating auth page with safe query params", () => {
    const signInError = googleSignInFailure(
      "no_account",
      "/events/workshop",
      "sign-in"
    );
    expect(signInError.status).toBe(303);
    expect(signInError.headers.get("location")).toBe(
      "/sign-in?googleError=no_account&next=%2Fevents%2Fworkshop"
    );

    const signUpError = googleSignInFailure(
      "signup_not_allowed",
      "/events/workshop",
      "sign-up"
    );
    expect(signUpError.status).toBe(303);
    expect(signUpError.headers.get("location")).toBe(
      "/sign-up?googleError=signup_not_allowed&next=%2Fevents%2Fworkshop"
    );

    const closedError = googleSignInFailure("signup_closed", null, "sign-up");
    expect(closedError.headers.get("location")).toBe(
      "/sign-up?googleError=signup_closed"
    );
  });
});
