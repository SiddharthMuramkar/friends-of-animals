import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  MediaError,
  type ImageProcessor,
  type MediaErrorCode,
  type MediaResult,
} from "../server/ports/media";

export type MediaProcessReply =
  | { result: MediaResult }
  | { code: MediaErrorCode };

/** The Node entry shipped only with the hosted media function. */
export const HOSTED_IMAGE_JOB_PATH = ".foa-build/image-job.cjs";

/** A hard deadline covers WASM decode and every derivative, including native sharp code. */
export function processMediaInChild(
  timeoutSeconds: number,
  bundledJob?: string
): ImageProcessor {
  return {
    processImage(input) {
      return new Promise((resolve, reject) => {
        const deadlineAt = performance.now() + timeoutSeconds * 1000;
        const child = fork(
          bundledJob ??
            fileURLToPath(new URL("./image-job.ts", import.meta.url)),
          [],
          {
            // Decoding needs file bytes and libraries, with no service configuration.
            env: { NODE_ENV: "production" },
            execArgv: bundledJob ? [] : ["--import", "tsx"],
            serialization: "advanced",
            stdio: ["ignore", "ignore", "ignore", "ipc"],
          }
        );

        let reply: MediaProcessReply | undefined;
        let failure: Error | undefined;
        const deadline = setTimeout(
          () => {
            failure = new MediaError("media_timeout");
            child.kill("SIGKILL");
          },
          Math.max(0, deadlineAt - performance.now())
        );

        child.once("message", (message: MediaProcessReply) => {
          reply = message;
        });
        child.once("error", (error) => {
          failure ??= error;
        });
        child.once("close", (code) => {
          clearTimeout(deadline);
          if (failure) reject(failure);
          else if (performance.now() >= deadlineAt)
            reject(new MediaError("media_timeout"));
          else if (code !== 0 || !reply)
            reject(new Error("The image process exited without a result"));
          else if ("code" in reply) reject(new MediaError(reply.code));
          else resolve(reply.result);
        });
        child.send(input, (error) => {
          if (!error) return;
          failure ??= error;
          child.kill("SIGKILL");
        });
      });
    },
  };
}
