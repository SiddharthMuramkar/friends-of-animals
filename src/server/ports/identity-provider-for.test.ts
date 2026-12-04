import { describe, expect, it, vi } from "vitest";
import {
  identityProviderFor,
  websiteWorkosConfig,
  type WorkosVariables,
} from "./identity-provider-for";
import { fakeIdentityProvider } from "./identity-provider-fake";

const production = {
  APP_ENV: "production",
  APP_URL: "https://friendsofanimals.dev",
  VERCEL: "1",
  VERCEL_ENV: "production",
  WORKOS_API_KEY: "sk_live_synthetic",
  WORKOS_CLIENT_ID: "client_synthetic",
  WORKOS_COOKIE_PASSWORD: "a-synthetic-cookie-password-only-for-tests",
} satisfies WorkosVariables;

const rehearsal = {
  ...production,
  APP_URL: "https://rehearsal.friendsofanimals.dev",
  VERCEL_ENV: "preview",
  WORKOS_API_KEY: "sk_test_synthetic",
  WORKOS_STAGING_RECIPIENTS: " Signer@Example.TEST , helper@example.test",
} satisfies WorkosVariables;

const opaqueProduction = {
  ...production,
  WORKOS_API_KEY: "sk_opaque_synthetic",
  WORKOS_PRODUCTION_CREDENTIALS_SHA256:
    "2baa35ba58aa53f45900fd1ea736bfc969795e0698b53d1ba6a3565d24aa6030",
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
        workos: websiteWorkosConfig({ ...rehearsal, APP_ENV: appEnv }),
        fake: () => fake,
      })
    ).toBe(fake);
  });

  it.each([
    { APP_URL: undefined },
    { APP_URL: "https://foa.vercel.app" },
    { APP_URL: "http://friendsofanimals.dev" },
    { VERCEL: undefined },
    { VERCEL_ENV: undefined },
    { VERCEL_ENV: "development" },
    { WORKOS_API_KEY: undefined },
    { WORKOS_API_KEY: "sk_test_synthetic" },
    { WORKOS_PRODUCTION_CREDENTIALS_SHA256: "invalid" },
    { WORKOS_CLIENT_ID: undefined },
    { WORKOS_COOKIE_PASSWORD: "too short" },
    { WORKOS_STAGING_RECIPIENTS: "signer@example.test" },
  ])("closes production sign-in for invalid configuration %#", (overrides) => {
    const fallback = vi.fn(() => fake);
    expect(
      identityProviderFor({
        appEnv: "production",
        workos: websiteWorkosConfig({ ...production, ...overrides }),
        fake: fallback,
      })
    ).toBeNull();
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each([
    { WORKOS_STAGING_RECIPIENTS: undefined },
    { WORKOS_STAGING_RECIPIENTS: "" },
    { WORKOS_STAGING_RECIPIENTS: "  " },
    { WORKOS_STAGING_RECIPIENTS: "signer@example.test," },
    { WORKOS_STAGING_RECIPIENTS: "signer@example.test, *@example.test" },
    { WORKOS_API_KEY: "sk_live_synthetic" },
  ])("closes rehearsal sign-in for invalid configuration %#", (overrides) => {
    expect(websiteWorkosConfig({ ...rehearsal, ...overrides })).toBeNull();
  });

  it("uses an opaque Production key only with the verified credentials", () => {
    expect(
      websiteWorkosConfig({
        ...opaqueProduction,
        WORKOS_API_KEY: ` ${opaqueProduction.WORKOS_API_KEY} `,
        WORKOS_CLIENT_ID: ` ${opaqueProduction.WORKOS_CLIENT_ID} `,
      })
    ).toMatchObject({
      apiKey: opaqueProduction.WORKOS_API_KEY,
      clientId: opaqueProduction.WORKOS_CLIENT_ID,
    });
    for (const overrides of [
      { WORKOS_PRODUCTION_CREDENTIALS_SHA256: undefined },
      { WORKOS_PRODUCTION_CREDENTIALS_SHA256: "invalid" },
      { WORKOS_PRODUCTION_CREDENTIALS_SHA256: "a".repeat(64) },
      { WORKOS_API_KEY: "sk_other" },
      { WORKOS_CLIENT_ID: "client_other" },
      {
        WORKOS_API_KEY: "sk_test_synthetic",
        WORKOS_PRODUCTION_CREDENTIALS_SHA256:
          "598a1e62f80cfdca344b1bd08febf853eda9f2b9a455e703c076e7f5c3ecb374",
      },
      {
        VERCEL_ENV: "preview",
        WORKOS_STAGING_RECIPIENTS: rehearsal.WORKOS_STAGING_RECIPIENTS,
      },
    ])
      expect(
        websiteWorkosConfig({ ...opaqueProduction, ...overrides })
      ).toBeNull();
  });

  it("selects real WorkOS for each configured target and keeps the list Preview-only", () => {
    const productionConfig = websiteWorkosConfig(production);
    const rehearsalConfig = websiteWorkosConfig(rehearsal);
    expect(productionConfig).not.toBeNull();
    expect(productionConfig?.rehearsalRecipients).toBeUndefined();
    expect(rehearsalConfig?.rehearsalRecipients).toEqual(
      new Set(["signer@example.test", "helper@example.test"])
    );
    const fallback = vi.fn(() => fake);
    for (const workos of [productionConfig, rehearsalConfig]) {
      const identity = identityProviderFor({
        appEnv: "production",
        workos,
        fake: fallback,
      });
      expect(identity).not.toBeNull();
      expect(identity).not.toBe(fake);
    }
    expect(fallback).not.toHaveBeenCalled();
  });
});
