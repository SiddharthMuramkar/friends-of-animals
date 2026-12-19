import { describe, expect, it } from "vitest";

import {
  formatCleanupSmokeTestReport,
  slugifyInstitutionName,
} from "../src/server/ops/cleanup-smoke-test";
import {
  cleanupTarget,
  parseCleanupSmokeTestArgs,
} from "./cleanup-smoke-test-args";

describe("parseCleanupSmokeTestArgs", () => {
  it("defaults to dry-run mode with required competition and institution slugs", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
      ])
    ).toEqual({
      ok: true,
      apply: false,
      competitionSlug: "smoke-test-2027",
      institutionSlug: "test-academy-smoke",
      allowlistEmails: [],
    });
  });

  it("strips the leading pnpm argument separator", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--",
        "--competition-slug=smoke-test-2027",
        "--institution-slug=FOA-I-23456",
      ])
    ).toEqual({
      ok: true,
      apply: false,
      competitionSlug: "smoke-test-2027",
      institutionSlug: "FOA-I-23456",
      allowlistEmails: [],
    });
  });

  it("accepts --apply only when --confirm-delete exactly matches --competition-slug", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--apply",
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "--confirm-delete",
        "smoke-test-2027",
        "--allowlist-email",
        "Coord@Example.com",
        "--allowlist-email",
        "guardian@example.com",
        "--allowlist-email",
        "coord@example.com",
        "--target",
        "ep-db.neon.tech/neondb",
      ])
    ).toEqual({
      ok: true,
      apply: true,
      competitionSlug: "smoke-test-2027",
      institutionSlug: "test-academy-smoke",
      confirmDelete: "smoke-test-2027",
      allowlistEmails: ["coord@example.com", "guardian@example.com"],
      target: "ep-db.neon.tech/neondb",
    });
  });

  it("refuses --apply without --confirm-delete", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--apply",
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
      ])
    ).toEqual({
      ok: false,
      error: expect.stringContaining("--confirm-delete"),
    });
  });

  it("refuses --apply when --confirm-delete does not match --competition-slug", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--apply",
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "--confirm-delete",
        "other-contest-2027",
      ])
    ).toEqual({
      ok: false,
      error: expect.stringContaining("--confirm-delete"),
    });
  });

  it("refuses a mismatched --confirm-delete even in dry-run mode", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "--confirm-delete",
        "SMOKE-TEST-2027",
      ])
    ).toEqual({
      ok: false,
      error: expect.stringContaining("--confirm-delete"),
    });
  });

  it.each([
    [["--institution-slug", "test-academy-smoke"], "--competition-slug"],
    [
      ["--competition-slug", "AB", "--institution-slug", "test-academy-smoke"],
      "--competition-slug",
    ],
    [
      [
        "--competition-slug",
        "UPPER-CASE",
        "--institution-slug",
        "test-academy-smoke",
      ],
      "--competition-slug",
    ],
    [["--competition-slug", "smoke-test-2027"], "--institution-slug"],
    [
      ["--competition-slug", "smoke-test-2027", "--institution-slug", ""],
      "--institution-slug",
    ],
    [
      [
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "bad slug!",
      ],
      "--institution-slug",
    ],
    [
      [
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "--allowlist-email",
        "not-an-email",
      ],
      "--allowlist-email",
    ],
    [
      [
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "--allowlist-email",
        "",
      ],
      "--allowlist-email",
    ],
  ])("refuses %j, naming %s", (args, option) => {
    expect(parseCleanupSmokeTestArgs(args)).toEqual({
      ok: false,
      error: expect.stringContaining(option),
    });
  });

  it("refuses unknown flags and positional arguments", () => {
    expect(
      parseCleanupSmokeTestArgs([
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "--force",
      ])
    ).toEqual({ ok: false, error: expect.stringContaining("--force") });

    expect(
      parseCleanupSmokeTestArgs([
        "--competition-slug",
        "smoke-test-2027",
        "--institution-slug",
        "test-academy-smoke",
        "extra-positional",
      ])
    ).toEqual({
      ok: false,
      error: expect.stringContaining("extra-positional"),
    });
  });
});

