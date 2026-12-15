import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

import config from "../vercel.json" with { type: "json" };

// vercel.json is read by Vercel on production Git deploys from main and by
// `vercel build` during manual prebuilt deploys. Preview branches stay off.

describe("vercel.json", () => {
  it("runs the website and its default functions in Singapore", () => {
    // Next to the Neon project in AWS ap-southeast-1.
    expect(config.regions).toEqual(["sin1"]);
  });

  it("auto-deploys main from Git while keeping all preview branches off", () => {
    expect(config.git.deploymentEnabled).toEqual({
      "**": false,
      main: true,
    });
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
