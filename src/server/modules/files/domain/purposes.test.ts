import { describe, expect, it } from "vitest";

import {
  checkStoredObject,
  checkUploadRequest,
  normaliseContentType,
  PURPOSE_RULES,
} from "./purposes";

const MiB = 1024 * 1024;
const png = { purpose: "test_upload", contentType: "image/png" } as const;

describe("checkUploadRequest", () => {
  it("accepts an allowed type within the size limit", () => {
    expect(checkUploadRequest({ ...png, sizeBytes: 1234 }, "local")).toEqual({
      ok: true,
    });
    expect(
      checkUploadRequest({ ...png, sizeBytes: 10 * MiB }, "local")
    ).toEqual({ ok: true });
  });

  it("refuses a file over the purpose's limit", () => {
    expect(
      checkUploadRequest({ ...png, sizeBytes: 10 * MiB + 1 }, "local")
    ).toEqual({ ok: false, refusal: "too_large" });
  });

  it("refuses an empty or nonsensical size", () => {
    for (const sizeBytes of [0, -1, 1.5, Number.NaN]) {
      expect(checkUploadRequest({ ...png, sizeBytes }, "local")).toEqual({
        ok: false,
        refusal: "empty",
      });
    }
  });

  it("refuses a type the purpose doesn't allow", () => {
    for (const contentType of [
      "text/html",
      "image/svg+xml",
      "application/octet-stream",
      "",
      "image/png; charset=utf-8",
    ]) {
      expect(
        checkUploadRequest(
          { purpose: "test_upload", contentType, sizeBytes: 10 },
          "local"
        )
      ).toEqual({ ok: false, refusal: "type_not_allowed" });
    }
  });

  it("matches the declared type whatever its case or spacing", () => {
    expect(
      checkUploadRequest(
        { purpose: "test_upload", contentType: " Image/PNG ", sizeBytes: 10 },
        "local"
      )
    ).toEqual({ ok: true });
  });

  it("keeps test, video, and essay PDF uploads out of production while letting consent_form gate on capabilities", () => {
    expect(checkUploadRequest({ ...png, sizeBytes: 10 }, "production")).toEqual(
      { ok: false, refusal: "purpose_unavailable" }
    );
    expect(
      checkUploadRequest(
        { purpose: "entry_video", contentType: "video/mp4", sizeBytes: 10 },
        "production"
      )
    ).toEqual({ ok: false, refusal: "purpose_unavailable" });
    expect(
      checkUploadRequest(
        {
          purpose: "entry_document",
          contentType: "application/pdf",
          sizeBytes: 10,
        },
        "production"
      )
    ).toEqual({ ok: false, refusal: "purpose_unavailable" });
    expect(
      checkUploadRequest(
        {
          purpose: "consent_form",
          contentType: "application/pdf",
          sizeBytes: 10,
        },
        "production"
      )
    ).toEqual({ ok: true });
    for (const appEnv of ["local", "ci"] as const) {
      expect(checkUploadRequest({ ...png, sizeBytes: 10 }, appEnv).ok).toBe(
        true
      );
    }
  });

  it("checks the purpose before the type and the type before the size", () => {
    expect(
      checkUploadRequest(
        { purpose: "test_upload", contentType: "text/html", sizeBytes: 0 },
        "production"
      )
    ).toEqual({ ok: false, refusal: "purpose_unavailable" });
    expect(
      checkUploadRequest(
        { purpose: "test_upload", contentType: "text/html", sizeBytes: 0 },
        "local"
      )
    ).toEqual({ ok: false, refusal: "type_not_allowed" });
  });

  it("takes an offline payment's proof in production: a PDF or photo up to 10 MiB", () => {
    const proof = { purpose: "offline_payment_proof" } as const;
    for (const contentType of [
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
    ]) {
      expect(
        checkUploadRequest(
          { ...proof, contentType, sizeBytes: 10 * MiB },
          "production"
        )
      ).toEqual({ ok: true });
    }
    expect(
      checkUploadRequest(
        { ...proof, contentType: "application/pdf", sizeBytes: 10 * MiB + 1 },
        "production"
      )
    ).toEqual({ ok: false, refusal: "too_large" });
    expect(PURPOSE_RULES.offline_payment_proof.directUpload).toBe(false);
  });

  it("allows only types that are safe to serve back", () => {
    for (const rule of Object.values(PURPOSE_RULES)) {
      for (const type of rule.contentTypes) {
        expect(type).not.toMatch(/html|svg|xml|javascript/);
      }
    }
  });

  it.each([
    [
      "test_upload",
      true,
      ["image/png", "image/jpeg", "image/webp", "application/pdf"],
    ],
    ["cms_image", false, ["image/png", "image/jpeg", "image/webp"]],
    [
      "offline_payment_proof",
      false,
      ["image/png", "image/jpeg", "image/webp", "application/pdf"],
    ],
  ] as const)(
    "preserves the allowed uploads for %s",
    (purpose, directUpload, contentTypes) => {
      expect(PURPOSE_RULES[purpose]).toMatchObject({
        directUpload,
        contentTypes,
      });
      for (const contentType of ["image/heic", "image/heif"]) {
        expect(
          checkUploadRequest({ purpose, contentType, sizeBytes: 10 }, "local")
        ).toEqual({ ok: false, refusal: "type_not_allowed" });
      }
    }
  );
});

describe("normaliseContentType", () => {
  it("trims and lower-cases", () => {
    expect(normaliseContentType("  Application/PDF ")).toBe("application/pdf");
  });
});

describe("checkStoredObject", () => {
  const declared = { contentType: "image/png", sizeBytes: 1234 };

  it("accepts an object that matches what was declared", () => {
    expect(
      checkStoredObject(declared, { sizeBytes: 1234, contentType: "image/png" })
    ).toEqual({ ok: true });
  });

  it("notices a missing object", () => {
    expect(checkStoredObject(declared, null)).toEqual({
      ok: false,
      refusal: "upload_missing",
    });
  });

  it("refuses a different size", () => {
    expect(
      checkStoredObject(declared, { sizeBytes: 1235, contentType: "image/png" })
    ).toEqual({ ok: false, refusal: "size_mismatch" });
  });

  it("refuses a different or missing type", () => {
    for (const contentType of ["image/jpeg", null]) {
      expect(
        checkStoredObject(declared, { sizeBytes: 1234, contentType })
      ).toEqual({ ok: false, refusal: "type_mismatch" });
    }
  });

  it("compares types the way the request check does", () => {
    expect(
      checkStoredObject(declared, { sizeBytes: 1234, contentType: "IMAGE/PNG" })
    ).toEqual({ ok: true });
  });
});
