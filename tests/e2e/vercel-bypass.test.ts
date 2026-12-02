import { describe, expect, it } from "vitest";

import { bypassSecretFor } from "./vercel-bypass";

const env = {
  VERCEL_AUTOMATION_BYPASS_SECRET: "abcdefghijklmnopqrstuvwxyz012345",
};

describe("bypassSecretFor", () => {
  it.each([
    [
      "a preview deployment",
      "https://friends-of-animals-4u0381uwy-acme-ef4b.vercel.app",
    ],
    [
      "a branch URL",
      "https://friends-of-animals-git-ticket29-acme-ef4b.vercel.app",
    ],
  ])("gives the secret to %s of this project", (_, url) => {
    expect(bypassSecretFor(url, env)).toBe(env.VERCEL_AUTOMATION_BYPASS_SECRET);
  });

  it.each([
    ["a local server", "http://localhost:3000"],
    ["production", "https://friendsofanimals.dev"],
    ["staging", "https://staging.example.invalid"],
    ["plain http", "http://friends-of-animals-4u0381uwy-acme-ef4b.vercel.app"],
    [
      "another Vercel project",
      "https://someone-else-abc123-acme-ef4b.vercel.app",
    ],
    [
      "another Vercel team",
      "https://friends-of-animals-abc123-other-team.vercel.app",
    ],
    [
      "the old Vercel team",
      "https://friends-of-animals-4u0381uwy-bitacu1.vercel.app",
    ],
    [
      "a look-alike host",
      "https://friends-of-animals-x-acme-ef4b.vercel.app.example.com",
    ],
  ])("never gives the secret to %s", (_, url) => {
    expect(bypassSecretFor(url, env)).toBeUndefined();
  });

  it("has nothing to give when no secret is set", () => {
    expect(
      bypassSecretFor(
        "https://friends-of-animals-4u0381uwy-acme-ef4b.vercel.app",
        {}
      )
    ).toBeUndefined();
  });
});
