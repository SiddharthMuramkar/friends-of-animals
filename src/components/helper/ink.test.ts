import { describe, expect, it } from "vitest";

import { arrowPath, ringPath } from "./ink";

const points = (d: string) => {
  const numbers = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return numbers.flatMap((x, i) =>
    i % 2 === 0 ? [{ x, y: numbers[i + 1]! }] : []
  );
};

describe("the helper's ring and arrow", () => {
  it.each([
    { x: 40, y: 300, width: 200, height: 48 },
    { x: 10, y: 10, width: 24, height: 24 },
    { x: 0, y: 500, width: 320, height: 90 },
  ])("draws the ring clear of the control: %o", (box) => {
    for (const { x, y } of points(ringPath(box)))
      expect(
        x < box.x ||
          x > box.x + box.width ||
          y < box.y ||
          y > box.y + box.height
      ).toBe(true);
  });

  it("points down from above, and up when there is no room there", () => {
    const box = { x: 40, y: 300, width: 200, height: 48 };
    expect(
      Math.max(...points(arrowPath(box, 400)).map(({ y }) => y))
    ).toBeLessThan(box.y);
    const high = { ...box, y: 20 };
    expect(
      Math.min(...points(arrowPath(high, 400)).map(({ y }) => y))
    ).toBeGreaterThan(high.y + high.height);
  });

  it.each([0, 280])("stays on a 320 px screen: control at %d", (x) => {
    const across = points(
      arrowPath({ x, y: 300, width: 40, height: 48 }, 320)
    ).map((point) => point.x);
    expect(Math.min(...across)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...across)).toBeLessThanOrEqual(320);
  });
});