describe("cleanupTarget", () => {
  it("allows a local database without --target", () => {
    expect(
      cleanupTarget("postgres://foa:secret@127.0.0.1:5432/foa", undefined)
    ).toEqual({ ok: true, host: "127.0.0.1", database: "foa" });
  });

  it("refuses a remote database without --target and never leaks credentials", () => {
    const result = cleanupTarget(
      "postgres://foa_migrator:topsecretpass@ep-prod.aws.neon.tech/neondb?sslmode=verify-full",
      undefined
    );
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("--target ep-prod.aws.neon.tech/neondb"),
    });
    if (!result.ok) {
      expect(result.error).not.toContain("topsecretpass");
    }
  });

  it("accepts a remote database when --target matches host/database", () => {
    expect(
      cleanupTarget(
        "postgres://foa_migrator:topsecretpass@ep-prod.aws.neon.tech/neondb?sslmode=verify-full",
        "EP-PROD.AWS.NEON.TECH/neondb"
      )
    ).toEqual({ ok: true, host: "ep-prod.aws.neon.tech", database: "neondb" });
  });

  it("refuses a mismatched --target", () => {
    expect(
      cleanupTarget(
        "postgres://foa_migrator:topsecretpass@ep-prod.aws.neon.tech/neondb?sslmode=verify-full",
        "ep-other.aws.neon.tech/neondb"
      )
    ).toEqual({
      ok: false,
      error: expect.stringContaining("ep-prod.aws.neon.tech/neondb"),
    });
  });
});

describe("slugifyInstitutionName", () => {
  it("normalises punctuation, accents, and casing into a stable slug", () => {
    expect(slugifyInstitutionName("Test Academy (Smoke)")).toBe(
      "test-academy-smoke"
    );
    expect(slugifyInstitutionName("St. Café's Public School — Pune")).toBe(
      "st-cafe-s-public-school-pune"
    );
  });
});

describe("formatCleanupSmokeTestReport", () => {
  it("prints structured counts for dry-run and applied runs without leaking PII", () => {
    const dryRunReport = formatCleanupSmokeTestReport({
      ok: true,
      mode: "dry_run",
      competition: { id: "comp-1", slug: "smoke-27", code: "SMK27" },
      institution: {
        id: "inst-1",
        slug: "test-academy-smoke",
        institutionCode: "FOA-I-23456",
      },
      allowlistEmailCount: 3,
      counts: { entry: 2, competition: 1, institution: 1 },
      totalRows: 4,
    });
    expect(dryRunReport).toContain("Mode: DRY RUN");
    expect(dryRunReport).toContain("Competition: smoke-27 (code: SMK27)");
    expect(dryRunReport).toContain(
      "Institution: test-academy-smoke (code: FOA-I-23456)"
    );
    expect(dryRunReport).toContain("entry: 2");
    expect(dryRunReport).toContain("Total rows: 4");

    const appliedReport = formatCleanupSmokeTestReport({
      ok: true,
      mode: "applied",
      competition: { id: "comp-1", slug: "smoke-27", code: "SMK27" },
      institution: {
        id: "inst-1",
        slug: "test-academy-smoke",
        institutionCode: null,
      },
      allowlistEmailCount: 2,
      counts: { competition: 1, institution: 1 },
      totalRows: 2,
    });
    expect(appliedReport).toContain("Mode: APPLIED");
    expect(appliedReport).toContain("Deleted rows by table:");
    expect(appliedReport).not.toContain("(code: null)");
  });

  it("formats guard refusals with the guard code and zero-mutation confirmation", () => {
    const report = formatCleanupSmokeTestReport({
      ok: false,
      code: "live_payments_present",
      message:
        "Refused: target competition or institution has 1 captured or under-review payment batch(es).",
    });
    expect(report).toContain("live_payments_present");
    expect(report).toContain("no database rows were modified");
  });
});
