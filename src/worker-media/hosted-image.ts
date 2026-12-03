import "server-only";

import { existsSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";

import { HOSTED_IMAGE_JOB_PATH, processMediaInChild } from "./process-media";

const MAX_IMAGE_SECONDS = 30;

export function hostedImageProcessor() {
  // Include sharp and its native addons in this route's trace. The child
  // loads the same installed package; the other workers never import it.
  const job = join(
    /* turbopackIgnore: true */ process.cwd(),
    HOSTED_IMAGE_JOB_PATH
  );
  if (!sharp.versions.vips || !existsSync(/* turbopackIgnore: true */ job)) {
    return undefined;
  }
  return processMediaInChild(MAX_IMAGE_SECONDS, job);
}
