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
  steps: readonly FileProcessingStep[] = [],
  sandboxMedia?: boolean
) => ({
  appEnv: "production" as const,
  processing: {
    storage,
    steps,
    ...(sandboxMedia !== undefined ? { sandboxMedia } : {}),
  },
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

  it("gates video and essay_pdf behind storage + scan + sandboxMedia + FILE_PROCESSING in production while keeping test_upload off", () => {
    // Fail-closed when sandboxMedia is absent even if steps include video & essay_pdf.
    for (const off of [
      production(true, ["scan", "images", "stamping", "consent_uploads"]),
      production(true, ["scan", "video", "essay_pdf"]),
      production(true, ["scan", "video", "essay_pdf"], false),
      production(true, ["video", "essay_pdf"], true),
      production(false, ["scan", "video", "essay_pdf"], true),
      production(true, ["scan", "images"], true),
    ]) {
      expect(canProcess(off, "video")).toBe(false);
      expect(canProcess(off, "essay_pdf")).toBe(false);
      expect(canUpload(off, "entry_video")).toBe(false);
      expect(canUpload(off, "entry_document")).toBe(false);
    }

    const videoOnly = production(true, ["scan", "video"], true);
    expect(canProcess(videoOnly, "video")).toBe(true);
    expect(canUpload(videoOnly, "entry_video")).toBe(true);
    expect(canProcess(videoOnly, "essay_pdf")).toBe(false);
    expect(canUpload(videoOnly, "entry_document")).toBe(false);
    expect(canUpload(videoOnly, "test_upload")).toBe(false);

    const essayOnly = production(true, ["scan", "essay_pdf"], true);
    expect(canProcess(essayOnly, "essay_pdf")).toBe(true);
    expect(canUpload(essayOnly, "entry_document")).toBe(true);
    expect(canProcess(essayOnly, "video")).toBe(false);
    expect(canUpload(essayOnly, "entry_video")).toBe(false);
    expect(canUpload(essayOnly, "test_upload")).toBe(false);

    const all = production(
      true,
      ["scan", "images", "stamping", "consent_uploads", "video", "essay_pdf"],
      true
    );
    expect(canUpload(all, "test_upload")).toBe(false);
    expect(canUpload(all, "entry_video")).toBe(true);
    expect(canUpload(all, "entry_document")).toBe(true);
    expect(canUpload(all, "consent_form")).toBe(true);
    expect(canProcess(all, "stamping")).toBe(true);
    expect(canProcess(all, "consent_uploads")).toBe(true);
  });
});

it("keeps typed essays available and offers production videography only when video capability is enabled", () => {
  expect(disciplineOffered({ appEnv: "local" }, "videography")).toBe(true);
  expect(
    disciplineOffered(
      production(true, ["scan", "images", "stamping", "consent_uploads"]),
      "videography"
    )
  ).toBe(false);
  expect(
    disciplineOffered(production(true, ["scan", "video"], false), "videography")
  ).toBe(false);
  expect(
    disciplineOffered(production(true, ["scan", "video"], true), "videography")
  ).toBe(true);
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
      FILE_PROCESSING:
        " scan, images, stamping, consent_uploads, video, essay_pdf ,scan",
    });
    expect(parsed.success && parsed.data.FILE_PROCESSING).toEqual([
      "scan",
      "images",
      "stamping",
      "consent_uploads",
      "video",
      "essay_pdf",
    ]);
  });

  it("is empty when unset", () => {
    const parsed = envSchema.safeParse(base);
    expect(parsed.success && parsed.data.FILE_PROCESSING).toEqual([]);
  });

  it("refuses unknown steps and missing prerequisites", () => {
    for (const bad of [
      "unknown",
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
