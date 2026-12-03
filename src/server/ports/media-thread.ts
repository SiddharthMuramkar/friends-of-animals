// The media consumer's image processor (#353): each image is processed in a
// worker thread of its own (./media-thread-job.ts), which is terminated at
// a hard deadline, 30 seconds by default, wherever it is: WASM HEIC decode
// and sharp included. The deadline rejects with MediaError("media_timeout"),
// which the image job retries (../modules/files/process-image.ts).
//
// The thread's file is written as `new Worker(new URL(..., import.meta.url))`
// so the Next.js build bundles it as its own chunk next to the media
// consumer's route (scripts/media-thread-output.ts finds and runs that chunk). Under
// Vitest the URL is the .ts source, loaded through tsx.
//
// Loads under plain Node: relative imports only.

import { Worker } from "node:worker_threads";

import {
  MediaError,
  type ImageProcessor,
  type MediaErrorCode,
  type MediaInput,
  type MediaResult,
} from "./media";

/** The hard limit on one image's processing, HEIC included (#353). */
export const IMAGE_TIMEOUT_MS = 30_000;

export type ImageThreadReply =
  | { result: MediaResult }
  | { code: MediaErrorCode }
  | { failed: true };

export type ThreadedImageOptions = {
  timeoutMs?: number;
  /** A built thread chunk to run instead of this module's own. */
  script?: string | URL;
};

function startThread(
  workerData: { input: MediaInput; timeoutSeconds: number },
  script: string | URL | undefined
): Worker {
  if (script !== undefined) return new Worker(script, { workerData });
  const source = import.meta.url.endsWith(".ts");
  // Literal, so the bundler finds and emits the thread's chunk.
  return new Worker(new URL("./media-thread-job.ts", import.meta.url), {
    workerData,
    ...(source ? { execArgv: ["--import", "tsx"] } : {}),
  });
}

export function threadedImageProcessor(
  options: ThreadedImageOptions = {}
): ImageProcessor {
  const timeoutMs = options.timeoutMs ?? IMAGE_TIMEOUT_MS;
  return {
    processImage(input) {
      return new Promise<MediaResult>((resolve, reject) => {
        const thread = startThread(
          // sharp's own per-encode limit, inside the hard one.
          { input, timeoutSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)) },
          options.script
        );
        let settled = false;
        const settle = (done: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          done();
          void thread.terminate();
        };
        const deadline = setTimeout(
          () => settle(() => reject(new MediaError("media_timeout"))),
          timeoutMs
        );
        thread.once("message", (reply: ImageThreadReply) =>
          settle(() => {
            if ("result" in reply) resolve(reply.result);
            else if ("code" in reply) reject(new MediaError(reply.code));
            else reject(new Error("The image thread failed"));
          })
        );
        thread.once("error", () =>
          settle(() => reject(new Error("The image thread failed")))
        );
        thread.once("exit", () =>
          settle(() => reject(new Error("The image thread exited early")))
        );
      });
    },
  };
}
