import { describe, expect, it } from "vitest";

import { envSchema } from "@/env.schema";

import {
  canProcess,
  canUpload,
  fileCapabilities,
  offeredDisciplines,
} from "./capabilities";
import { FILE_PURPOSES } from "./purposes";

const production = (storage: boolean, steps: ("scan" | "images")[] = []) => ({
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
      production(false, ["scan", "images"]),
      production(true, ["images"]),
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

  it("never offers videos, essay PDFs, paper consents or stamping in production", () => {
    const config = production(true, ["scan", "images"]);
    for (const purpose of [
      "entry_video",
      "entry_document",
      "consent_form",
    ] as const) {
      expect(canUpload(config, purpose)).toBe(false);
    }
    for (const capability of [
      "video",
      "essay_pdf",
      "consent_uploads",
      "stamping",
    ] as const) {
      expect(canProcess(config, capability)).toBe(false);
    }
  });
});

describe("offeredDisciplines", () => {
  it("offers videography only where videos are processed", () => {
    expect(offeredDisciplines({ appEnv: "local" })).toContain("videography");
    expect(offeredDisciplines(production(true, ["scan", "images"]))).toEqual([
      "drawing",
      "painting",
      "art",
      "craft",
      "essay",
      "photography",
    ]);
  });
});

describe("FILE_PROCESSING", () => {
  const base = {
    DATABASE_URL: "postgres://foa:foa@localhost:5432/foa",
    APP_ENV: "local",
  };

  it("lists the steps switched on", () => {
    const parsed = envSchema.safeParse({
      ...base,
      FILE_PROCESSING: " scan, images ,scan",
    });
    expect(parsed.success && parsed.data.FILE_PROCESSING).toEqual([
      "scan",
      "images",
    ]);
  });

  it("is empty when unset", () => {
    const parsed = envSchema.safeParse(base);
    expect(parsed.success && parsed.data.FILE_PROCESSING).toEqual([]);
  });

  it("refuses a step it doesn't know", () => {
    const parsed = envSchema.safeParse({ ...base, FILE_PROCESSING: "video" });
    expect(parsed.success).toBe(false);
  });
});
