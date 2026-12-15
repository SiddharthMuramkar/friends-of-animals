import { describe, expect, it } from "vitest";

import pkg from "../package.json" with { type: "json" };

/** The commands of `pnpm vercel-build`, in the order they run. */
const steps = pkg.scripts["vercel-build"]
  .split("&&")
  .map((step) => step.trim());

describe("vercel-build", () => {
  it("checks the Next output before Vercel packages it", () => {
    // The hosted adapter moves .next/static before check:build can read it.
    expect(steps).toEqual([
      "NEXT_ADAPTER_PATH= pnpm build",
      "pnpm check:build",
    ]);
    expect(pkg.scripts.build).toBe(
      "tsx scripts/build-image-job.ts && next build"
    );
  });

  it("needs no database: it neither migrates nor seeds", () => {
    // The production deploy migrates in its own step, with the migrator's
    // address only there (deploy-production.yml), and production is never
    // seeded.
    expect([...steps, pkg.scripts.build].join(" ")).not.toMatch(
      /db:(migrate|seed)/
    );
  });
});
