// The shared media jobs: derived copies of clean images, videos and essay
// PDFs, plus EXIF/IPTC/XMP/GPS stripping of clean private image originals.
//
//   scan passes  → queueMediaWork, in the scan's transaction: a
//                  file_processing row (queued) and a
//                  files.processing_requested event (an image) or a
//                  files.video_processing_requested or files.pdf_processing_requested,
//                  when the file's purpose and type need media work
//                  (./domain/media-work.ts)
//   worker-media → processImageAsset, the files.process_image handler, or
//                  processVideoAsset (./process-video.ts), the
//                  files.process_video handler, or processPdfAsset, the
//                  files.process_pdf handler, all on the media queue
//                  (src/server/outbox/queues.ts): reads the original, makes
//                  any derivatives with the MediaProcessor (and for images,
//                  an auto-oriented metadata-stripped original), stores
//                  derivatives, then in one transaction overwrites the
//                  private image original (updating size_bytes, sha256 and
//                  content_type), records file_derivative rows and marks the
//                  job done, emitting files.file_processed
//
// A MediaError (a type it can't decode, corrupt pixels, too many pixels, a
// clip too long) is final: the job is marked failed with its code and
// emits files.file_processing_failed. Anything else (storage, the worker
// itself) throws, so the relay retries with backoff; on the last try the
// job is marked failed with processing_error before it throws.
//
// Delivery is at least once, so it is safe to repeat: only a clean file with
// a queued job is processed, and the job is finished only if it is still
// queued. A second run rewrites the same objects and changes no row.
//
// Loads under plain Node (the worker): relative imports only.

import { createHash } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import {
  fileAsset,
  fileDerivative,
  fileProcessing,
  type FileAssetRow,
} from "../../db/schema";
import { uuidv7 } from "../../ids";
import { emit } from "../../outbox/emit";
import { DEFAULT_RETRY_POLICY } from "../../outbox/retry-policy";
import type { Clock } from "../../ports/clock";
import {
  MediaError,
  type FileProcessingErrorCode,
  type MediaProcessor,
  type SanitizedOriginal,
} from "../../ports/media";
import type { Settings } from "../../ports/settings";
import type { ObjectStorage } from "../../ports/storage";
import type { StoredDerivativeKind } from "./domain/derivatives";
import {
  derivativeKeyFor,
  derivativeKindsFor,
  mediaJobFor,
} from "./domain/media-work";
import { storagePrefixOf } from "./domain/storage-key";

export type MediaJobDeps = {
  db: AppDb;
  clock: Clock;
  storage: ObjectStorage;
  media: MediaProcessor;
};

export type ImageJobDeps = MediaJobDeps & {
  settings: Settings;
};

/**
 * Queues the file's media job if it gets derivatives. Call it in the
 * transaction that marks the file clean, or with an already-clean legacy
 * PDF held under share lock: never before its scan passes. Returns whether
 * it queued a job.
 */
export async function queueMediaWork(
  tx: AppDb,
  clock: Clock,
  file: Pick<FileAssetRow, "id" | "purpose" | "contentType">
): Promise<boolean> {
  const job = mediaJobFor(file);
  if (job === null) return false;
  const now = clock.now();
  const queued = await tx
    .insert(fileProcessing)
    .values({ fileAssetId: file.id, queuedAt: now, updatedAt: now })
    .onConflictDoNothing()
    .returning({ id: fileProcessing.fileAssetId });
  if (queued.length === 0) return false;
  await emit(tx, clock, {
    type: (
      {
        image: "files.processing_requested",
        video: "files.video_processing_requested",
        pdf: "files.pdf_processing_requested",
      } as const
    )[job],
    aggregate: { type: "file_asset", id: file.id },
    payload: { fileId: file.id },
  });
  return true;
}

export async function processImageAsset(
  deps: ImageJobDeps,
  { attempt, payload }: { attempt: number; payload: { fileId: string } }
): Promise<void> {
  const file = await startJob(deps, payload.fileId);
  if (!file) return;
  await settleMediaJob(deps, file, attempt, async () => {
    const minShortEdgePx =
      file.purpose === "entry_image"
        ? await deps.settings.get("entries.minArtworkShortEdgePx")
        : 0;
    const bytes = await readAll(
      await deps.storage.read({ bucket: file.bucket, key: file.storageKey })
    );
    const result = await deps.media
      .processImage({
        bytes,
        kinds: derivativeKindsFor(file),
        stripOriginal: true,
        ...(minShortEdgePx > 0 ? { minShortEdgePx } : {}),
      })
      .catch((error: unknown) => {
        // The child is already dead. Retry with backoff and retain the
        // specific timeout reason if the final attempt also times out.
        if (
          error instanceof MediaError &&
          error.code === "media_timeout" &&
          attempt < DEFAULT_RETRY_POLICY.maxAttempts
        ) {
          throw new Error("Image processing exceeded its deadline", {
            cause: error,
          });
        }
        throw error;
      });
    if (
      !result.sanitizedOriginal ||
      result.sanitizedOriginal.bytes.length === 0
    ) {
      throw new Error(
        `Image processor returned no sanitized original for file ${file.id}`
      );
    }
    return {
      derivatives: result.derivatives.map((derivative) => ({
        ...derivative,
        durationMs: null,
      })),
      sanitizedOriginal: result.sanitizedOriginal,
    };
  });
}

/** One derived copy made, to store and record. */
export type MadeDerivative = {
  kind: StoredDerivativeKind;
  contentType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  bytes: Uint8Array;
};

/** Output of a media job: derivatives plus an optional metadata-stripped original. */
export type MadeMediaOutput = {
  derivatives: readonly MadeDerivative[];
  sanitizedOriginal?: SanitizedOriginal;
};

