import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { MediaError } from "@/server/ports/media";
import { readMediaFixture } from "@/test/media-fixtures";
import { webpSize } from "@/test/webp";

import { processMediaInChild } from "./process-media";

const input = {
  bytes: readMediaFixture("iphoneHeic"),
  kinds: ["thumb_320", "display_1600"],
} as const;

it("decodes a HEIC and returns each WebP through the media process", async () => {
  const result = await processMediaInChild(60).processImage(input);
  expect(result.sniffedType).toBe("image/heic");
  expect(result.derivatives.map(({ bytes }) => webpSize(bytes))).toEqual([
    { width: 204, height: 320 },
    { width: 700, height: 1100 },
  ]);
});

it("returns the metadata-stripped original over IPC when stripOriginal is requested", async () => {
  const result = await processMediaInChild(60).processImage({
    bytes: readMediaFixture("gpsJpeg"),
    kinds: [],
    stripOriginal: true,
  });
  expect(result.derivatives).toEqual([]);
  expect(result.sanitizedOriginal).toBeDefined();
  expect(result.sanitizedOriginal!.contentType).toBe("image/jpeg");
  expect(result.sanitizedOriginal!.bytes.length).toBeGreaterThan(0);
});

it("rejects low-resolution images over IPC with resolution_too_low when minShortEdgePx is set", async () => {
  await expect(
    processMediaInChild(60).processImage({
      bytes: readMediaFixture("rotatedJpeg"),
      kinds: ["thumb_320"],
      stripOriginal: true,
      minShortEdgePx: 600,
    })
  ).rejects.toMatchObject({
    name: MediaError.name,
    code: "resolution_too_low",
  });
});

it("terminates a media process at the deadline with a typed error", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const processing = processMediaInChild(60).processImage(input);
    const rejected = expect(processing).rejects.toMatchObject({
      name: MediaError.name,
      code: "media_timeout",
    });
    vi.advanceTimersByTime(60_000);
    await rejected;
  } finally {
    vi.useRealTimers();
  }
});

it("kills a running child before surfacing the timeout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "foa-image-deadline-"));
  const job = join(dir, "busy.cjs");
  const marker = join(dir, "child.pid");
  try {
    await writeFile(
      job,
      `
      process.once("message", () => {
        require("node:fs").writeFileSync(${JSON.stringify(marker)}, String(process.pid));
        while (true) {}
      });
    `
    );
    await expect(
      processMediaInChild(2, job).processImage({
        bytes: new Uint8Array(1),
        kinds: [],
      })
    ).rejects.toMatchObject({ name: MediaError.name, code: "media_timeout" });

    const childPid = Number(await readFile(marker, "utf8"));
    expect(() => process.kill(childPid, 0)).toThrow("ESRCH");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
