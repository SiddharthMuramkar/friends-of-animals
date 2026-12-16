import { expect, it } from "vitest";
import sharp from "sharp";

import { hostedStampProcessor } from "./hosted-stamp";

it("returns a StampProcessor backed by sharp and the committed brand watermarks", async () => {
  const processor = hostedStampProcessor();
  expect(processor).toBeDefined();
  const base = await sharp({
    create: { width: 400, height: 300, channels: 3, background: "#ffffff" },
  })
    .webp()
    .toBuffer();
  const stamped = await processor!.stampImage({
    bytes: new Uint8Array(base),
    variant: "gallery",
  });
  expect(stamped.contentType).toBe("image/webp");
  expect(stamped.width).toBe(400);
  expect(stamped.height).toBe(300);
  expect(stamped.bytes.length).toBeGreaterThan(0);
});
