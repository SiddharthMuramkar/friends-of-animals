// The shapes of the ring and arrow, in pixels, as SVG path data. A little
// uneven on purpose, like a pen's.

export type Box = { x: number; y: number; width: number; height: number };

const n = (value: number) => Math.round(value * 10) / 10;

/** A ring round `box` that a pen went past its start to close. */
export function ringPath({ x, y, width, height }: Box, gap = 9): string {
  const l = x - gap;
  const t = y - gap;
  const r = x + width + gap;
  const b = y + height + gap;
  const c = Math.min(22, (b - t) / 2);
  return [
    `M${n(l + c * 1.6)} ${n(t + 2)}`,
    `C${n(l + (r - l) * 0.4)} ${n(t - 3)} ${n(l + (r - l) * 0.7)} ${n(t + 2)} ${n(r - c)} ${n(t)}`,
    `Q${n(r + 2)} ${n(t + 1)} ${n(r)} ${n(t + c)}`,
    `L${n(r + 1)} ${n(b - c)}`,
    `Q${n(r)} ${n(b + 2)} ${n(r - c)} ${n(b)}`,
    `C${n(l + (r - l) * 0.65)} ${n(b + 3)} ${n(l + (r - l) * 0.3)} ${n(b - 2)} ${n(l + c)} ${n(b + 1)}`,
    `Q${n(l - 2)} ${n(b)} ${n(l)} ${n(b - c)}`,
    `L${n(l - 1)} ${n(t + c)}`,
    `Q${n(l)} ${n(t - 1)} ${n(l + c * 2.2)} ${n(t - 3)}`,
  ].join("");
}

const REACH = 62;

/**
 * A curved arrow that ends just outside the ring, from above when there is
 * room there and from below when not.
 */
export function arrowPath(box: Box, viewWidth: number, gap = 16): string {
  const above = box.y - gap - REACH > 0;
  const down = above ? 1 : -1;
  const tipX = Math.min(
    Math.max(box.x + Math.min(box.width / 2, 90), 24),
    viewWidth - 24
  );
  const tipY = above ? box.y - gap : box.y + box.height + gap;
  // Leans in from whichever side has the room.
  const side = tipX > viewWidth / 2 ? -1 : 1;
  const fromX = tipX + side * 44;
  const fromY = tipY - down * REACH;
  return [
    `M${n(fromX)} ${n(fromY)}`,
    `Q${n(tipX + side * 2)} ${n(fromY + down * 14)} ${n(tipX)} ${n(tipY)}`,
    `M${n(tipX - 13)} ${n(tipY - down * 15)}`,
    `L${n(tipX)} ${n(tipY)}`,
    `L${n(tipX + 14)} ${n(tipY - down * 12)}`,
  ].join("");
}
