import { describe, expect, it } from "vitest";
import {
  parseProductionOperation,
  productionConnection,
} from "./production-operations-config";

const directHost = "ep-synthetic.c-2.ap-southeast-1.aws.neon.tech";
const pooledHost = directHost.replace("ep-synthetic.", "ep-synthetic-pooler.");
const database = "foa";
const target = `${directHost}/${database}`;
const appUrl = `postgresql://foa_app:synthetic-app-password@${pooledHost}/foa?sslmode=verify-full`;
const migratorUrl = `postgresql://foa_migrator:synthetic-migrator-password@${directHost}/foa?sslmode=verify-full`;
const runner = {
  APP_ENV: "production",
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  PROD_OPS_DATABASE_URL: appUrl,
  FOA_PRODUCTION_TARGET: target,
  FOA_PRODUCTION_OPERATION: "preflight",
};

describe("production target and principal", () => {
  it("compares the same direct target to the migrator and pooled app URLs", () => {
    expect(productionConnection(appUrl, target, "app")).toEqual({
      url: appUrl,
      database,
    });
    expect(productionConnection(migratorUrl, target, "migrator")).toEqual({
      url: migratorUrl,
      database,
    });
  });

  it.each([
    [appUrl, "", "app"],
    [appUrl, `${pooledHost}/foa`, "app"],
    [appUrl, `${directHost}/different_database`, "app"],
    [migratorUrl, target, "app"],
    [appUrl, target, "migrator"],
    [appUrl.replace("foa_app", "neondb_owner"), target, "app"],
    [appUrl.replace(pooledHost, directHost), target, "app"],
    [appUrl.replace("verify-full", "require"), target, "app"],
    [`${appUrl}&host=outside.example.test`, target, "app"],
    [`${appUrl}&sslmode=disable`, target, "app"],
    [`${appUrl}&user=neondb_owner`, target, "app"],
    [`${appUrl}&database=other`, target, "app"],
    [`${appUrl}#ignored`, target, "app"],
  ] as const)(
    "rejects a mismatched or unsafe connection",
    (url, confirm, role) => {
      expect(() => productionConnection(url, confirm, role)).toThrow();
      try {
        productionConnection(url, confirm, role);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect(String(error)).not.toMatch(
          /synthetic-(?:app|migrator)-password|outside\.example\.test/
        );
      }
    }
  );
});

describe("production operations CLI input", () => {
  it("defaults to read-only preflight without an email", () => {
    expect(parseProductionOperation(runner)).toMatchObject({
      database,
      operation: { kind: "preflight" },
    });
  });

  it("uses the temporary email only for first-admin bootstrap and defaults to rollback", () => {
    const bootstrap = {
      ...runner,
      FOA_PRODUCTION_OPERATION: "bootstrap-first-admin",
      PROD_FIRST_ADMIN_EMAIL: "owner@example.test",
    };
    expect(parseProductionOperation(bootstrap).operation).toEqual({
      kind: "bootstrap-first-admin",
      email: "owner@example.test",
      dryRun: true,
    });
    expect(
      parseProductionOperation({
        ...bootstrap,
        FOA_PRODUCTION_DRY_RUN: "false",
      }).operation
    ).toMatchObject({ dryRun: false });
    expect(() =>
      parseProductionOperation({
        ...bootstrap,
        PROD_FIRST_ADMIN_EMAIL: undefined,
      })
    ).toThrow(/temporary email/i);
  });

  it("defaults to a recovery rollback and requires its dedicated email secret", () => {
    const recovery = {
      ...runner,
      FOA_PRODUCTION_OPERATION: "reset-second-factor",
      PROD_FIRST_ADMIN_EMAIL: "bootstrap@example.test",
    };
    expect(() => parseProductionOperation(recovery)).toThrow(/temporary email/);
    expect(
      parseProductionOperation({
        ...recovery,
        PROD_RECOVERY_ADMIN_EMAIL: "recovery@example.test",
      }).operation
    ).toEqual({
      kind: "reset-second-factor",
      email: "recovery@example.test",
      dryRun: true,
    });
  });

  it.each([
    { GITHUB_ACTIONS: undefined },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REF: "refs/heads/other" },
    { APP_ENV: "local" },
    { FOA_PRODUCTION_OPERATION: "unsupported-operation" },
    { FOA_PRODUCTION_DRY_RUN: "no" },
  ])("refuses invalid runner or operation input", (override) => {
    expect(() =>
      parseProductionOperation({ ...runner, ...override })
    ).toThrow();
  });
});
