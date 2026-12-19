// Hosted video (FFmpeg) and essay PDF (Poppler) processors running inside
// throwaway Vercel Sandboxes started from the immutable media snapshot
// (infra/media-sandbox/).
//
// Security boundary (matching ./pdf-sandbox.ts and ./malware-scanner-sandbox.ts):
//   - No R2 keys, database URLs, or app secrets enter the Sandbox (env: {}).
//   - No outbound network access (network: "deny-all").
//   - Input bytes are sniffed and size-bounded before any Sandbox starts.
//   - Output files are size-checked with `stat` before reading back and
//     validated for expected container/magic headers.
//   - Timeouts stay strictly below the 240s media Queue Function maxDuration
//     including PROVIDER_BACKSTOP_MS (30s).
//   - Raw stdout/stderr diagnostics are discarded so file names or essay text
//     never enter logs, Sentry, or outbox error messages.
//
// Loads under plain Node (the worker): relative imports only, no "server-only".

import {
  PDF_PAGE_PREVIEW_CONTENT_TYPE,
  PDF_PAGE_PREVIEW_MAX_EDGE,
  pdfPageKind,
} from "../modules/files/domain/derivatives";
import { PURPOSE_RULES } from "../modules/files/domain/purposes";
import { sniffContentType } from "../modules/files/domain/sniff";
import {
  parseFfprobeOutput,
  type VideoProbe,
} from "../modules/files/domain/video-probe";
import {
  sniffVideoType,
  VIDEO_SNIFF_BYTES,
  type SniffedVideoType,
} from "../modules/files/domain/video-sniff";
import {
  demuxerFor,
  planVideoTranscode,
  posterArgs,
  probeArgs,
  transcodeArgs,
  type VideoTranscodePlan,
} from "../modules/files/domain/video-transcode";
import type { ErrorReporter } from "./errors";
import {
  MediaError,
  type MediaErrorCode,
  type PdfPageDerivative,
  type PdfProcessor,
  type VideoProcessor,
} from "./media";
import { PDF_MAX_PAGES } from "./media-pdf";
import {
  SandboxJobError,
  type SandboxRegion,
  type SandboxRunner,
  type SandboxSession,
} from "./sandbox-runner";

const VIDEO_INPUT = "/vercel/sandbox/original";
const VIDEO_COPY = "/vercel/sandbox/copy.mp4";
const VIDEO_POSTER = "/vercel/sandbox/poster.jpg";

const PDF_INPUT = "/vercel/sandbox/original.pdf";
const PDF_OUTPUT = "/vercel/sandbox/clean.pdf";
const PDF_PAGES_MANIFEST = "/vercel/sandbox/pages.json";
const PDF_HELPER = "/usr/local/bin/foa-render-essay-pdf";

/** ffprobe's JSON for one clip is a few kilobytes; more is corrupt/malicious. */
const MAX_FFPROBE_STDOUT_BYTES = 1024 * 1024;

/** Maximum transcoded MP4 copy read back from the Sandbox. */
export const MAX_VIDEO_COPY_BYTES = 128 * 1024 * 1024;

/** Maximum JPEG poster read back from the Sandbox. */
export const MAX_VIDEO_POSTER_BYTES = 5 * 1024 * 1024;

/** Maximum Flate-compressed raster PDF read back from the Sandbox. */
export const MAX_PDF_COPY_BYTES = 64 * 1024 * 1024;

/** Maximum size of one rendered essay PDF preview page JPEG. */
export const MAX_PDF_PAGE_PREVIEW_BYTES = 2 * 1024 * 1024;

/** Maximum combined size of all essay PDF preview page JPEGs. */
export const MAX_PDF_PREVIEWS_TOTAL_BYTES = 32 * 1024 * 1024;

const MAX_PDF_MANIFEST_BYTES = 4096;

/**
 * Keep Sandbox timeouts + PROVIDER_BACKSTOP_MS (30s) strictly below the
 * 240s /api/queues/media route maxDuration, leaving room for R2 & DB I/O.
 */
export const VIDEO_SANDBOX_TIMEOUT_MS = 180_000;
export const PDF_SANDBOX_TIMEOUT_MS = 120_000;

