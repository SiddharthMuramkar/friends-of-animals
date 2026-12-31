import path from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  type Rgba,
  CANVAS,
  canvasPlace,
  chromaKey,
  fromRgba,
  onlyInside,
  toCanvas,
  toRgba,
} from "./lib";

const FRAME = { width: 193, height: 228 };

/** The footer cat as she rests: the last of her ten frames. */
const cat = () =>
  toRgba(
    sharp(
      path.join(
        import.meta.dirname,
        "../../src/assets/site-art/living/living-cat.webp"
      )
    ).extract({ left: FRAME.width * 9, top: 0, ...FRAME })
  );

describe("a drawing laid over the footer cat", () => {
  it("comes back from the models' canvas onto her own pixels", async () => {
    const today = await cat();
    const { scale, left, top } = canvasPlace(FRAME);
    const canvas = await toRgba(await toCanvas(today));
    expect([canvas.width, canvas.height]).toEqual([CANVAS, CANVAS]);
    const back = await toRgba(
      fromRgba(chromaKey(canvas))
        .extract({
          left,
          top,
          width: FRAME.width * scale,
          height: FRAME.height * scale,
        })
        .resize(FRAME.width, FRAME.height)
    );
    // Inside her ink line, where both are solid and the white edge is gone.
    let sum = 0;
    let n = 0;
    for (let i = 0; i < today.data.length; i += 4) {
      if (today.data[i + 3]! < 255 || back.data[i + 3]! < 255) continue;
      for (let c = 0; c < 3; c++, n++)
        sum += Math.abs(today.data[i + c]! - back.data[i + c]!);
    }
    expect(n / 3).toBeGreaterThan(15_000);
    expect(sum / n).toBeLessThan(4);
  });

  it("keeps her own pixels outside the part that moves", async () => {
    const today = await cat();
    const other: Rgba = { ...today, data: Buffer.alloc(today.data.length, 9) };
    const box = { left: 40, top: 60, width: 50, height: 50 };
    const { img, seam } = onlyInside(today, other, box);
    const at = (from: Rgba, x: number, y: number) =>
      from.data.readUInt32BE((y * FRAME.width + x) * 4);
    for (const [x, y] of [
      [39, 80],
      [90, 80],
      [60, 59],
      [60, 110],
      [120, 200],
    ] as const)
      expect(at(img, x, y)).toBe(at(today, x, y));
    expect(at(img, 65, 85)).toBe(at(other, 65, 85));
    // Two pictures that don't meet at the box's sides say so.
    expect(seam).toBeGreaterThan(12);
    expect(onlyInside(today, today, box).seam).toBe(0);
  });
});
