import exifr from "exifr";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { readMediaFixture } from "@/test/media-fixtures";
import { webpMetadata } from "@/test/webp";

import { MediaError } from "./media";
import { mediaProcessorContract } from "./media.contract";
import { sharpMediaProcessor } from "./media-sharp";

mediaProcessorContract("sharpMediaProcessor", async () => ({
  processor: sharpMediaProcessor(),
}));

/** The RGB of the pixel at (x, y) of an encoded image. */
async function pixelAt(bytes: Uint8Array, x: number, y: number) {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [data[at]!, data[at + 1]!, data[at + 2]!];
}

/** Whether two colours are within JPEG and WebP compression noise. */
const near = (actual: number[], expected: number[]) =>
  actual.every((channel, i) => Math.abs(channel - expected[i]!) <= 24);

const RED = [220, 30, 30];

describe("sharpMediaProcessor", () => {
  it("plants the metadata the strip checks look for", async () => {
    // Without this, a fixture that lost its metadata would make the
    // contract's "keeps no metadata" checks pass for nothing.
    const kept = await sharp(readMediaFixture("gpsJpeg"))
      .webp()
      .keepMetadata()
      .toBuffer();

    expect(webpMetadata(kept)).toEqual(
      expect.arrayContaining(["EXIF", "XMP ", "Apple", "iPhone"])
    );
  });

  it("plants GPS and camera details in the HEIC the strip checks use", async () => {
    // The same guard for iphone.heic, whose metadata sits in HEIF boxes
    // that sharp can't re-encode; exifr reads them directly.
    const tags = await exifr.parse(
      Buffer.from(readMediaFixture("iphoneHeic")),
      {
        gps: true,
        tiff: true,
      }
    );

    expect(tags).toMatchObject({
      latitude: expect.any(Number),
      longitude: expect.any(Number),
      Make: "Apple",
      Model: "iPhone 15 Pro",
    });
  });

  it("turns a rotated JPEG the right way, not just to the right size", async () => {
    // rotated.jpg stores red at the top left and Orientation 6 (turn 90
    // degrees clockwise to view), so upright, red is at the top right.
    const { derivatives } = await sharpMediaProcessor().processImage({
      bytes: readMediaFixture("rotatedJpeg"),
      kinds: ["display_1600"],
    });
    const [display] = derivatives;

    expect(near(await pixelAt(display!.bytes, 390, 10), RED)).toBe(true);
    expect(near(await pixelAt(display!.bytes, 10, 10), RED)).toBe(false);
  });

  it("encodes real WebP pixels that decode at the planned size", async () => {
    const { derivatives } = await sharpMediaProcessor().processImage({
      bytes: readMediaFixture("iphoneHeic"),
      kinds: ["thumb_320", "display_1600"],
    });

    for (const derivative of derivatives) {
      const metadata = await sharp(derivative.bytes).metadata();
      expect(metadata).toMatchObject({
        format: "webp",
        width: derivative.width,
        height: derivative.height,
      });
      expect(metadata.exif).toBeUndefined();
      expect(metadata.orientation).toBeUndefined();
    }
  });

  it.each(["gpsJpeg", "iphoneHeic"] as const)(
    "refuses %s with more pixels than allowed as image_too_large",
    async (fixture) => {
      const processor = sharpMediaProcessor({ maxInputPixels: 700 * 1099 });
      const error = await processor
        .processImage({
          bytes: readMediaFixture(fixture),
          kinds: ["thumb_320"],
        })
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(MediaError);
      expect(error).toMatchObject({ code: "image_too_large" });
    }
  );

  it("refuses a HEIC cut short as media_decode_failed", async () => {
    const heic = readMediaFixture("iphoneHeic");
    const error = await sharpMediaProcessor()
      .processImage({ bytes: heic.subarray(0, 3000), kinds: ["thumb_320"] })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(MediaError);
    expect(error).toMatchObject({ code: "media_decode_failed" });
  });

  it("keeps a PNG's transparency", async () => {
    const png = await sharp({
      create: {
        width: 40,
        height: 40,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    const { derivatives } = await sharpMediaProcessor().processImage({
      bytes: png,
      kinds: ["thumb_320"],
    });

    expect((await sharp(derivatives[0]!.bytes).metadata()).hasAlpha).toBe(true);
  });

  describe("sanitized originals (stripOriginal)", () => {
    it("strips EXIF, GPS, XMP, IPTC and ICC metadata from a JPEG original", async () => {
      const input = readMediaFixture("gpsJpeg");
      const beforeMeta = await sharp(input).metadata();
      expect(beforeMeta.exif).toBeDefined();
      expect(beforeMeta.xmp).toBeDefined();
      expect(beforeMeta.iptc).toBeDefined();
      const beforeTags = await exifr.parse(Buffer.from(input), {
        gps: true,
        tiff: true,
      });
      expect(beforeTags).toMatchObject({
        latitude: expect.any(Number),
        longitude: expect.any(Number),
      });

      const { sanitizedOriginal } = await sharpMediaProcessor().processImage({
        bytes: input,
        kinds: [],
        stripOriginal: true,
      });
      expect(sanitizedOriginal).toBeDefined();
      expect(sanitizedOriginal!.contentType).toBe("image/jpeg");

      const afterMeta = await sharp(sanitizedOriginal!.bytes).metadata();
      expect(afterMeta).toMatchObject({
        format: "jpeg",
        width: 2000,
        height: 1500,
        space: "srgb",
      });
      expect(afterMeta.exif).toBeUndefined();
      expect(afterMeta.xmp).toBeUndefined();
      expect(afterMeta.iptc).toBeUndefined();
      expect(afterMeta.icc).toBeUndefined();
      expect(afterMeta.orientation).toBeUndefined();
      expect(
        await exifr.parse(Buffer.from(sanitizedOriginal!.bytes), {
          gps: true,
          tiff: true,
          xmp: true,
          iptc: true,
        })
      ).toBeUndefined();
    });

    it("auto-orients a rotated JPEG original in pixels and preserves orientation across re-processing", async () => {
      const processor = sharpMediaProcessor();
      const first = await processor.processImage({
        bytes: readMediaFixture("rotatedJpeg"),
        kinds: [],
        stripOriginal: true,
      });
      const out1 = first.sanitizedOriginal!;

      const meta1 = await sharp(out1.bytes).metadata();
      expect(meta1).toMatchObject({ format: "jpeg", width: 400, height: 600 });
      expect(meta1.exif).toBeUndefined();
      expect(meta1.orientation).toBeUndefined();
      expect(meta1.icc).toBeUndefined();
      expect(near(await pixelAt(out1.bytes, 390, 10), RED)).toBe(true);
      expect(near(await pixelAt(out1.bytes, 10, 10), RED)).toBe(false);

      // Re-processing an already-stripped original must not rotate again.
      const second = await processor.processImage({
        bytes: out1.bytes,
        kinds: [],
        stripOriginal: true,
      });
      const out2 = second.sanitizedOriginal!;
      const meta2 = await sharp(out2.bytes).metadata();
      expect(meta2).toMatchObject({ format: "jpeg", width: 400, height: 600 });
      expect(meta2.exif).toBeUndefined();
      expect(meta2.orientation).toBeUndefined();
      expect(near(await pixelAt(out2.bytes, 390, 10), RED)).toBe(true);
      expect(near(await pixelAt(out2.bytes, 10, 10), RED)).toBe(false);
    });

    it("strips EXIF from a PNG original while preserving alpha and deterministic re-encoding", async () => {
      const pngWithExif = await sharp({
        create: {
          width: 40,
          height: 30,
          channels: 4,
          background: { r: 220, g: 30, b: 30, alpha: 0.5 },
        },
      })
        .withExif({ IFD0: { Make: "Canon", Artist: "Child Home" } })
        .png()
        .toBuffer();
      expect((await sharp(pngWithExif).metadata()).exif).toBeDefined();

      const processor = sharpMediaProcessor();
      const first = await processor.processImage({
        bytes: new Uint8Array(pngWithExif),
        kinds: [],
        stripOriginal: true,
      });
      const out1 = first.sanitizedOriginal!;
      expect(out1.contentType).toBe("image/png");
      const meta = await sharp(out1.bytes).metadata();
      expect(meta).toMatchObject({
        format: "png",
        width: 40,
        height: 30,
        hasAlpha: true,
        space: "srgb",
      });
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();
      expect(meta.icc).toBeUndefined();

      // Re-processing an already-stripped PNG is bit-for-bit deterministic.
      const second = await processor.processImage({
        bytes: out1.bytes,
        kinds: [],
        stripOriginal: true,
      });
      expect(second.sanitizedOriginal!.bytes).toEqual(out1.bytes);
    });

    it("strips EXIF/XMP metadata from a WebP original", async () => {
      const webpWithMeta = await sharp(readMediaFixture("gpsJpeg"))
        .keepMetadata()
        .webp()
        .toBuffer();
      expect(webpMetadata(webpWithMeta).length).toBeGreaterThan(0);

      const { sanitizedOriginal } = await sharpMediaProcessor().processImage({
        bytes: new Uint8Array(webpWithMeta),
        kinds: [],
        stripOriginal: true,
      });
      expect(sanitizedOriginal!.contentType).toBe("image/webp");
      expect(webpMetadata(sanitizedOriginal!.bytes)).toEqual([]);
      const meta = await sharp(sanitizedOriginal!.bytes).metadata();
      expect(meta).toMatchObject({
        format: "webp",
        width: 2000,
        height: 1500,
        space: "srgb",
      });
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();
      expect(meta.icc).toBeUndefined();
    });

    it("converts a CMYK/ICC JPEG original cleanly to sRGB without embedding ICC", async () => {
      const cmyk = await sharp({
        create: {
          width: 40,
          height: 30,
          channels: 3,
          background: { r: 220, g: 30, b: 30 },
        },
      })
        .toColorspace("cmyk")
        .withIccProfile("cmyk")
        .jpeg()
        .toBuffer();
      expect((await sharp(cmyk).metadata()).space).toBe("cmyk");
      expect((await sharp(cmyk).metadata()).icc).toBeDefined();

      const { sanitizedOriginal } = await sharpMediaProcessor().processImage({
        bytes: new Uint8Array(cmyk),
        kinds: [],
        stripOriginal: true,
      });
      const meta = await sharp(sanitizedOriginal!.bytes).metadata();
      expect(meta).toMatchObject({
        format: "jpeg",
        width: 40,
        height: 30,
        space: "srgb",
      });
      expect(meta.icc).toBeUndefined();
      expect(near(await pixelAt(sanitizedOriginal!.bytes, 10, 10), RED)).toBe(
        true
      );
    });

    it("refuses a corrupt JPEG even when kinds is empty and stripOriginal is true", async () => {
      const error = await sharpMediaProcessor()
        .processImage({
          bytes: readMediaFixture("corruptJpeg"),
          kinds: [],
          stripOriginal: true,
        })
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(MediaError);
      expect(error).toMatchObject({ code: "media_decode_failed" });
    });
  });
});