const PDF_EXIT_TOO_LARGE = 10;
const PDF_EXIT_DECODE_FAILED = 11;
const PDF_EXIT_RENDERER_ERROR = 12;

export type SandboxVideoOptions = {
  runner: SandboxRunner;
  region: SandboxRegion;
  snapshotId: string;
  errors: ErrorReporter;
  timeoutMs?: number;
  maxInputBytes?: number;
  maxCopyBytes?: number;
  maxPosterBytes?: number;
};

export type SandboxPdfOptions = {
  runner: SandboxRunner;
  region: SandboxRegion;
  snapshotId: string;
  errors: ErrorReporter;
  timeoutMs?: number;
  maxInputBytes?: number;
  maxOutputBytes?: number;
  maxPagePreviewBytes?: number;
  maxTotalPreviewBytes?: number;
};

type VideoSandboxOutcome =
  | {
      ok: true;
      probe: VideoProbe;
      plan: VideoTranscodePlan;
      copyBytes: Uint8Array;
      posterBytes: Uint8Array;
    }
  | { ok: false; kind: "media_error"; code: MediaErrorCode }
  | { ok: false; kind: "retryable"; reason: string };

type PdfSandboxOutcome =
  | { ok: true; bytes: Uint8Array; pages: PdfPageDerivative[] }
  | { ok: false; kind: "media_error"; code: MediaErrorCode }
  | { ok: false; kind: "retryable"; reason: string };

function clampTimeout(
  requested: number | undefined,
  ceilingMs: number
): number {
  if (requested === undefined) return ceilingMs;
  return Math.min(Math.max(1, requested), ceilingMs);
}

/**
 * Reads a video stream up to `limit` bytes while sniffing the leading header
 * immediately so non-video payloads are cancelled before buffering or
 * starting a Sandbox.
 */
async function readBoundedVideoStream(
  source: ReadableStream<Uint8Array>,
  limit: number
): Promise<
  | { ok: true; sniffedType: SniffedVideoType; bytes: Uint8Array }
  | { ok: false; code: "unsupported_type" | "media_decode_failed" }
> {
  const reader = source.getReader();
  const pieces: Uint8Array[] = [];
  const head = new Uint8Array(VIDEO_SNIFF_BYTES);
  let headLength = 0;
  let sniffedType: SniffedVideoType | null = null;
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (headLength < head.length) {
        const part = value.subarray(0, head.length - headLength);
        head.set(part, headLength);
        headLength += part.length;
        if (headLength >= VIDEO_SNIFF_BYTES) {
          sniffedType = sniffVideoType(head);
          if (!sniffedType) {
            await reader.cancel().catch(() => {});
            return { ok: false, code: "unsupported_type" };
          }
        }
      }
      total += value.length;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return { ok: false, code: "media_decode_failed" };
      }
      pieces.push(value);
    }
    if (!sniffedType) {
      sniffedType = sniffVideoType(head.subarray(0, headLength));
      if (!sniffedType) return { ok: false, code: "unsupported_type" };
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const piece of pieces) {
      bytes.set(piece, offset);
      offset += piece.length;
    }
    return { ok: true, sniffedType, bytes };
  } finally {
    reader.releaseLock();
  }
}

async function statBytes(
  sandbox: SandboxSession,
  path: string
): Promise<number | null> {
  const stat = await sandbox.run("stat", ["-c", "%s", path]);
  if (stat.exitCode !== 0) return null;
  const size = Number(stat.stdout.trim());
  return Number.isSafeInteger(size) && size >= 0 ? size : null;
}