/**
 * Runs `make` and stores what it made; a MediaError fails the job for good,
 * anything else is thrown for the relay to retry, and fails the job with
 * processing_error on its last try.
 */
export async function settleMediaJob(
  deps: MediaJobDeps,
  file: FileAssetRow,
  attempt: number,
  make: () => Promise<readonly MadeDerivative[] | MadeMediaOutput>
): Promise<void> {
  try {
    const made = await make();
    const output: MadeMediaOutput = Array.isArray(made)
      ? { derivatives: made }
      : (made as MadeMediaOutput);
    await storeDerivatives(deps, file, output);
  } catch (error) {
    if (error instanceof MediaError) {
      await finishFailed(deps, file.id, error.code);
      return;
    }
    if (attempt >= DEFAULT_RETRY_POLICY.maxAttempts) {
      await finishFailed(deps, file.id, "processing_error");
    }
    throw error;
  }
}

/**
 * The file, if it is clean and its job is still queued, after counting
 * this attempt; otherwise null: nothing to do.
 */
export async function startJob(
  { db, clock }: MediaJobDeps,
  fileId: string
): Promise<FileAssetRow | null> {
  const [file] = await db
    .select()
    .from(fileAsset)
    .where(eq(fileAsset.id, fileId));
  if (!file || file.status !== "clean") return null;
  const started = await db
    .update(fileProcessing)
    .set({
      attempts: sql`${fileProcessing.attempts} + 1`,
      updatedAt: clock.now(),
    })
    .where(
      and(
        eq(fileProcessing.fileAssetId, fileId),
        eq(fileProcessing.status, "queued")
      )
    )
    .returning({ id: fileProcessing.fileAssetId });
  return started.length > 0 ? file : null;
}

export async function readAll(
  stream: ReadableStream<Uint8Array>
): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Writes derivative objects first, then in one transaction verifies the file
 * is still clean and the job is still queued, overwrites the private original
 * if `sanitizedOriginal` was produced (atomically updating `size_bytes`,
 * `sha256` and `content_type`), inserts derivative rows and marks the job
 * done. Holding `FOR UPDATE` when rewriting the original ensures a file that
 * left `clean` (e.g. deleted) never has its object resurrected or mutated.
 */
async function storeDerivatives(
  { db, clock, storage }: MediaJobDeps,
  file: FileAssetRow,
  { derivatives, sanitizedOriginal }: MadeMediaOutput
): Promise<void> {
  const prefix = storagePrefixOf(file);
  const now = clock.now();
  const rows: (typeof fileDerivative.$inferInsert)[] = [];
  for (const derivative of derivatives) {
    const key = derivativeKeyFor({
      prefix,
      fileId: file.id,
      kind: derivative.kind,
    });
    await storage.write({
      bucket: file.bucket,
      key,
      body: derivative.bytes,
      contentType: derivative.contentType,
    });
    rows.push({
      id: uuidv7(now),
      fileAssetId: file.id,
      kind: derivative.kind,
      bucket: file.bucket,
      storageKey: key,
      contentType: derivative.contentType,
      width: derivative.width,
      height: derivative.height,
      durationMs: derivative.durationMs,
      sizeBytes: derivative.bytes.length,
      createdAt: now,
    });
  }
  await db.transaction(async (tx) => {
    // The file may have left clean (for deleted) while it was processed;
    // held until commit, so it can't leave while its original/derivatives go in.
    const [still] = await tx
      .select({ status: fileAsset.status })
      .from(fileAsset)
      .where(eq(fileAsset.id, file.id))
      .for(sanitizedOriginal ? "update" : "share");
    if (still?.status !== "clean") return;
    if (!(await finish(tx, now, file.id, { status: "done" }))) return;
    if (sanitizedOriginal) {
      await storage.write({
        bucket: file.bucket,
        key: file.storageKey,
        body: sanitizedOriginal.bytes,
        contentType: sanitizedOriginal.contentType,
      });
      const sha256 = createHash("sha256")
        .update(sanitizedOriginal.bytes)
        .digest("hex");
      await tx
        .update(fileAsset)
        .set({
          sizeBytes: sanitizedOriginal.bytes.length,
          sha256,
          contentType: sanitizedOriginal.contentType,
          updatedAt: now,
        })
        .where(eq(fileAsset.id, file.id));
    }
    if (rows.length > 0) await tx.insert(fileDerivative).values(rows);
    await emit(tx, clock, {
      type: "files.file_processed",
      aggregate: { type: "file_asset", id: file.id },
      payload: { fileId: file.id },
    });
  });
}

async function finishFailed(
  { db, clock }: MediaJobDeps,
  fileId: string,
  code: FileProcessingErrorCode
): Promise<void> {
  const now = clock.now();
  await db.transaction(async (tx) => {
    if (!(await finish(tx, now, fileId, { status: "failed", code }))) return;
    await emit(tx, clock, {
      type: "files.file_processing_failed",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId, code },
    });
  });
}

/** Ends the job if it is still queued; false if it had ended already. */
async function finish(
  tx: AppDb,
  now: Date,
  fileId: string,
  outcome:
    | { status: "done" }
    | { status: "failed"; code: FileProcessingErrorCode }
): Promise<boolean> {
  const finished = await tx
    .update(fileProcessing)
    .set({
      status: outcome.status,
      errorCode: outcome.status === "failed" ? outcome.code : null,
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(fileProcessing.fileAssetId, fileId),
        eq(fileProcessing.status, "queued")
      )
    )
    .returning({ id: fileProcessing.fileAssetId });
  return finished.length > 0;
}
