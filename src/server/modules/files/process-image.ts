// The shared media jobs: derived copies of clean images, videos and essay PDFs.
//
//   scan passes  → queueMediaWork, in the scan's transaction: a
//                  file_processing row (queued) and a
//                  files.processing_requested event (an image) or a
//                  files.video_processing_requested or files.pdf_processing_requested, only
//                  if the file's purpose and type get derivatives
//                  (./domain/media-work.ts)
//   worker-media → processImageAsset, the files.process_image handler, or
//                  processVideoAsset (./process-video.ts), the
//                  files.process_video handler, or processPdfAsset, the
//                  files.process_pdf handler, all on the media queue
//                  (src/server/outbox/queues.ts): reads the original, makes
//                  the derivatives with the MediaProcessor, stores them,
//                  then records the file_derivative rows and marks the job
//                  done, emitting files.file_processed
//
// A MediaError (a type it can't decode, corrupt pixels, too many pixels, a
// clip too long) is final: the job is marked failed with its code and
// emits files.file_processing_failed. An image's media_timeout (its
// 30-second limit, #353) is retried like any other failure, and is final
// only on the last try. Anything else (storage, the worker
// itself) throws, so the relay retries with backoff; on the last try the
// job is marked failed with processing_error before it throws.
//
// Delivery is at least once, so it is safe to repeat: only a clean file with
// a queued job is processed, and the job is finished only if it is still
// queued. A second run rewrites the same objects and changes no row.
//
// Loads under plain Node (the worker): relative imports only.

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
  type MediaErrorCode,
  type MediaProcessor,
} from "../../ports/media";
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
  deps: MediaJobDeps,
  { attempt, payload }: { attempt: number; payload: { fileId: string } }
): Promise<void> {
  const file = await startJob(deps, payload.fileId);
  if (!file) return;
  await settleMediaJob(
    deps,
    file,
    attempt,
    async () => {
      const bytes = await readAll(
        await deps.storage.read({ bucket: file.bucket, key: file.storageKey })
      );
      const result = await deps.media.processImage({
        bytes,
        kinds: derivativeKindsFor(file),
      });
      return result.derivatives.map((derivative) => ({
        ...derivative,
        durationMs: null,
      }));
      // A timed-out image is tried again; nothing of it is visible meanwhile.
    },
    ["media_timeout"]
  );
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

/**
 * Runs `make` and stores what it made; a MediaError fails the job for good,
 * anything else is thrown for the relay to retry, and fails the job with
 * processing_error on its last try.
 */
export async function settleMediaJob(
  deps: MediaJobDeps,
  file: FileAssetRow,
  attempt: number,
  make: () => Promise<MadeDerivative[]>,
  /** MediaError codes worth another try (an image's timeout, #353). */
  retried: readonly MediaErrorCode[] = []
): Promise<void> {
  try {
    await storeDerivatives(deps, file, await make());
  } catch (error) {
    const last = attempt >= DEFAULT_RETRY_POLICY.maxAttempts;
    if (error instanceof MediaError) {
      if (!retried.includes(error.code) || last) {
        await finishFailed(deps, file.id, error.code);
        return;
      }
      throw error;
    }
    if (last) await finishFailed(deps, file.id, "processing_error");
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
 * Writes the objects first, then records them and finishes the job in one
 * transaction, so a row never points at a missing object. If the job was
 * finished meanwhile, the objects written are the same ones, and no row
 * changes. If the file is no longer clean, nothing is recorded and the job
 * stays queued: a redelivery finds the file isn't clean and does nothing.
 */
async function storeDerivatives(
  { db, clock, storage }: MediaJobDeps,
  file: FileAssetRow,
  derivatives: readonly MadeDerivative[]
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
    // held until commit, so it can't leave while its derivatives go in.
    const [still] = await tx
      .select({ status: fileAsset.status })
      .from(fileAsset)
      .where(eq(fileAsset.id, file.id))
      .for("share");
    if (still?.status !== "clean") return;
    if (!(await finish(tx, now, file.id, { status: "done" }))) return;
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
