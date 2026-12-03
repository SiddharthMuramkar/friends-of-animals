import exifr from "exifr";
import { describe, expect, it } from "vitest";

import { readMediaFixture } from "@/test/media-fixtures";
import { webpMetadata, webpSize } from "@/test/webp";

import { MediaError } from "./media";
import { IMAGE_TIMEOUT_MS, threadedImageProcessor } from "./media-thread";

describe("threadedImageProcessor", () => {
  it("has a 30-second limit per image", () => {
    expect(IMAGE_TIMEOUT_MS).toBe(30_000);
  });

  it("makes a HEIC's sizes in its thread, without its location or camera", async () => {
    const original = readMediaFixture("iphoneHeic");
    expect(
      await exifr.parse(Buffer.from(original), { gps: true, tiff: true })
    ).toMatchObject({ Make: "Apple", latitude: expect.any(Number) });

    const result = await threadedImageProcessor().processImage({
      bytes: original,
      kinds: ["thumb_320", "display_1600"],
    });

    expect(result.sniffedType).toBe("image/heic");
    expect(result.derivatives.map(({ bytes }) => webpSize(bytes))).toEqual([
      { width: 204, height: 320 },
      { width: 700, height: 1100 },
    ]);
    for (const { bytes } of result.derivatives) {
      expect(webpMetadata(bytes)).toEqual([]);
    }
  });

  it("turns a rotated JPEG upright and drops its GPS", async () => {
    const { derivatives } = await threadedImageProcessor().processImage({
      bytes: readMediaFixture("rotatedJpeg"),
      kinds: ["display_1600"],
    });
    expect(webpSize(derivatives[0]!.bytes)).toEqual({
      width: 400,
      height: 600,
    });

    const gps = await threadedImageProcessor().processImage({
      bytes: readMediaFixture("gpsJpeg"),
      kinds: ["display_1600"],
    });
    expect(webpMetadata(gps.derivatives[0]!.bytes)).toEqual([]);
  });

  it("terminates the thread at its deadline with media_timeout", async () => {
    const started = performance.now();
    // Far shorter than a HEIC decode: the thread is cut off mid-WASM.
    await expect(
      threadedImageProcessor({ timeoutMs: 50 }).processImage({
        bytes: readMediaFixture("iphoneHeic"),
        kinds: ["display_1600"],
      })
    ).rejects.toMatchObject({ name: MediaError.name, code: "media_timeout" });
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("passes a decoding failure back as its code", async () => {
    await expect(
      threadedImageProcessor().processImage({
        bytes: new TextEncoder().encode("not an image"),
        kinds: ["display_1600"],
      })
    ).rejects.toMatchObject({ code: "unsupported_type" });
  });
});
