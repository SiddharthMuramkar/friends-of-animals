import { describe, expect, it } from "vitest";
import { authIntentPath, signInNext } from "./sign-in-next";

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

describe("auth intent paths", () => {
  it("keeps an allowed return path across methods and intents, and drops other paths", () => {
    expect(authIntentPath("sign-in", "phone", "/events/safe-title")).toBe(
      "/sign-in/phone?next=%2Fevents%2Fsafe-title"
    );
    expect(authIntentPath("sign-up", "email", "/dashboard/invitations")).toBe(
      "/sign-up?next=%2Fdashboard%2Finvitations"
    );
    expect(authIntentPath("sign-up", "phone", "//example.test")).toBe(
      "/sign-up/phone"
    );
    expect(authIntentPath("sign-in", "email", "/admin")).toBe("/sign-in");
  });
});
