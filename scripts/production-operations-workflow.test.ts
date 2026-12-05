import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function workflow(filename: string) {
  return readFileSync(
    new URL(`../.github/workflows/${filename}`, import.meta.url),
    "utf8"
  );
}

const config = workflow("production-operations.yml");
const steps = config.split(/^ {6}- /m).slice(1);

describe("protected production operations", () => {
  it("dispatches only fixed operations from owner main with read-only permissions", () => {
    expect(config.split(/^concurrency:/m)[0]).toMatch(
      /^on:\n {2}workflow_dispatch:\n {4}inputs:\n {6}operation:/m
    );
    expect(config).toMatch(
      /options:\n {10}- preflight\n {10}- bootstrap-first-admin\n {10}- reset-second-factor\n/
    );
    expect(config).toMatch(
      /dry_run:\n[^\n]+\n {8}type: boolean\n {8}required: true\n {8}default: true/
    );
    expect(config).toMatch(
      /target:\n[^\n]+\n {8}type: string\n {8}required: true/
    );
    expect(config).toContain("github.ref == 'refs/heads/main'");
    expect(config).toContain("github.actor_id == github.repository_owner_id");
    expect(config).toContain(
      "github.triggering_actor == github.repository_owner"
    );
    expect(config).toMatch(/permissions:\n  contents: read\n\njobs:/);
    expect(config).toMatch(
      /environment:\n      name: production-operations\n    steps:/
    );
    expect(config).toMatch(
      /operate:[\s\S]*needs: approve[\s\S]*name: production\n    steps:/
    );
    expect(config.split(/^  operate:/m)[0]).not.toContain("secrets.");
    expect(config).toContain("persist-credentials: false");
  });

  it("shares the deploy queue without cancelling waiting production operations", () => {
    const concurrency =
      /^concurrency:\n {2}group: deploy-production\n {2}queue: max\n {2}cancel-in-progress: false$/m;
    expect(config).toMatch(concurrency);
    expect(workflow("deploy-production.yml")).toMatch(concurrency);
  });

  it("verifies the ledger first and confines each secret to its exact step", () => {
    const verification = steps.findIndex((step) =>
      step.includes("db:check-migration-ledger")
    );
    expect(verification).toBeGreaterThanOrEqual(0);
    expect(
      steps.filter((step) => step.includes("secrets.PROD_DIRECT_URL"))
    ).toEqual([steps[verification]]);
    const operations = steps.slice(verification + 1);
    expect(operations).toHaveLength(3);
    for (const step of operations) {
      expect(step).toContain("secrets.PROD_OPS_DATABASE_URL");
      expect(step).toContain("run: pnpm --silent ops:production");
      expect(step).not.toContain("DIRECT_URL");
    }
    expect(config.match(/secrets\.PROD_FIRST_ADMIN_EMAIL/g)).toHaveLength(1);
    expect(operations[0]).not.toContain("PROD_FIRST_ADMIN_EMAIL");
    expect(operations[1]).toContain("secrets.PROD_FIRST_ADMIN_EMAIL");
    expect(operations[2]).not.toContain("PROD_FIRST_ADMIN_EMAIL");
    expect(config.match(/secrets\.PROD_RECOVERY_ADMIN_EMAIL/g)).toHaveLength(1);
    expect(operations[2]).toContain("secrets.PROD_RECOVERY_ADMIN_EMAIL");
    expect(config).not.toMatch(/VERCEL_|WORKOS_|db:migrate|db:seed/);
  });
});
