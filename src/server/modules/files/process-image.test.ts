// The media job: once the scan passes, worker-media makes each image's
// derivatives. Driven through `h.drain()` after a real upload, with the
// scanner, storage and media fakes.
//
// Entries consumes files.file_processed and files.file_processing_failed to
// settle the entry's upload. CMS also consumes files.file_processed for post
// images. These tests check the file_processing row. The entry-outcomes and
// replace-entry-file tests check entry settlement through the outbox.

import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";
import exifr from "exifr";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  fileAsset,
  fileDerivative,
  fileProcessing,
  outbox,
} from "@/server/db/schema";
import { DEFAULT_RETRY_POLICY, drainUntilIdle } from "@/server/outbox";
import { unconfiguredMedia } from "@/server/ports/media";
import { sharpMediaProcessor } from "@/server/ports/media-sharp";
import { emit } from "@/server/outbox/emit";
import { EICAR_TEST_BYTES } from "@/test/eicar";
import { createHarness, TEST_FILES, type Harness } from "@/test/harness";
import { readMediaFixture } from "@/test/media-fixtures";
import { webpSize } from "@/test/webp";

import { isEntryFilePurpose, type FilePurpose } from "./domain/purposes";
import {
  acceptPendingUpload,
  preparePendingUpload,
  presignUpload,
} from "./use-cases/upload";

const JPEG = readMediaFixture("gpsJpeg");
const ROTATED_JPEG = readMediaFixture("rotatedJpeg");
const HEIC = readMediaFixture("iphoneHeic");
const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");

const sha256Of = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

async function pixelAt(bytes: Uint8Array, x: number, y: number) {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [data[at]!, data[at + 1]!, data[at + 2]!];
}

const near = (actual: number[], expected: number[]) =>
  actual.every((channel, i) => Math.abs(channel - expected[i]!) <= 24);

const RED = [220, 30, 30];

async function world() {
  return createHarness();
}

/** A member uploads `bytes` declared as `contentType` and completes it. */
async function upload(
  h: Harness,
  contentType: string,
  bytes: Uint8Array,
  purpose: FilePurpose = "test_upload"
) {
  const owner = await h.signIn(await h.seed.member());
  const requested =
    purpose === "test_upload"
      ? await h.as(owner).requestUpload({
          purpose,
          contentType,
          sizeBytes: bytes.length,
        })
      : await presignUpload(
          {
            clock: h.clock,
            actor: owner,
            storage: h.storage,
            files: h.deps.files,
            blindIndex: h.deps.blindIndex,
          },
          h.db,
          { purpose, contentType, sizeBytes: bytes.length }
        );
  if (!requested.ok) throw new Error(`refused: ${requested.error}`);
  const stored = await h.storage.put(
    requested.uploadUrl,
    bytes,
    requested.headers
  );
  if (!stored.ok) throw new Error(`not stored: ${stored.error}`);
  if (isEntryFilePurpose(purpose)) {
    await h.db.transaction(async (tx) => {
      const [file] = await tx
        .select()
        .from(fileAsset)
        .where(eq(fileAsset.id, requested.fileId));
      if (!file) throw new Error(`missing file ${requested.fileId}`);
      const prepared = await preparePendingUpload(
        { clock: h.clock, storage: h.storage },
        tx,
        file
      );
      if (!prepared.ok) throw new Error(`not prepared: ${prepared.error}`);
      await acceptPendingUpload(tx, h.clock, file);
    });
  } else {
    const completed = await h
      .as(owner)
      .completeUpload({ fileId: requested.fileId });
    if (!completed.ok) throw new Error(`not completed: ${completed.error}`);
  }
  return { owner, fileId: requested.fileId };
}

async function fileRow(h: Harness, fileId: string) {
  const [row] = await h.db
    .select()
    .from(fileAsset)
    .where(eq(fileAsset.id, fileId));
  if (!row) throw new Error(`no file ${fileId}`);
  return row;
}

