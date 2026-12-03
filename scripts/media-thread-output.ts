// Proves the image limit in the built output (#353): the media consumer's
// route carries the image thread as its own chunk, and that chunk, run as
// the route runs it, makes a HEIC's sizes with no metadata and is cut off
// at its deadline with media_timeout. scripts/check-build.ts runs it after
// `next build`.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { MediaError } from "../src/server/ports/media";
import { threadedImageProcessor } from "../src/server/ports/media-thread";
import { readMediaFixture } from "../src/test/media-fixtures";
import { webpMetadata, webpSize } from "../src/test/webp";

const ROUTE_TRACE = "server/app/api/queues/media/route.js.nft.json";

/** The image thread's chunk, as the media route's trace names it. */
export function imageThreadChunk(nextDir: string): string | null {
  const trace = JSON.parse(
    readFileSync(path.join(nextDir, ROUTE_TRACE), "utf8")
  ) as { files: string[] };
  const named = trace.files.find(
    (file) =>
      file.includes("[worker thread]") && file.includes("media-thread-job")
  );
  if (!named) return null;
  return path.resolve(path.dirname(path.join(nextDir, ROUTE_TRACE)), named);
}

export async function checkMediaThreadOutput(
  nextDir: string
): Promise<string[]> {
  const chunk = imageThreadChunk(nextDir);
  if (
    !chunk ||
    !readdirSync(path.dirname(chunk)).includes(path.basename(chunk))
  )
    return [
      `The media consumer's trace (${ROUTE_TRACE}) carries no image thread ` +
        "chunk: its 30-second image limit isn't in the bundle.",
    ];
  const failures: string[] = [];
  const input = {
    bytes: readMediaFixture("iphoneHeic"),
    kinds: ["display_1600"] as const,
  };
  try {
    const { derivatives } = await threadedImageProcessor({
      script: chunk,
    }).processImage(input);
    const [display] = derivatives;
    if (!display || webpSize(display.bytes).width !== 700)
      failures.push("The bundled image thread made the wrong size.");
    else if (webpMetadata(display.bytes).length > 0)
      failures.push("The bundled image thread kept metadata.");
  } catch (error) {
    failures.push(
      `The bundled image thread failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const started = performance.now();
  const timedOut = await threadedImageProcessor({
    script: chunk,
    timeoutMs: 50,
  })
    .processImage(input)
    .then(
      () => false,
      (error: unknown) =>
        error instanceof MediaError && error.code === "media_timeout"
    );
  if (!timedOut || performance.now() - started > 2_000)
    failures.push("The bundled image thread wasn't cut off at its deadline.");
  console.log(
    `Ran the bundled image thread (${path.basename(chunk)}): HEIC sized ` +
      "without metadata, and cut off at its deadline."
  );
  return failures;
}
