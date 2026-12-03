// #353: production's pilot takes pictures and typed essays only, and only
// once storage, scanning and image processing are switched on (the shared
// capability check, src/server/modules/files/domain/capabilities.ts). These
// tests run the harness with production's files config, the real sharp
// processor in its thread, and the fakes for everything else.

import { describe, expect, it } from "vitest";

import { entry, fileAsset, outbox } from "@/server/db/schema";
import { scoringWorld } from "@/server/modules/judging/blind-testing";
import type { FileProcessingStep } from "@/env.schema";
import { threadedImageProcessor } from "@/server/ports/media-thread";
import { createHarness, TEST_FILES, type Harness } from "@/test/harness";
import { webpMetadata, webpSize } from "@/test/webp";

import {
  confirmedAdult,
  ENTRY_TEXT,
  ESSAY_PDF_UPLOAD,
  PHOTO,
  putEntryImage,
  submittedImage,
  typedEssay,
  VIDEO_UPLOAD,
} from "../testing";

/** Production's files config with `steps` switched on. */
function production(h: Harness, steps: FileProcessingStep[]) {
  h.deps.files = {
    ...TEST_FILES,
    appEnv: "production",
    processing: { storage: true, steps },
  };
}

/** Pictures through real sharp, in its thread, as the media consumer runs them. */
function realImages(h: Harness) {
  const images = threadedImageProcessor();
  h.media.processImage = (input) => images.processImage(input);
}

const fileRows = (h: Harness) => h.db.select().from(fileAsset);

describe("the pilot's production files", () => {
  it("takes a participant's picture, sized and stripped of its GPS and camera", async () => {
    const h = await createHarness();
    production(h, ["scan", "images"]);
    realImages(h);
    const asha = await confirmedAdult(h);

    const code = await submittedImage(h, asha);
    await h.drain();

    const [row] = await h.db.select().from(entry);
    expect(row).toMatchObject({ code, status: "submitted" });
    const shown = await h.as(asha.actor).getEntry({ code });
    if (!shown.ok) throw new Error(JSON.stringify(shown));
    const display = await h.storage.get(shown.entry.picture!.url);
    if (!display.ok) throw new Error(display.error);
    const bytes = display.bytes;
    expect(webpSize(bytes)).toEqual({ width: 1600, height: 1200 });
    expect(webpMetadata(bytes)).toEqual([]);
    // Real sharp in its thread made it, not the fake.
    expect(h.media.processed).toEqual([]);
  });

  it("takes a coordinator's picture for a student, and a judge sees its display size", async () => {
    const h = await createHarness();
    production(h, ["scan", "images"]);
    realImages(h);
    // Its school's coordinator submits each student's picture.
    const w = await scoringWorld(h);
    const result = await h
      .as(w.judge)
      .getBlindEntry({ roundId: w.roundId, entryCode: w.code });
    if (!result.ok) throw new Error(result.error);
    const [media] = result.view.media;
    if (media?.kind !== "image") throw new Error("Missing image");
    expect(media.url).toContain("display_1600.webp");
    const display = await h.storage.get(media.url);
    if (!display.ok) throw new Error(display.error);
    expect(webpSize(display.bytes).width).toBe(1600);
    expect(webpMetadata(display.bytes)).toEqual([]);
  });

  it("takes a typed essay with nothing switched on", async () => {
    const h = await createHarness();
    production(h, []);
    const asha = await confirmedAdult(h, { disciplines: ["essay"] });

    await typedEssay(h, asha);

    expect(await fileRows(h)).toEqual([]);
  });

  it.each([
    ["nothing", []],
    ["images without scanning", ["images"]],
    ["scanning without images", ["scan"]],
  ] as const)(
    "starts no picture upload with %s switched on",
    async (_, steps) => {
      const h = await createHarness();
      production(h, [...steps]);
      const asha = await confirmedAdult(h);

      expect(
        await h.as(asha.actor).startEntryUpload({
          registrationId: asha.registrationId,
          discipline: "photography",
          file: { name: "dog.jpg", type: "image/jpeg", size: PHOTO.length },
        })
      ).toEqual({ ok: false, error: "storage_unavailable" });
      expect(await fileRows(h)).toEqual([]);
    }
  );

  it.each([
    ["a video", VIDEO_UPLOAD, ["videography"]],
    ["an essay PDF", ESSAY_PDF_UPLOAD, ["essay"]],
  ] as const)(
    "refuses %s before any file record or upload URL",
    async (_, upload, disciplines) => {
      const h = await createHarness();
      production(h, ["scan", "images"]);
      const asha = await confirmedAdult(h, { disciplines: [...disciplines] });

      expect(
        await h.as(asha.actor).startEntryUpload({
          registrationId: asha.registrationId,
          discipline: upload.discipline,
          file: {
            name: upload.name,
            type: upload.type,
            size: upload.bytes.length,
          },
        })
      ).toEqual({ ok: false, error: "storage_unavailable" });
      expect(await fileRows(h)).toEqual([]);
      expect(
        (await h.db.select().from(outbox)).map((row) => row.handler)
      ).not.toEqual(
        expect.arrayContaining([
          "files.process_video",
          "files.process_pdf",
          "files.scan_file",
        ])
      );
    }
  );

  it("refuses to complete an upload started before its processing was switched off", async () => {
    const h = await createHarness();
    production(h, ["scan", "images"]);
    const asha = await confirmedAdult(h);
    const request = await putEntryImage(h, asha);

    production(h, ["scan"]);
    expect(await h.as(asha.actor).completeEntryUpload(request)).toEqual({
      ok: false,
      error: "storage_unavailable",
    });
    const [file] = await fileRows(h);
    expect(file).toMatchObject({ status: "pending_upload" });
    expect(await h.db.select().from(entry)).toEqual([]);
  });

  it("refuses a direct upload that bypasses the entry rules", async () => {
    const h = await createHarness();
    production(h, ["scan", "images"]);
    const asha = await confirmedAdult(h);

    // entry_* purposes are presigned only through the Entries module.
    for (const purpose of ["entry_video", "entry_document"] as const) {
      expect(
        await h.as(asha.actor).requestUpload({
          purpose,
          contentType: "application/pdf",
          sizeBytes: 10,
        })
      ).toMatchObject({ ok: false, error: "purpose_unavailable" });
    }
    expect(await fileRows(h)).toEqual([]);
  });

  it("refuses an unauthorized start or completion", async () => {
    const h = await createHarness();
    production(h, ["scan", "images"]);
    const asha = await confirmedAdult(h);
    const stranger = await h.signIn(await h.seed.member());
    const request = await putEntryImage(h, asha);

    await expect(
      h.as(stranger).startEntryUpload({
        registrationId: asha.registrationId,
        discipline: "photography",
        file: { name: "dog.jpg", type: "image/jpeg", size: PHOTO.length },
      })
    ).rejects.toThrow();
    await expect(h.as(stranger).completeEntryUpload(request)).rejects.toThrow();
    await expect(
      h.as(h.visitor()).completeEntryUpload({ ...request, ...ENTRY_TEXT })
    ).rejects.toThrow();
  });
});
