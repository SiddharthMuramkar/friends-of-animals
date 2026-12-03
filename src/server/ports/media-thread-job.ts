// One image's processing, in its own worker thread (./media-thread.ts):
// decode (HEIC through WASM), orient, strip metadata and encode each size
// with sharp, then post the result or a MediaError's code back. The parent
// terminates the thread at its deadline, wherever it is, WASM included.
//
// Loads under plain Node: relative imports only.

import { parentPort, workerData } from "node:worker_threads";

import { MediaError, type MediaInput } from "./media";
import { sharpMediaProcessor } from "./media-sharp";
import type { ImageThreadReply } from "./media-thread";

const { input, timeoutSeconds } = workerData as {
  input: MediaInput;
  timeoutSeconds: number;
};

async function run(): Promise<ImageThreadReply> {
  try {
    return {
      result: await sharpMediaProcessor({ timeoutSeconds }).processImage(input),
    };
  } catch (error) {
    if (error instanceof MediaError) return { code: error.code };
    // Nothing of the file's content: the parent only needs to retry.
    return { failed: true };
  }
}

void run().then((reply) => parentPort?.postMessage(reply));
