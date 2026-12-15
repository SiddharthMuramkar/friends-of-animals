import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { beforeAll, describe, expect, it } from "vitest";
import { SITE } from "../src/lib/site";
import {
  type Artwork,
  appIconSvg,
  darkModeLogo,
  FAVICON_SIZES,
  fullLogo,
  parseMaster,
  singleColour,
  standaloneSvg,
  tilesOnly,
} from "./brand-logo";

const master = parseMaster(
  readFileSync(new URL("../public/brand/foa-logo.svg", import.meta.url), "utf8")
);

/** A minimal master in the same shape as foa-logo.svg. */
const fakeMaster = ({ viewBox = "0 0 34 40", tileY = 0, rx = "" } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><title>t</title>` +
  `<g id="tiles">` +
  [0, 12, 24]
    .map(
      (x) =>
        `<rect x="${x}" y="${tileY}" width="10" height="20"${rx ? ` rx="${rx}"` : ""}/>`
    )
    .join("") +
  `</g><path id="letters" fill="#FFF" d="M1 1H2V2Z"/>` +
  `<path id="wordmark" fill="#000" d="M0 30H30V35Z"></path></svg>`;

const RENDER_WIDTH = 1200;

/** RGBA pixels of the artwork on a transparent background. */
function render(art: Artwork) {
  const image = new Resvg(standaloneSvg(art, "test"), {
    fitTo: { mode: "width", value: RENDER_WIDTH },
    font: { loadSystemFonts: false },
  }).render();
  return { width: image.width, height: image.height, pixels: image.pixels };
}

/** RGBA pixels of an arbitrary SVG rendered at `size` px wide. */
function renderSvg(svg: string, size: number) {
  return new Resvg(svg, {
    fitTo: { mode: "width", value: size },
    font: { loadSystemFonts: false },
  }).render();
}

/** Channel values within anti-aliasing rounding of each other. */
const near = (a: number, b: number) => Math.abs(a - b) <= 2;

/** Whether an opaque RGB pixel clearly belongs to one of the FOA gradient tiles. */
const isRedTile = (r: number, g: number, b: number) =>
  r >= 165 && g <= 70 && b <= 70;
const isGreenTile = (r: number, g: number, b: number) =>
  g >= 135 && r <= 55 && b <= 55;
const isBlueTile = (r: number, g: number, b: number) =>
  b >= 195 && r <= 90 && g <= 115;

describe("parseMaster", () => {
  it("rejects a malformed viewBox", () => {
    expect(() => parseMaster(fakeMaster({ viewBox: "0 0 34" }))).toThrow(
      /viewBox/
    );
  });

  it("parses optional corner radii and rejects malformed rx values", () => {
    const rounded = parseMaster(fakeMaster({ rx: "3.5" }));
    expect(rounded.tiles.every((t) => t.rx === 3.5)).toBe(true);
    expect(() => parseMaster(fakeMaster({ rx: "abc" }))).toThrow(/rx/);
  });
});

describe("logo master", () => {
  const { tiles, viewBox } = master;

  it("has three equal rounded tiles, all aligned at the top", () => {
    expect(tiles).toHaveLength(3);
    for (const tile of tiles) {
      expect(tile.y).toBe(0);
      expect(tile.width).toBe(tiles[0].width);
      expect(tile.height).toBe(tiles[0].height);
      expect(tile.rx).toBeGreaterThan(0);
      expect(tile.rx).toBe(tiles[0].rx);
      expect(tile.ry).toBe(tile.rx);
    }
  });

  it("spaces the tiles evenly across the full width", () => {
    const gaps = [1, 2].map(
      (i) => tiles[i].x - (tiles[i - 1].x + tiles[i - 1].width)
    );
    expect(gaps[0]).toBeCloseTo(gaps[1], 2);
    expect(tiles[0].x).toBe(viewBox.x);
    expect(tiles[2].x + tiles[2].width).toBeCloseTo(viewBox.width, 2);
  });
});

describe("tilesOnly", () => {
  it("leaves out the wordmark", () => {
    const art = tilesOnly(master);
    expect(art.markup).not.toContain('id="wordmark"');
    expect(art.markup).toContain('id="tiles"');
    expect(art.markup).toContain('id="letters"');
  });

  it("crops the logo master to its tiles", () => {
    const { tiles, viewBox } = master;
    expect(tilesOnly(master).viewBox).toEqual({
      x: viewBox.x,
      y: 0,
      width: viewBox.width,
      height: tiles[0].height,
    });
  });

  it("crops to the tiles' top and bottom edges wherever they sit", () => {
    const art = tilesOnly(parseMaster(fakeMaster({ tileY: 5 })));
    expect(art.viewBox).toEqual({ x: 0, y: 5, width: 34, height: 20 });
    expect(art.markup).not.toContain('id="wordmark"');
  });
});

describe("darkModeLogo", () => {
  it("preserves the coloured tiles and white letters while recolouring the wordmark", () => {
    const colour = render(fullLogo(master));
    const dark = render(darkModeLogo(master, "#FFFFFF"));
    expect([dark.width, dark.height]).toEqual([colour.width, colour.height]);

    let tileChecked = 0;
    let letterChecked = 0;
    let wordmarkChecked = 0;
    const wrong: string[] = [];

    for (let i = 0; i < colour.pixels.length; i += 4) {
      const [cr, cg, cb, ca] = colour.pixels.subarray(i, i + 4);
      const [dr, dg, db, da] = dark.pixels.subarray(i, i + 4);
      if (ca !== 255) continue;
      if (cr === 0 && cg === 0 && cb === 0) {
        wordmarkChecked++;
        if (!(da === 255 && near(dr, 255) && near(dg, 255) && near(db, 255))) {
          if (wrong.length < 5)
            wrong.push(`wordmark ${i / 4}: ${[dr, dg, db, da].join(",")}`);
        }
      } else if (cr === 255 && cg === 255 && cb === 255) {
        letterChecked++;
        if (!(da === 255 && near(dr, 255) && near(dg, 255) && near(db, 255))) {
          if (wrong.length < 5)
            wrong.push(`letter ${i / 4}: ${[dr, dg, db, da].join(",")}`);
        }
      } else if (
        isRedTile(cr, cg, cb) ||
        isGreenTile(cr, cg, cb) ||
        isBlueTile(cr, cg, cb)
      ) {
        tileChecked++;
        if (!(da === 255 && near(dr, cr) && near(dg, cg) && near(db, cb))) {
          if (wrong.length < 5)
            wrong.push(`tile ${i / 4}: ${[dr, dg, db, da].join(",")}`);
        }
      }
    }

    expect(wrong).toEqual([]);
    expect(tileChecked).toBeGreaterThan(1000);
    expect(letterChecked).toBeGreaterThan(1000);
    expect(wordmarkChecked).toBeGreaterThan(1000);
  });

  it("matches the committed dark-mode SVG byte for byte", () => {
    const committed = readFileSync(
      new URL("../public/brand/foa-logo-dark.svg", import.meta.url),
      "utf8"
    );
    expect(committed).toBe(
      standaloneSvg(darkModeLogo(master, "#FFFFFF"), SITE.name) + "\n"
    );
  });
});

describe("singleColour", () => {
  // Compare the full-colour logo with the single-colour one pixel by pixel.
  let colour: ReturnType<typeof render>;
  let white: ReturnType<typeof render>;
  let black: ReturnType<typeof render>;
  beforeAll(() => {
    colour = render(fullLogo(master));
    white = render(singleColour(master, "#FFFFFF"));
    black = render(singleColour(master, "#000000"));
  });

  type Kind = "tile" | "letter" | "wordmark" | "empty";

  /** Classifies a pixel of the full-colour render; null on anti-aliased edges. */
  function kindAt(i: number): Kind | null {
    const [r, g, b, a] = colour.pixels.subarray(i, i + 4);
    if (a === 0) return "empty";
    if (a !== 255) return null;
    if (r === 255 && g === 255 && b === 255) return "letter";
    if (r === 0 && g === 0 && b === 0) return "wordmark";
    if (isRedTile(r, g, b) || isGreenTile(r, g, b) || isBlueTile(r, g, b))
      return "tile";
    return null;
  }

  it("renders at the same size as the full-colour logo", () => {
    expect([white.width, white.height]).toEqual([colour.width, colour.height]);
    expect([black.width, black.height]).toEqual([colour.width, colour.height]);
  });

  it("preserves the master's rounded tile corners without gradients or sheen", () => {
    const svg = standaloneSvg(singleColour(master, "#FFFFFF"), SITE.name);
    expect(svg).toContain(`rx="${master.tiles[0].rx}"`);
    expect(svg).not.toContain("linearGradient");
    expect(svg).not.toContain('id="tile-sheen"');
  });

  it.each([
    ["#FFFFFF", () => white, 255],
    ["#000000", () => black, 0],
  ])(
    "%s: fills tiles and wordmark, and cuts the letters and paw out",
    (_hex, single, value) => {
      const { pixels } = single();
      const counts: Record<Kind, number> = {
        tile: 0,
        letter: 0,
        wordmark: 0,
        empty: 0,
      };
      // Only check interior pixels (self and 4-connected neighbours share the
      // same kind) so 1 px anti-aliasing differences between direct fills and
      // SVG <mask> rendering along curved edges don't cause false positives.
      const stride = colour.width * 4;
      const isInterior = (i: number, kind: Kind) => {
        const px = i / 4;
        const x = px % colour.width;
        const y = Math.floor(px / colour.width);
        if (
          x === 0 ||
          y === 0 ||
          x === colour.width - 1 ||
          y === colour.height - 1
        ) {
          return false;
        }
        return (
          kindAt(i - 4) === kind &&
          kindAt(i + 4) === kind &&
          kindAt(i - stride) === kind &&
          kindAt(i + stride) === kind
        );
      };
      // Collect mismatches rather than asserting per pixel (~700k pixels).
      const wrong: string[] = [];
      for (let i = 0; i < colour.pixels.length; i += 4) {
        const kind = kindAt(i);
        if (!kind || !isInterior(i, kind)) continue;
        counts[kind]++;
        const [r, g, b, a] = pixels.subarray(i, i + 4);
        const ok =
          kind === "tile" || kind === "wordmark"
            ? a === 255 && near(r, value) && near(g, value) && near(b, value)
            : a === 0;
        if (!ok && wrong.length < 5)
          wrong.push(`${kind} pixel ${i / 4}: ${[r, g, b, a].join(",")}`);
      }
      expect(wrong).toEqual([]);
      // Every kind of pixel was actually checked.
      for (const count of Object.values(counts))
        expect(count).toBeGreaterThan(1000);
    }
  );

  it.each([
    ["white", "#FFFFFF"],
    ["black", "#000000"],
  ])("matches the committed %s knockout SVG byte for byte", (name, fill) => {
    const committed = readFileSync(
      new URL(`../public/brand/foa-logo-${name}.svg`, import.meta.url),
      "utf8"
    );
    expect(committed).toBe(
      standaloneSvg(singleColour(master, fill), SITE.name) + "\n"
    );
  });
});

describe("appIconSvg", () => {
  /** Scans the middle horizontal band and returns mean X of red, green, blue bar pixels. */
  function barCentroids(pixels: Uint8Array, size: number) {
    const sums = { r: 0, g: 0, b: 0 };
    const counts = { r: 0, g: 0, b: 0 };
    const yStart = Math.floor(size * 0.35);
    const yEnd = Math.ceil(size * 0.65);
    for (let y = yStart; y < yEnd; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const [r, g, b, a] = pixels.subarray(i, i + 4);
        if (a < 200) continue;
        if (r > 130 && r - g > 70 && r - b > 70) {
          sums.r += x;
          counts.r++;
        } else if (g > 110 && g - r > 60 && g - b > 60) {
          sums.g += x;
          counts.g++;
        } else if (b > 140 && b - r > 70 && b - g > 60) {
          sums.b += x;
          counts.b++;
        }
      }
    }
    return {
      counts,
      x: {
        r: sums.r / counts.r,
        g: sums.g / counts.g,
        b: sums.b / counts.b,
      },
    };
  }

  it.each(FAVICON_SIZES)(
    "renders a dark squircle with transparent corners and three distinct RGB bars at %i px",
    (size) => {
      const rendered = renderSvg(
        appIconSvg("favicon", SITE.name, { opticalSmall: size <= 24 }),
        size
      );
      const { pixels } = rendered;
      const alphaAt = (x: number, y: number) => pixels[(y * size + x) * 4 + 3];

      // Outer corners are transparent so the squircle floats cleanly on tabs.
      expect(alphaAt(0, 0)).toBe(0);
      expect(alphaAt(size - 1, 0)).toBe(0);
      expect(alphaAt(0, size - 1)).toBe(0);
      expect(alphaAt(size - 1, size - 1)).toBe(0);

      // Center interior is opaque.
      expect(alphaAt(Math.floor(size / 2), Math.floor(size / 2))).toBe(255);

      // Distinct Red, Green, Blue bars in left-to-right order.
      const bars = barCentroids(pixels, size);
      expect(bars.counts.r).toBeGreaterThan(0);
      expect(bars.counts.g).toBeGreaterThan(0);
      expect(bars.counts.b).toBeGreaterThan(0);
      expect(bars.x.r).toBeLessThan(bars.x.g);
      expect(bars.x.g).toBeLessThan(bars.x.b);
    }
  );

  it("renders apple-touch as 100% opaque 180×180 with three distinct RGB bars", () => {
    const rendered = renderSvg(appIconSvg("apple-touch", SITE.name), 180);
    expect(rendered.width).toBe(180);
    expect(rendered.height).toBe(180);

    let nonOpaque = 0;
    for (let i = 3; i < rendered.pixels.length; i += 4) {
      if (rendered.pixels[i] !== 255) nonOpaque++;
    }
    expect(nonOpaque).toBe(0);

    const bars = barCentroids(rendered.pixels, 180);
    expect(bars.counts.r).toBeGreaterThan(100);
    expect(bars.counts.g).toBeGreaterThan(100);
    expect(bars.counts.b).toBeGreaterThan(100);
    expect(bars.x.r).toBeLessThan(bars.x.g);
    expect(bars.x.g).toBeLessThan(bars.x.b);
  });

  it("ships matching favicon.svg, multi-size ICO at both paths, and apple-touch-icon.png", () => {
    const committedSvg = readFileSync(
      new URL("../public/brand/favicon.svg", import.meta.url),
      "utf8"
    );
    expect(committedSvg).toBe(appIconSvg("favicon", SITE.name) + "\n");

    const ico = readFileSync(new URL("../public/favicon.ico", import.meta.url));
    const brandIco = readFileSync(
      new URL("../public/brand/favicon.ico", import.meta.url)
    );
    expect(brandIco).toEqual(ico);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(FAVICON_SIZES.length);
    FAVICON_SIZES.forEach((size, index) => {
      const entry = 6 + index * 16;
      expect(ico[entry]).toBe(size);
      expect(ico[entry + 1]).toBe(size);
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      const expectedPng = renderSvg(
        appIconSvg("favicon", SITE.name, { opticalSmall: size <= 24 }),
        size
      ).asPng();
      expect(ico.subarray(offset, offset + length)).toEqual(expectedPng);
    });

    const committedTouch = readFileSync(
      new URL("../public/brand/apple-touch-icon.png", import.meta.url)
    );
    expect(committedTouch).toEqual(
      renderSvg(appIconSvg("apple-touch", SITE.name), 180).asPng()
    );
  });
});
