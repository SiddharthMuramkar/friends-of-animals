import { describe, expect, it } from "vitest";
import { authIntentPath, signedOutPath, signInNext } from "./sign-in-next";

describe("sign-in return paths", () => {
  it("accepts only recognised event, auction and invitation paths", () => {
    expect(signInNext("/events/compassion-workshop")).toBe(
      "/events/compassion-workshop"
    );
    expect(signInNext("/account/auctions")).toBe("/account/auctions");
    expect(signInNext("/dashboard/invitations")).toBe("/dashboard/invitations");
    expect(signInNext("/account/auctions/LOT-27-5EED5")).toBe(
      "/account/auctions/LOT-27-5EED5"
    );
    expect(signInNext("/auctions/LOT-27-5EED1")).toBe("/auctions/LOT-27-5EED1");
    expect(signInNext(`/judge/invitations/${"x".repeat(43)}`)).toBe(
      `/judge/invitations/${"x".repeat(43)}`
    );
    for (const invalid of [
      "https://example.test/auctions/LOT-27-5EED1",
      "//example.test/auctions/LOT-27-5EED1",
      "/auctions/LOT-27-5EED1?next=//example.test",
      "/auctions/LOT-27-5EED1#x",
      "/auctions/../admin",
      "/admin",
      "/dashboard/invitations?next=//example.test",
      "/dashboard/invitations/more",
      "/events/safe-title?next=//example.test",
      "/events/../admin",
      "/events/UPPER-case",
      "//elsewhere.test/events/safe-title",
      "/account/auctions/LOT-27-5EED5?next=//example.test",
      "/account/auctions/../admin",
    ])
      expect(signInNext(invalid)).toBeNull();
  });
});

describe("coming back to a form that needs an account", () => {
  it.each([
    "/institutions/register",
    "/ngos/register",
    "/guardian/register",
    "/clubs/apply",
    "/dashboard/volunteer",
    "/participant/register/kindness-poster-2027",
    "/dashboard/adoptions/apply/moti-pune-4kd2",
    "/help",
    "/hurt-animal",
  ])("keeps %s", (path) => {
    expect(signInNext(path)).toBe(path);
    expect(authIntentPath("sign-up", path)).toBe(
      `/sign-up?next=${encodeURIComponent(path)}`
    );
  });

  it.each([
    "https://example.test/institutions/register",
    "//example.test/institutions/register",
    "/\\example.test/help",
    "/institutions/register?next=//example.test",
    "/institutions/register/",
    "/institutions/register/../../admin",
    "/ngos/register#x",
    "/participant/register/",
    "/participant/register/../../admin",
    "/participant/register/a%2F..%2F..%2Fadmin",
    "/participant/register/two/parts",
    "/dashboard/adoptions/apply/",
    "/dashboard/adoptions/apply/UPPER",
    "/dashboard/adoptions/apply/moti?x=1",
    "/dashboard/adoptions",
    "/help@example.test",
    "/hurt-animal\n",
  ])("refuses %j", (path) => {
    expect(signInNext(path)).toBeNull();
    expect(authIntentPath("sign-up", path)).toBe("/sign-up");
  });
});

describe("auth intent paths", () => {
  it("keeps an allowed return path across methods and intents, and drops other paths", () => {
    expect(authIntentPath("sign-in", "/events/safe-title")).toBe(
      "/sign-in?next=%2Fevents%2Fsafe-title"
    );
    expect(authIntentPath("sign-up", "/dashboard/invitations")).toBe(
      "/sign-up?next=%2Fdashboard%2Finvitations"
    );
    expect(authIntentPath("sign-up", "//example.test")).toBe("/sign-up");
    expect(authIntentPath("sign-in", "/admin")).toBe("/sign-in");
  });
});

describe("where someone without a session goes", () => {
  it.each([
    "/institutions/register",
    "/ngos/register",
    "/guardian/register",
    "/participant/register/kindness-poster-2027",
    "/dashboard/adoptions/apply/moti-pune-4kd2",
  ])("makes an account first, for %s", (path) => {
    expect(signedOutPath(path)).toBe(
      `/sign-up?next=${encodeURIComponent(path)}`
    );
  });

  it("signs in to anything of their own", () => {
    expect(signedOutPath("/dashboard")).toBe("/sign-in");
    expect(signedOutPath("/institution")).toBe("/sign-in");
    expect(signedOutPath("/account/auctions")).toBe(
      "/sign-in?next=%2Faccount%2Fauctions"
    );
  });
});