async function storedBytes(
  h: Harness,
  file: Pick<typeof fileAsset.$inferSelect, "bucket" | "storageKey">
) {
  const stream = await h.storage.read({
    bucket: file.bucket,
    key: file.storageKey,
  });
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function useRealSharp(h: Harness) {
  const sharpImages = sharpMediaProcessor();
  h.deps.media = {
    processImage: (input) => sharpImages.processImage(input),
    processVideo: (input) => h.media.processVideo(input),
    processPdf: (input) => h.media.processPdf(input),
    stampImage: (input) => h.media.stampImage(input),
  };
}

async function processing(h: Harness, fileId: string) {
  const [row] = await h.db
    .select()
    .from(fileProcessing)
    .where(eq(fileProcessing.fileAssetId, fileId));
  return row ?? null;
}

async function derivatives(h: Harness, fileId: string) {
  return h.db
    .select()
    .from(fileDerivative)
    .where(eq(fileDerivative.fileAssetId, fileId))
    .orderBy(fileDerivative.kind);
}

async function mediaDeliveries(h: Harness) {
  return h.db
    .select({ status: outbox.status, attempts: outbox.attempts })
    .from(outbox)
    .where(eq(outbox.handler, "files.process_image"));
}

/** Emits files.processing_requested for `fileId` again, as a redelivery would. */
async function requestAgain(h: Harness, fileId: string) {
  await h.db.transaction((tx) =>
    emit(tx, h.clock, {
      type: "files.processing_requested",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId },
    })
  );
}

