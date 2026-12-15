import {
  getRedirectUrl,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";

afterEach(() => {
  vi.unstubAllEnvs();
});

function check(host: string, path: string) {
  return unstable_getResponseFromNextConfig({
    nextConfig,
    url: `https://${host}${path}`,
    headers: { host },
  });
}

describe("canonical site redirects", () => {
  it.each(["/", "/competitions/open?show=all&tag=animal%20care"])(
    "permanently redirects the exact legacy host and preserves %s",
    async (path) => {
      vi.stubEnv("APP_ENV", "production");
      vi.stubEnv("APP_URL", "https://friendsofanimals.dev");
      const response = await check("friends-of-animals.vercel.app", path);
      expect(response.status).toBe(308);
      const redirected = new URL(getRedirectUrl(response)!);
      const original = new URL(path, "https://friendsofanimals.dev");
      expect(redirected.origin).toBe(original.origin);
      expect(redirected.pathname).toBe(original.pathname);
      expect(redirected.searchParams.toString()).toBe(
        original.searchParams.toString()
      );
    }
  );

  it.each([
    "friendsofanimals.dev",
    "www.friendsofanimals.dev",
    "candidate-friends-of-animals.vercel.app",
    "friends-of-animalsXvercelXapp",
    "friends-of-animals.vercel.app.example.org",
  ])("does not redirect %s", async (host) => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("APP_URL", "https://friendsofanimals.dev");
    expect(getRedirectUrl(await check(host, "/verify"))).toBeNull();
  });

  it.each([
    ["production", "https://friends-of-animals.vercel.app"],
    ["production", "http://friendsofanimals.dev"],
    ["ci", "https://candidate-friends-of-animals.vercel.app"],
    ["local", "http://localhost:3000"],
  ])("leaves the legacy host alone in %s with %s", async (appEnv, origin) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.stubEnv("APP_URL", origin);
    expect(
      getRedirectUrl(await check("friends-of-animals.vercel.app", "/verify"))
    ).toBeNull();
  });
});

describe("retired route redirects", () => {
  it.each([
    ["local", "http://localhost:3000", "localhost:3000"],
    [
      "ci",
      "https://candidate-friends-of-animals.vercel.app",
      "candidate-friends-of-animals.vercel.app",
    ],
    ["production", "https://friendsofanimals.dev", "friendsofanimals.dev"],
  ])(
    "permanently redirects /participate to /competitions with 301 in %s",
    async (appEnv, appUrl, host) => {
      vi.stubEnv("APP_ENV", appEnv);
      vi.stubEnv("APP_URL", appUrl);
      const response = await check(host, "/participate");
      expect(response.status).toBe(301);
      const redirected = new URL(getRedirectUrl(response)!);
      expect(redirected.pathname).toBe("/competitions");
    }
  );
});
