import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { readWorkosInvitation } from "./workos-invitation-cookie";
import { workosInvitationResponse } from "./workos-invitation-response";

const token = "test-invitation-token-contained";
const config = {
  appEnv: "production" as const,
  siteUrl: "https://friendsofanimals.dev",
  now: new Date("2027-01-15T04:30:00Z"),
  secret: "test-only-invitation-cookie-secret",
};
const COOKIE = "__Host-foa_workos_invite";

describe("WorkOS invitation landing", () => {
  function land(url: string) {
    return workosInvitationResponse(new NextRequest(url), config);
  }

  it("redirects on the same origin, stripping the token into a short-lived secure cookie", () => {
    const response = land(
      `${config.siteUrl}/sign-up/invitation?invitation_token=${token}&next=https://other.example.test`
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/sign-up");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const cookie = response.cookies.get(COOKIE);
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 900,
    });
    expect(readWorkosInvitation(cookie?.value, config.now, config.secret)).toBe(
      token
    );
    const expired = new Date(config.now.getTime() + 900_000);
    expect(
      readWorkosInvitation(cookie?.value, expired, config.secret)
    ).toBeUndefined();
    expect(
      readWorkosInvitation(
        cookie?.value.replace(token, token + "-changed"),
        config.now,
        config.secret
      )
    ).toBeUndefined();
  });

  it("gives the same redirect without issuing a cookie for foreign origins or invalid tokens", () => {
    for (const url of [
      `https://other.example.test/sign-up/invitation?invitation_token=${token}`,
      `${config.siteUrl}/sign-up/invitation?invitation_token=${token}&invitation_token=${token}`,
      `${config.siteUrl}/sign-up/invitation?invitation_token=invalid`,
      `${config.siteUrl}/sign-up/invitation`,
    ]) {
      const response = land(url);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/sign-up");
      expect(response.cookies.get(COOKIE)).toBeUndefined();
    }
  });
});
