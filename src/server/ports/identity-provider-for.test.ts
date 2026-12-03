import { describe, expect, it, vi } from "vitest";
import {
  identityProviderFor,
  websiteWorkosConfig,
} from "./identity-provider-for";
import { fakeIdentityProvider } from "./identity-provider-fake";

const variables = {
  WORKOS_API_KEY: "sk_test_synthetic",
  WORKOS_CLIENT_ID: "client_synthetic",
  WORKOS_COOKIE_PASSWORD: "a-synthetic-cookie-password-only-for-tests",
};

const fake = fakeIdentityProvider({
  now: () => new Date(),
  captureCode: async () => {},
});

describe("identity provider selection", () => {
  it.each(["local", "ci"] as const)("always captures in %s", (appEnv) => {
    expect(
      identityProviderFor({
        appEnv,
        workos: websiteWorkosConfig(variables),
        fake: () => fake,
      })
    ).toBe(fake);
  });

  it.each([
    {},
    { ...variables, WORKOS_API_KEY: undefined },
    { ...variables, WORKOS_CLIENT_ID: undefined },
    { ...variables, WORKOS_COOKIE_PASSWORD: "too short" },
  ])(
    "closes deployed sign-in without a complete website configuration",
    (env) => {
      const fallback = vi.fn(() => fake);
      expect(
        identityProviderFor({
          appEnv: "production",
          workos: websiteWorkosConfig(env),
          fake: fallback,
        })
      ).toBeNull();
      expect(fallback).not.toHaveBeenCalled();
    }
  );

  it("selects real WorkOS in a configured deployment without constructing a fake", () => {
    const fallback = vi.fn(() => fake);
    const identity = identityProviderFor({
      appEnv: "production",
      workos: websiteWorkosConfig(variables),
      fake: fallback,
    });
    expect(identity).not.toBeNull();
    expect(identity).not.toBe(fake);
    expect(fallback).not.toHaveBeenCalled();
  });
});
