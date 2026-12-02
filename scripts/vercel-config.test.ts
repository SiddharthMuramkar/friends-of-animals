import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

import config from "../vercel.json" with { type: "json" };

// vercel.json is read by `vercel build` in the production deploy only: Vercel
// builds nothing from Git (docs/adr/0001-ci-e2e-and-prebuilt-deploys.md).

describe("vercel.json", () => {
  it("runs the website and its default functions in Singapore (#307)", () => {
    // Next to the Neon project in AWS ap-southeast-1.
    expect(config.regions).toEqual(["sin1"]);
  });

  it("keeps Git deployments, and so previews, off", () => {
    expect(config.git.deploymentEnabled).toBe(false);
  });

  it("has no build command of its own: vercel-build needs no database", () => {
    expect(config).not.toHaveProperty("buildCommand");
    expect(config).not.toHaveProperty("crons");
  });

  it("names only queue routes that exist", () => {
    for (const route of Object.keys(config.functions)) {
      expect(existsSync(new URL(`../${route}`, import.meta.url))).toBe(true);
    }
  });
});
