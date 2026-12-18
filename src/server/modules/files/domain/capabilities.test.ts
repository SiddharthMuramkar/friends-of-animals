import { describe, expect, it } from "vitest";

import { envSchema, type FileProcessingStep } from "@/env.schema";

import {
  canProcess,
  canUpload,
  fileCapabilities,
  disciplineOffered,
} from "./capabilities";
import { FILE_PURPOSES } from "./purposes";

const production = (
  storage: boolean,
  steps: readonly FileProcessingStep[] = []
) => ({
  appEnv: "production" as const,
  processing: { storage, steps },
});

describe("fileCapabilities", () => {
  it("lets local and ci fakes process every kind of file", () => {
    for (const appEnv of ["local", "ci"] as const) {
      for (const purpose of FILE_PURPOSES) {
        expect(canUpload({ appEnv }, purpose)).toBe(true);
      }
      expect(canProcess({ appEnv }, "stamping")).toBe(true);
    }
  });

  it("starts no production upload without storage and scanning", () => {
    for (const config of [
      { appEnv: "production" as const },
      production(false, ["scan", "images", "stamping", "consent_uploads"]),
      production(true, ["images"]),
      production(true, ["consent_uploads"]),
      production(true, ["stamping"]),
      production(true, ["images", "stamping"]),
      production(true, []),
    ]) {
      expect(fileCapabilities(config).size).toBe(0);
      for (const purpose of FILE_PURPOSES) {
        expect(canUpload(config, purpose)).toBe(false);
      }
    }
  });

  it("takes pictures in production only once image processing is on", () => {
    expect(canUpload(production(true, ["scan"]), "entry_image")).toBe(false);
    expect(canUpload(production(true, ["scan", "images"]), "entry_image")).toBe(
      true
    );
  });

  it("gates consent_uploads behind storage + scan + consent_uploads in production", () => {
    for (const off of [
      production(true, []),
      production(true, ["scan"]),
      production(true, ["scan", "images"]),
      production(true, ["consent_uploads"]),
      production(false, ["scan", "consent_uploads"]),
    ]) {
      expect(canProcess(off, "consent_uploads")).toBe(false);
      expect(canUpload(off, "consent_form")).toBe(false);
    }

    const enabled = production(true, ["scan", "consent_uploads"]);
    expect(canProcess(enabled, "consent_uploads")).toBe(true);
    expect(canUpload(enabled, "consent_form")).toBe(true);
    expect(canProcess(enabled, "pictures")).toBe(false);
    expect(canProcess(enabled, "stamping")).toBe(false);
  });

  it("gates stamping behind storage + scan + images + stamping in production", () => {
    for (const off of [
      production(true, []),
      production(true, ["scan"]),
      production(true, ["scan", "images"]),
      production(true, ["scan", "stamping"]),
      production(true, ["images", "stamping"]),
      production(true, ["stamping"]),
      production(false, ["scan", "images", "stamping"]),
    ]) {
      expect(canProcess(off, "stamping")).toBe(false);
    }

    const enabled = production(true, ["scan", "images", "stamping"]);
    expect(canProcess(enabled, "uploads")).toBe(true);
    expect(canProcess(enabled, "pictures")).toBe(true);
    expect(canProcess(enabled, "stamping")).toBe(true);
    expect(canProcess(enabled, "consent_uploads")).toBe(false);
  });

  it("keeps videos, essay PDFs, and test uploads disabled in production even with all steps enabled", () => {
    const config = production(true, [
      "scan",
      "images",
      "stamping",
      "consent_uploads",
    ]);
    for (const purpose of [
      "test_upload",
      "entry_video",
      "entry_document",
    ] as const) {
      expect(canUpload(config, purpose)).toBe(false);
    }
    for (const capability of ["video", "essay_pdf"] as const) {
      expect(canProcess(config, capability)).toBe(false);
    }
    expect(canUpload(config, "consent_form")).toBe(true);
    expect(canProcess(config, "stamping")).toBe(true);
    expect(canProcess(config, "consent_uploads")).toBe(true);
  });
});

it("keeps typed essays available and prevents new production videography disciplines", () => {
  expect(disciplineOffered({ appEnv: "local" }, "videography")).toBe(true);
  expect(
    disciplineOffered(
      production(true, ["scan", "images", "stamping", "consent_uploads"]),
      "videography"
    )
  ).toBe(false);
  expect(disciplineOffered(production(false), "essay")).toBe(true);
});

describe("FILE_PROCESSING", () => {
  const base = {
    DATABASE_URL: "postgres://foa:foa@localhost:5432/foa",
    APP_ENV: "local",
  };

  it("lists the steps switched on", () => {
    const parsed = envSchema.safeParse({
      ...base,
      FILE_PROCESSING: " scan, images, stamping, consent_uploads ,scan",
    });
    expect(parsed.success && parsed.data.FILE_PROCESSING).toEqual([
      "scan",
      "images",
      "stamping",
      "consent_uploads",
    ]);
  });

  it("is empty when unset", () => {
    const parsed = envSchema.safeParse(base);
    expect(parsed.success && parsed.data.FILE_PROCESSING).toEqual([]);
  });

  it("refuses unknown steps and missing prerequisites", () => {
    for (const bad of [
      "video",
      "essay_pdf",
      "images",
      "consent_uploads",
      "stamping",
      "scan,stamping",
      "images,stamping",
    ]) {
      const parsed = envSchema.safeParse({ ...base, FILE_PROCESSING: bad });
      expect(parsed.success).toBe(false);
    }
  });
});