describe("the media job", () => {
  it("makes a clean image's derivatives once its scan passes", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);
    h.clock.advance({ minutes: 1 });

    await h.drain();

    expect(await processing(h, fileId)).toMatchObject({
      status: "done",
      errorCode: null,
      attempts: 1,
      finishedAt: h.clock.now(),
    });
    const rows = await derivatives(h, fileId);
    expect(rows).toMatchObject([
      {
        kind: "display_1600",
        width: 1600,
        height: 1200,
        contentType: "image/webp",
        bucket: TEST_FILES.bucket,
        storageKey: `local/derived/${fileId}/display_1600.webp`,
        createdAt: h.clock.now(),
      },
      {
        kind: "thumb_320",
        width: 320,
        height: 240,
        contentType: "image/webp",
        bucket: TEST_FILES.bucket,
        storageKey: `local/derived/${fileId}/thumb_320.webp`,
      },
    ]);
    for (const row of rows) {
      const stored = await h.storage.head({
        bucket: row.bucket,
        key: row.storageKey,
      });
      expect(stored).toEqual({
        sizeBytes: row.sizeBytes,
        contentType: "image/webp",
      });
    }
    expect(h.media.processed).toEqual([
      {
        bytes: JPEG,
        kinds: ["thumb_320", "display_1600"],
        stripOriginal: true,
      },
    ]);
    const row = await fileRow(h, fileId);
    const raw = await storedBytes(h, row);
    expect(raw).not.toEqual(JPEG);
    expect(row.sizeBytes).toBe(raw.length);
    expect(row.sha256).toBe(sha256Of(raw));
  });

  it("stores the bytes the media processor made", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);

    await h.drain();

    const [display] = await derivatives(h, fileId);
    const object = await h.storage.read({
      bucket: display!.bucket,
      key: display!.storageKey,
    });
    const bytes = new Uint8Array(await new Response(object).arrayBuffer());
    expect(webpSize(bytes)).toEqual({ width: 1600, height: 1200 });
  });

  it("never returns a derivative when the media processor is unavailable", async () => {
    const h = await world();
    const { owner, fileId } = await upload(h, "image/jpeg", JPEG);
    h.deps.media = unconfiguredMedia;
    await h.drain();
    expect(await processing(h, fileId)).toMatchObject({ status: "queued" });
    expect(await derivatives(h, fileId)).toEqual([]);
    expect(
      await h.as(owner).getFileDerivativeUrl({ fileId, kind: "display_1600" })
    ).toMatchObject({ ok: false });
  });

  it("records why an image can't be processed, and makes nothing", async () => {
    const h = await world();
    h.media.failNext(1, "media_decode_failed");
    const { fileId } = await upload(h, "image/jpeg", JPEG);

    expect(await h.drain()).toMatchObject({ failed: 0 });

    expect(await processing(h, fileId)).toMatchObject({
      status: "failed",
      errorCode: "media_decode_failed",
      finishedAt: h.clock.now(),
    });
    expect(await derivatives(h, fileId)).toEqual([]);
    expect(
      h.storage.keys(TEST_FILES.bucket).filter((key) => key.includes("derived"))
    ).toEqual([]);
  });

  it("retries an image deadline without publishing any derivatives", async () => {
    const h = await world();
    h.media.failNext(1, "media_timeout");
    const { owner, fileId } = await upload(h, "image/jpeg", JPEG);

    await h.drain();

    expect(await processing(h, fileId)).toMatchObject({
      status: "queued",
      attempts: 1,
    });
    expect(await mediaDeliveries(h)).toEqual([
      { status: "pending", attempts: 1 },
    ]);
    expect(await derivatives(h, fileId)).toEqual([]);
    expect(
      await h.as(owner).getFileDerivativeUrl({ fileId, kind: "display_1600" })
    ).toMatchObject({ ok: false });

    h.clock.advance({ seconds: 30 });
    await h.drain();

    expect(await processing(h, fileId)).toMatchObject({
      status: "done",
      attempts: 2,
    });
    expect(await derivatives(h, fileId)).toHaveLength(2);
  });

  it("records the deadline as the terminal reason when image retries run out", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);
    h.media.failNext(DEFAULT_RETRY_POLICY.maxAttempts, "media_timeout");

    for (
      let attempt = 0;
      attempt < DEFAULT_RETRY_POLICY.maxAttempts;
      attempt++
    ) {
      await h.drain();
      h.clock.advance({ minutes: 30 });
    }

    expect(await processing(h, fileId)).toMatchObject({
      status: "failed",
      errorCode: "media_timeout",
      attempts: DEFAULT_RETRY_POLICY.maxAttempts,
    });
    expect(await derivatives(h, fileId)).toEqual([]);
  });

  it("queues nothing for a clean file that gets no derivatives", async () => {
    const h = await world();
    const { fileId } = await upload(h, "application/pdf", PDF);

    await h.drain();

    expect((await h.db.select().from(fileAsset))[0]).toMatchObject({
      id: fileId,
      status: "clean",
    });
    expect(await processing(h, fileId)).toBeNull();
    expect(await mediaDeliveries(h)).toEqual([]);
    expect(h.media.processed).toEqual([]);
  });

  describe("before the scan passes", () => {
    it("queues nothing for a file that hasn't been scanned", async () => {
      const h = await world();
      h.scanner.failNext(1);
      const { fileId } = await upload(h, "image/jpeg", JPEG);

      await h.drain();

      expect((await h.db.select().from(fileAsset))[0]).toMatchObject({
        id: fileId,
        status: "scanning",
      });
      expect(await processing(h, fileId)).toBeNull();
      expect(await mediaDeliveries(h)).toEqual([]);
      expect(h.media.processed).toEqual([]);
    });

    it("queues nothing for a quarantined file", async () => {
      const h = await world();
      const { fileId } = await upload(h, "image/png", EICAR_TEST_BYTES);

      await h.drain();

      expect((await h.db.select().from(fileAsset))[0]).toMatchObject({
        id: fileId,
        status: "quarantined",
      });
      expect(await processing(h, fileId)).toBeNull();
      expect(await mediaDeliveries(h)).toEqual([]);
      expect(h.media.processed).toEqual([]);
    });

    it("processes nothing when asked about a file that isn't clean", async () => {
      const h = await world();
      h.scanner.failNext(1);
      const { fileId } = await upload(h, "image/jpeg", JPEG);
      await h.drain();

      await requestAgain(h, fileId);
      // The media job, and the entries handler, which finds no entry.
      expect(await h.drain()).toMatchObject({ dispatched: 2, failed: 0 });

      expect(h.media.processed).toEqual([]);
      expect(await derivatives(h, fileId)).toEqual([]);
    });
  });

  it("records nothing for a file that stops being clean while it is processed", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);
    const beforeRow = await fileRow(h, fileId);
    const media = h.deps.media;
    h.deps.media = {
      processPdf: (input) => media.processPdf(input),
      stampImage: (input) => media.stampImage(input),
      processVideo: (input) => media.processVideo(input),
      async processImage(input) {
        const result = await media.processImage(input);
        // Clean only ever leaves for deleted (domain/file-status.ts).
        await h.db
          .update(fileAsset)
          .set({ status: "deleted" })
          .where(eq(fileAsset.id, fileId));
        await h.storage.delete({
          bucket: beforeRow.bucket,
          key: beforeRow.storageKey,
        });
        return result;
      },
    };

    await h.drain();

    expect(await derivatives(h, fileId)).toEqual([]);
    expect(await processing(h, fileId)).toMatchObject({ status: "queued" });
    // Never resurrect a deleted original object or mutate its metadata.
    expect(
      await h.storage.head({
        bucket: beforeRow.bucket,
        key: beforeRow.storageKey,
      })
    ).toBeNull();
    expect(await fileRow(h, fileId)).toMatchObject({
      status: "deleted",
      sizeBytes: JPEG.length,
      sha256: sha256Of(JPEG),
    });
  });

  it("makes each derivative once when the job is delivered twice", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);
    await h.drain();
    const finished = await processing(h, fileId);
    const made = await derivatives(h, fileId);

    h.clock.advance({ minutes: 5 });
    await requestAgain(h, fileId);
    await h.drain();
    await h.drain();

    expect(h.media.processed).toHaveLength(1);
    // Finished once: a redelivery neither touches the job nor remakes a
    // derivative, so it can't announce the outcome a second time.
    expect(await processing(h, fileId)).toEqual(finished);
    expect(finished).toMatchObject({ status: "done", attempts: 1 });
    expect(await derivatives(h, fileId)).toEqual(made);
    expect(made).toHaveLength(2);
  });

  it("retries a processor that fails without a verdict, then records the failure", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);
    h.deps.media = {
      processPdf: () => Promise.reject(new Error("unused")),
      stampImage: () => Promise.reject(new Error("unused")),
      processVideo: () => Promise.reject(new Error("unused")),
      processImage: () =>
        Promise.reject(new Error("worker-media ran out of memory")),
    };

    await h.drain();
    expect(await processing(h, fileId)).toMatchObject({
      status: "queued",
      attempts: 1,
    });
    for (
      let attempt = 2;
      attempt <= DEFAULT_RETRY_POLICY.maxAttempts;
      attempt += 1
    ) {
      h.clock.advance({ minutes: 30 });
      await h.drain();
    }

    expect(await processing(h, fileId)).toMatchObject({
      status: "failed",
      errorCode: "processing_error",
      attempts: DEFAULT_RETRY_POLICY.maxAttempts,
    });
    expect(await mediaDeliveries(h)).toEqual([
      { status: "failed", attempts: DEFAULT_RETRY_POLICY.maxAttempts },
    ]);
  });

  it("records a failed outcome when it can never write the derivatives", async () => {
    const h = await world();
    const { fileId } = await upload(h, "image/jpeg", JPEG);
    h.storage.write = async () => {
      throw new Error("The object store is unavailable");
    };

    for (
      let attempt = 1;
      attempt <= DEFAULT_RETRY_POLICY.maxAttempts;
      attempt += 1
    ) {
      await h.drain();
      h.clock.advance({ minutes: 30 });
    }

    expect(await processing(h, fileId)).toMatchObject({
      status: "failed",
      errorCode: "processing_error",
      attempts: DEFAULT_RETRY_POLICY.maxAttempts,
    });
    expect(await derivatives(h, fileId)).toEqual([]);
    expect(await mediaDeliveries(h)).toEqual([
      { status: "failed", attempts: DEFAULT_RETRY_POLICY.maxAttempts },
    ]);
  });

  describe("the media queue", () => {
    it("is left alone by the default relay", async () => {
      const h = await world();
      const { fileId } = await upload(h, "image/jpeg", JPEG);

      // The local drain route: the default and Scan queues, not media.
      await drainUntilIdle(h.deps, { queue: ["default", "scan"] });

      expect(await mediaDeliveries(h)).toEqual([
        { status: "pending", attempts: 0 },
      ]);
      expect(await processing(h, fileId)).toMatchObject({ status: "queued" });
    });

    it("runs only the media job in worker-media", async () => {
      const h = await world();
      const { fileId } = await upload(h, "image/jpeg", JPEG);
      await drainUntilIdle(h.deps, { queue: "media" });

      // Not scanned yet, so nothing was queued for worker-media.
      expect(await processing(h, fileId)).toBeNull();
      await drainUntilIdle(h.deps, { queue: "scan" });
      await drainUntilIdle(h.deps, { queue: "media" });

      expect(await processing(h, fileId)).toMatchObject({ status: "done" });
      const scans = await h.db
        .select({ status: outbox.status })
        .from(outbox)
        .where(
          and(
            eq(outbox.handler, "files.scan_file"),
            eq(outbox.status, "dispatched")
          )
        );
      expect(scans).toHaveLength(1);
    });
  });

  describe("stripping EXIF/IPTC/XMP/GPS from raw private image uploads (real sharp)", () => {
    it.each(["entry_image", "adoption_photo"] as const)(
      "strips GPS and camera metadata from %s raw originals and updates size_bytes and sha256",
      async (purpose) => {
        const h = await world();
        useRealSharp(h);
        const { fileId } = await upload(h, "image/jpeg", JPEG, purpose);
        await h.drain();

        expect(await processing(h, fileId)).toMatchObject({ status: "done" });
        const row = await fileRow(h, fileId);
        const raw = await storedBytes(h, row);
        const meta = await sharp(raw).metadata();
        expect(meta).toMatchObject({
          format: "jpeg",
          width: 2000,
          height: 1500,
          space: "srgb",
        });
        expect(meta.exif).toBeUndefined();
        expect(meta.xmp).toBeUndefined();
        expect(meta.iptc).toBeUndefined();
        expect(meta.icc).toBeUndefined();
        expect(meta.orientation).toBeUndefined();
        expect(
          await exifr.parse(Buffer.from(raw), {
            gps: true,
            tiff: true,
            xmp: true,
            iptc: true,
          })
        ).toBeUndefined();
        expect(row.sizeBytes).toBe(raw.length);
        expect(row.sha256).toBe(sha256Of(raw));
        expect(row.sha256).not.toBe(sha256Of(JPEG));
        expect(
          await h.storage.head({ bucket: row.bucket, key: row.storageKey })
        ).toEqual({
          sizeBytes: raw.length,
          contentType: "image/jpeg",
        });
      }
    );

    it.each(["artwork_condition_photo", "consent_form"] as const)(
      "strips GPS and camera metadata from %s image uploads without creating derivatives",
      async (purpose) => {
        const h = await world();
        useRealSharp(h);
        const { fileId } = await upload(h, "image/jpeg", JPEG, purpose);
        await h.drain();

        expect(await processing(h, fileId)).toMatchObject({
          status: "done",
          errorCode: null,
        });
        expect(await derivatives(h, fileId)).toEqual([]);

        const row = await fileRow(h, fileId);
        const raw = await storedBytes(h, row);
        const meta = await sharp(raw).metadata();
        expect(meta.exif).toBeUndefined();
        expect(meta.xmp).toBeUndefined();
        expect(meta.iptc).toBeUndefined();
        expect(meta.orientation).toBeUndefined();
        expect(
          await exifr.parse(Buffer.from(raw), {
            gps: true,
            tiff: true,
            xmp: true,
            iptc: true,
          })
        ).toBeUndefined();
        expect(row.sizeBytes).toBe(raw.length);
        expect(row.sha256).toBe(sha256Of(raw));
      }
    );

    it("preserves visual orientation in the stored raw bytes of a rotated JPEG", async () => {
      const h = await world();
      useRealSharp(h);
      const { fileId } = await upload(
        h,
        "image/jpeg",
        ROTATED_JPEG,
        "entry_image"
      );
      await h.drain();

      const row = await fileRow(h, fileId);
      const raw = await storedBytes(h, row);
      const meta = await sharp(raw).metadata();
      expect(meta).toMatchObject({ format: "jpeg", width: 400, height: 600 });
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      expect(near(await pixelAt(raw, 390, 10), RED)).toBe(true);
      expect(near(await pixelAt(raw, 10, 10), RED)).toBe(false);
      expect(row.sizeBytes).toBe(raw.length);
      expect(row.sha256).toBe(sha256Of(raw));
    });

    it("strips GPS from a HEIC upload, converts it to upright JPEG, and updates content_type, size_bytes and sha256", async () => {
      const h = await world();
      useRealSharp(h);
      const { fileId } = await upload(
        h,
        "image/heic",
        HEIC,
        "artwork_condition_photo"
      );
      await h.drain();

      expect(await processing(h, fileId)).toMatchObject({ status: "done" });
      expect(await derivatives(h, fileId)).toEqual([]);

      const row = await fileRow(h, fileId);
      const raw = await storedBytes(h, row);
      const meta = await sharp(raw).metadata();
      expect(meta).toMatchObject({
        format: "jpeg",
        width: 700,
        height: 1100,
        space: "srgb",
      });
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      expect(
        await exifr.parse(Buffer.from(raw), {
          gps: true,
          tiff: true,
          xmp: true,
          iptc: true,
        })
      ).toBeUndefined();
      expect(row.contentType).toBe("image/jpeg");
      expect(row.sizeBytes).toBe(raw.length);
      expect(row.sha256).toBe(sha256Of(raw));
      expect(
        await h.storage.head({ bucket: row.bucket, key: row.storageKey })
      ).toEqual({
        sizeBytes: raw.length,
        contentType: "image/jpeg",
      });
    });

    it("does not mutate non-image PDF consent forms", async () => {
      const h = await world();
      useRealSharp(h);
      const { fileId } = await upload(
        h,
        "application/pdf",
        PDF,
        "consent_form"
      );
      await h.drain();

      expect(await processing(h, fileId)).toBeNull();
      const row = await fileRow(h, fileId);
      const raw = await storedBytes(h, row);
      expect(raw).toEqual(PDF);
      expect(row.sizeBytes).toBe(PDF.length);
      expect(row.sha256).toBe(sha256Of(PDF));
      expect(row.contentType).toBe("application/pdf");
    });

    it("recovers cleanly on retry even if storage was already overwritten with stripped bytes", async () => {
      const h = await world();
      useRealSharp(h);
      const { fileId } = await upload(
        h,
        "image/jpeg",
        ROTATED_JPEG,
        "artwork_condition_photo"
      );

      // Fail once right after overwriting the private object, simulating a
      // crash before DB commit; the retry must re-process the already-stripped
      // image cleanly without double-rotating and commit matching metadata.
      const originalWrite = h.storage.write.bind(h.storage);
      let failOnce = true;
      h.storage.write = async (input) => {
        await originalWrite(input);
        if (failOnce) {
          failOnce = false;
          throw new Error("Simulated transient crash after storage overwrite");
        }
      };

      await h.drain();
      expect(await processing(h, fileId)).toMatchObject({
        status: "queued",
        attempts: 1,
      });

      h.clock.advance({ seconds: 30 });
      await h.drain();

      expect(await processing(h, fileId)).toMatchObject({
        status: "done",
        attempts: 2,
      });
      const row = await fileRow(h, fileId);
      const raw = await storedBytes(h, row);
      const meta = await sharp(raw).metadata();
      expect(meta).toMatchObject({ format: "jpeg", width: 400, height: 600 });
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      expect(near(await pixelAt(raw, 390, 10), RED)).toBe(true);
      expect(near(await pixelAt(raw, 10, 10), RED)).toBe(false);
      expect(row.sizeBytes).toBe(raw.length);
      expect(row.sha256).toBe(sha256Of(raw));
    });
  });

  describe("minimum artwork image resolution (entries.minArtworkShortEdgePx)", () => {
    async function jpegOf(width: number, height: number): Promise<Uint8Array> {
      const buffer = await sharp({
        create: { width, height, channels: 3, background: "#3a7" },
      })
        .jpeg()
        .toBuffer();
      return new Uint8Array(buffer);
    }

    it("accepts small entry_image uploads when the setting is 0 (disabled)", async () => {
      const h = await world();
      useRealSharp(h);
      const small = await jpegOf(400, 800);
      const { fileId } = await upload(h, "image/jpeg", small, "entry_image");

      await h.drain();

      expect(await processing(h, fileId)).toMatchObject({
        status: "done",
        errorCode: null,
      });
      expect(await derivatives(h, fileId)).toHaveLength(2);
    });

    it("rejects a 400x800 entry_image cleanly with resolution_too_low when set to 600, without retrying", async () => {
      const h = await world();
      useRealSharp(h);
      await h.settings.set("entries.minArtworkShortEdgePx", 600);
      const small = await jpegOf(400, 800);
      const { fileId } = await upload(h, "image/jpeg", small, "entry_image");

      expect(await h.drain()).toMatchObject({ failed: 0 });

      expect(await processing(h, fileId)).toMatchObject({
        status: "failed",
        errorCode: "resolution_too_low",
        attempts: 1,
        finishedAt: h.clock.now(),
      });
      expect(await mediaDeliveries(h)).toEqual([
        { status: "dispatched", attempts: 1 },
      ]);
      expect(await derivatives(h, fileId)).toEqual([]);
      expect(
        h.storage
          .keys(TEST_FILES.bucket)
          .filter((key) => key.includes("derived"))
      ).toEqual([]);
      const row = await fileRow(h, fileId);
      expect(await storedBytes(h, row)).toEqual(small);
    });

    it("rejects a rotated JPEG entry_image whose upright short edge is below 600", async () => {
      const h = await world();
      useRealSharp(h);
      await h.settings.set("entries.minArtworkShortEdgePx", 600);
      const { fileId } = await upload(
        h,
        "image/jpeg",
        ROTATED_JPEG,
        "entry_image"
      );

      await h.drain();

      expect(await processing(h, fileId)).toMatchObject({
        status: "failed",
        errorCode: "resolution_too_low",
        attempts: 1,
      });
      expect(await derivatives(h, fileId)).toEqual([]);
    });

    it.each([
      [600, 800],
      [800, 600],
    ] as const)(
      "accepts a %dx%d entry_image when entries.minArtworkShortEdgePx is 600",
      async (width, height) => {
        const h = await world();
        useRealSharp(h);
        await h.settings.set("entries.minArtworkShortEdgePx", 600);
        const { fileId } = await upload(
          h,
          "image/jpeg",
          await jpegOf(width, height),
          "entry_image"
        );

        await h.drain();

        expect(await processing(h, fileId)).toMatchObject({
          status: "done",
          errorCode: null,
        });
        expect(await derivatives(h, fileId)).toHaveLength(2);
      }
    );

    it.each([
      "adoption_photo",
      "consent_form",
      "artwork_condition_photo",
      "cms_image",
      "test_upload",
    ] as const)(
      "bypasses entries.minArtworkShortEdgePx for non-artwork %s uploads",
      async (purpose) => {
        const h = await world();
        useRealSharp(h);
        await h.settings.set("entries.minArtworkShortEdgePx", 600);
        const { fileId } = await upload(
          h,
          "image/jpeg",
          await jpegOf(400, 800),
          purpose
        );

        await h.drain();

        expect(await processing(h, fileId)).toMatchObject({
          status: "done",
          errorCode: null,
        });
      }
    );
  });
});