function isMp4Container(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  );
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function isJpegImage(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

/** Reads width/height from a complete JPEG's SOF marker; null if invalid. */
function jpegDimensions(
  bytes: Uint8Array
): { width: number; height: number } | null {
  if (
    !isJpegImage(bytes) ||
    bytes.byteLength < 17 ||
    bytes[bytes.byteLength - 2] !== 0xff ||
    bytes[bytes.byteLength - 1] !== 0xd9
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 2; at + 4 <= bytes.byteLength;) {
    if (bytes[at] !== 0xff) return null;
    while (at + 1 < bytes.byteLength && bytes[at + 1] === 0xff) at += 1;
    if (at + 1 >= bytes.byteLength) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (at + 4 > bytes.byteLength) return null;
    const length = view.getUint16(at + 2);
    if (length < 2 || at + 2 + length > bytes.byteLength) return null;
    if (JPEG_SOF_MARKERS.has(marker) && length >= 7) {
      const height = view.getUint16(at + 5);
      const width = view.getUint16(at + 7);
      if (
        width >= 1 &&
        height >= 1 &&
        width <= PDF_PAGE_PREVIEW_MAX_EDGE + 1 &&
        height <= PDF_PAGE_PREVIEW_MAX_EDGE + 1
      ) {
        return { width, height };
      }
      return null;
    }
    at += 2 + length;
  }
  return null;
}

function isCompletePdf(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false;
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") return false;
  return /startxref\s+\d+\s+%%EOF\s*$/.test(
    new TextDecoder("latin1").decode(bytes.subarray(-1024))
  );
}

function mapSandboxFailure(
  failure: unknown,
  errors: ErrorReporter,
  fallbackMessage: string
): never {
  if (failure instanceof SandboxJobError) {
    if (failure.code === "timeout") {
      throw new MediaError("media_timeout");
    }
    if (failure.code === "snapshot_missing") {
      errors.report(new Error("Media Sandbox snapshot is missing or expired"), {
        where: "media.snapshot",
      });
      throw new Error("Media Sandbox snapshot is missing or expired");
    }
    throw new Error(failure.message);
  }
  throw new Error(fallbackMessage);
}

export function sandboxVideoProcessor({
  runner,
  region,
  snapshotId,
  errors,
  timeoutMs,
  maxInputBytes = PURPOSE_RULES.entry_video.maxBytes,
  maxCopyBytes = MAX_VIDEO_COPY_BYTES,
  maxPosterBytes = MAX_VIDEO_POSTER_BYTES,
}: SandboxVideoOptions): VideoProcessor {
  const jobTimeoutMs = clampTimeout(timeoutMs, VIDEO_SANDBOX_TIMEOUT_MS);
  return {
    async processVideo({ source, maxDurationMs }) {
      const read = await readBoundedVideoStream(source, maxInputBytes);
      if (!read.ok) throw new MediaError(read.code);
      const { sniffedType, bytes } = read;
      const demuxer = demuxerFor(sniffedType);

      let outcome: VideoSandboxOutcome;
      try {
        // Return domain errors as values instead of throwing inside runner.run,
        // because boundedSandboxRunner converts callback throws into job_failed.
        outcome = await runner.run<VideoSandboxOutcome>(
          {
            purpose: "media-video",
            source: { snapshotId },
            region,
            timeoutMs: jobTimeoutMs,
            network: "deny-all",
          },
          async (sandbox) => {
            await sandbox.writeFiles([
              { path: VIDEO_INPUT, content: bytes, mode: 0o600 },
            ]);

            const probed = await sandbox.run(
              "ffprobe",
              probeArgs(VIDEO_INPUT, demuxer)
            );
            if (probed.exitCode === 127) {
              return {
                ok: false,
                kind: "retryable",
                reason: "ffprobe is unavailable in the media Sandbox",
              };
            }
            if (
              probed.exitCode !== 0 ||
              probed.stdout.length > MAX_FFPROBE_STDOUT_BYTES
            ) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            let parsedJson: unknown;
            try {
              parsedJson = JSON.parse(probed.stdout);
            } catch {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            const parsedProbe = parseFfprobeOutput(parsedJson);
            if (!parsedProbe.ok) {
              return {
                ok: false,
                kind: "media_error",
                code:
                  parsedProbe.reason === "no_video_stream"
                    ? "no_video_stream"
                    : "media_decode_failed",
              };
            }
            const decision = planVideoTranscode(parsedProbe.probe, {
              maxDurationMs,
            });
            if (!decision.ok) {
              return {
                ok: false,
                kind: "media_error",
                code: "video_too_long",
              };
            }
            const { plan } = decision;

            const transcoded = await sandbox.run(
              "ffmpeg",
              transcodeArgs(VIDEO_INPUT, VIDEO_COPY, plan, demuxer)
            );
            if (transcoded.exitCode === 127) {
              return {
                ok: false,
                kind: "retryable",
                reason: "ffmpeg is unavailable in the media Sandbox",
              };
            }
            if (transcoded.exitCode !== 0) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            const postered = await sandbox.run(
              "ffmpeg",
              posterArgs(VIDEO_INPUT, VIDEO_POSTER, plan, demuxer)
            );
            if (postered.exitCode === 127) {
              return {
                ok: false,
                kind: "retryable",
                reason: "ffmpeg is unavailable in the media Sandbox",
              };
            }
            if (postered.exitCode !== 0) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            const copySize = await statBytes(sandbox, VIDEO_COPY);
            if (copySize === null || copySize < 8 || copySize > maxCopyBytes) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            const posterSize = await statBytes(sandbox, VIDEO_POSTER);
            if (
              posterSize === null ||
              posterSize < 3 ||
              posterSize > maxPosterBytes
            ) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            const [copyBytes, posterBytes] = await Promise.all([
              sandbox.readFile(VIDEO_COPY),
              sandbox.readFile(VIDEO_POSTER),
            ]);
            if (
              !copyBytes ||
              !posterBytes ||
              copyBytes.byteLength !== copySize ||
              posterBytes.byteLength !== posterSize ||
              !isMp4Container(copyBytes) ||
              !isJpegImage(posterBytes)
            ) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            return {
              ok: true,
              probe: parsedProbe.probe,
              plan,
              copyBytes,
              posterBytes,
            };
          }
        );
      } catch (failure) {
        mapSandboxFailure(
          failure,
          errors,
          "Media Sandbox video processing failed"
        );
      }

      if (!outcome.ok) {
        if (outcome.kind === "media_error") {
          throw new MediaError(outcome.code);
        }
        throw new Error(outcome.reason);
      }

      const capMs = outcome.plan.maxOutputS * 1000;
      return {
        sniffedType,
        probe: outcome.probe,
        derivatives: [
          {
            kind: "video_mp4",
            contentType: "video/mp4",
            width: outcome.plan.width,
            height: outcome.plan.height,
            durationMs:
              outcome.probe.durationMs === null
                ? null
                : Math.min(outcome.probe.durationMs, capMs),
            bytes: outcome.copyBytes,
          },
          {
            kind: "video_poster",
            contentType: "image/jpeg",
            width: outcome.plan.posterWidth,
            height: outcome.plan.posterHeight,
            durationMs: null,
            bytes: outcome.posterBytes,
          },
        ],
      };
    },
  };
}

export function sandboxPdfProcessor({
  runner,
  region,
  snapshotId,
  errors,
  timeoutMs,
  maxInputBytes = PURPOSE_RULES.entry_document.maxBytes,
  maxOutputBytes = MAX_PDF_COPY_BYTES,
  maxPagePreviewBytes = MAX_PDF_PAGE_PREVIEW_BYTES,
  maxTotalPreviewBytes = MAX_PDF_PREVIEWS_TOTAL_BYTES,
}: SandboxPdfOptions): PdfProcessor {
  const jobTimeoutMs = clampTimeout(timeoutMs, PDF_SANDBOX_TIMEOUT_MS);
  return {
    async processPdf({ bytes }) {
      if (sniffContentType(bytes) !== "application/pdf") {
        throw new MediaError("unsupported_type");
      }
      if (bytes.length > maxInputBytes) {
        throw new MediaError("pdf_too_large");
      }

      let outcome: PdfSandboxOutcome;
      try {
        outcome = await runner.run<PdfSandboxOutcome>(
          {
            purpose: "media-pdf",
            source: { snapshotId },
            region,
            timeoutMs: jobTimeoutMs,
            network: "deny-all",
          },
          async (sandbox) => {
            await sandbox.writeFiles([
              { path: PDF_INPUT, content: bytes, mode: 0o600 },
            ]);
            const rendered = await sandbox.run(PDF_HELPER);
            if (rendered.exitCode === PDF_EXIT_TOO_LARGE) {
              return { ok: false, kind: "media_error", code: "pdf_too_large" };
            }
            if (rendered.exitCode === PDF_EXIT_DECODE_FAILED) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            if (
              rendered.exitCode === PDF_EXIT_RENDERER_ERROR ||
              rendered.exitCode === 127
            ) {
              return {
                ok: false,
                kind: "retryable",
                reason: "PDF renderer is unavailable in the media Sandbox",
              };
            }
            if (rendered.exitCode !== 0) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            const size = await statBytes(sandbox, PDF_OUTPUT);
            if (size === null || size < 5) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            if (size > maxOutputBytes) {
              return { ok: false, kind: "media_error", code: "pdf_too_large" };
            }

            const cleanBytes = await sandbox.readFile(PDF_OUTPUT);
            if (
              !cleanBytes ||
              cleanBytes.byteLength !== size ||
              cleanBytes.byteLength > maxOutputBytes ||
              !isCompletePdf(cleanBytes)
            ) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }

            const manifestSize = await statBytes(sandbox, PDF_PAGES_MANIFEST);
            if (
              manifestSize === null ||
              manifestSize < 2 ||
              manifestSize > MAX_PDF_MANIFEST_BYTES
            ) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            const manifestBytes = await sandbox.readFile(PDF_PAGES_MANIFEST);
            if (!manifestBytes || manifestBytes.byteLength !== manifestSize) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            let pageCount: unknown;
            try {
              pageCount = (
                JSON.parse(new TextDecoder().decode(manifestBytes)) as {
                  count?: unknown;
                }
              )?.count;
            } catch {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            if (
              typeof pageCount !== "number" ||
              !Number.isInteger(pageCount) ||
              pageCount < 1
            ) {
              return {
                ok: false,
                kind: "media_error",
                code: "media_decode_failed",
              };
            }
            if (pageCount > PDF_MAX_PAGES) {
              return { ok: false, kind: "media_error", code: "pdf_too_large" };
            }

            const pages: PdfPageDerivative[] = [];
            let totalPreviewBytes = 0;
            for (let page = 1; page <= pageCount; page += 1) {
              const pagePath = `/vercel/sandbox/page-${page}.jpg`;
              const pageSize = await statBytes(sandbox, pagePath);
              if (pageSize === null || pageSize < 17) {
                return {
                  ok: false,
                  kind: "media_error",
                  code: "media_decode_failed",
                };
              }
              if (pageSize > maxPagePreviewBytes) {
                return {
                  ok: false,
                  kind: "media_error",
                  code: "pdf_too_large",
                };
              }
              totalPreviewBytes += pageSize;
              if (totalPreviewBytes > maxTotalPreviewBytes) {
                return {
                  ok: false,
                  kind: "media_error",
                  code: "pdf_too_large",
                };
              }
              const pageBytes = await sandbox.readFile(pagePath);
              const dims = pageBytes ? jpegDimensions(pageBytes) : null;
              if (!pageBytes || pageBytes.byteLength !== pageSize || !dims) {
                return {
                  ok: false,
                  kind: "media_error",
                  code: "media_decode_failed",
                };
              }
              pages.push({
                kind: pdfPageKind(page),
                contentType: PDF_PAGE_PREVIEW_CONTENT_TYPE,
                width: dims.width,
                height: dims.height,
                durationMs: null,
                bytes: pageBytes,
              });
            }

            return { ok: true, bytes: cleanBytes, pages };
          }
        );
      } catch (failure) {
        mapSandboxFailure(
          failure,
          errors,
          "Media Sandbox PDF processing failed"
        );
      }

      if (!outcome.ok) {
        if (outcome.kind === "media_error") {
          throw new MediaError(outcome.code);
        }
        throw new Error(outcome.reason);
      }

      return {
        kind: "pdf_clean",
        contentType: "application/pdf",
        width: null,
        height: null,
        durationMs: null,
        bytes: outcome.bytes,
        pages: outcome.pages,
      };
    },
  };
}
