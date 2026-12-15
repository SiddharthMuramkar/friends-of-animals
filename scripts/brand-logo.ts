// Pure SVG helpers for the registered logo's master (public/brand/foa-logo.svg)
// and the site's browser tab / app icons. Used by scripts/brand-assets.ts.
//
// Derivations from foa-logo.svg:
//   - fullLogo: the master, scaled only;
//   - darkModeLogo: full-colour tiles and white letters with a light wordmark for dark UI;
//   - tilesOnly: the F-O-A tiles without the wordmark;
//   - singleColour: flat one-colour tiles and wordmark, letters and paw cut out.
//
// App / tab icon:
//   - appIconSvg: dark warm-obsidian squircle with three equal-height rounded
//     vertical bars in FOA's Red, Green, and Blue brand colours.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Tile extends Box {
  rx?: number;
  ry?: number;
}

/** SVG markup in the master's coordinate space, and the box it occupies. */
export interface Artwork {
  markup: string;
  viewBox: Box;
}

/** The parts of foa-logo.svg the derivations need. */
export interface Master {
  viewBox: Box;
  /** The master's markup inside <svg>, without its <title>. */
  inner: string;
  tiles: Tile[];
  /** The `d` of the white letters-and-paw path. */
  letters: string;
  /** The `d` of the black wordmark path. */
  wordmark: string;
  /** The whole wordmark <path> element, as it appears in `inner`. */
  wordmarkElement: string;
}

const optionalAttribute = (tag: string, name: string): string | undefined =>
  tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

const attribute = (tag: string, name: string): string => {
  const value = optionalAttribute(tag, name);
  if (value === undefined) {
    throw new Error(`${tag.slice(0, 60)}…: missing ${name}`);
  }
  return value;
};

const optionalNumber = (tag: string, name: string): number | undefined => {
  const raw = optionalAttribute(tag, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`${tag.slice(0, 60)}…: malformed ${name} "${raw}"`);
  }
  return value;
};

/** A <path> element by id, self-closing or not. */
const pathElement = (svg: string, id: string): string => {
  const element = svg.match(
    new RegExp(`<path[^>]*\\sid="${id}"[^>]*?(?:/>|>[\\s\\S]*?</path>)`)
  )?.[0];
  if (!element) throw new Error(`logo master: no <path id="${id}">`);
  return element;
};

export function parseMaster(svg: string): Master {
  const root = svg.match(/<svg[^>]*>/)?.[0];
  if (!root) throw new Error("logo master: no <svg> element");
  const box = attribute(root, "viewBox")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (box.length !== 4 || box.some((v) => !Number.isFinite(v))) {
    throw new Error(`logo master: malformed viewBox "${box.join(" ")}"`);
  }
  const [x, y, width, height] = box;
  const tilesGroup = svg.match(/<g[^>]*\sid="tiles"[^>]*>([\s\S]*?)<\/g>/);
  if (!tilesGroup) throw new Error('logo master: no <g id="tiles">');
  const tiles = (tilesGroup[1].match(/<rect[^>]*>/g) ?? []).map((rect) => {
    const rx = optionalNumber(rect, "rx");
    const ry = optionalNumber(rect, "ry");
    const tile: Tile = {
      x: Number(attribute(rect, "x")),
      y: Number(attribute(rect, "y")),
      width: Number(attribute(rect, "width")),
      height: Number(attribute(rect, "height")),
    };
    if (rx !== undefined) tile.rx = rx;
    if (ry !== undefined) tile.ry = ry;
    return tile;
  });
  if (tiles.length !== 3) {
    throw new Error(`logo master: expected 3 tiles, found ${tiles.length}`);
  }
  return {
    viewBox: { x, y, width, height },
    inner: svg
      .replace(/^[\s\S]*?<svg[^>]*>/, "")
      .replace(/<\/svg>\s*$/, "")
      .replace(/<title>[\s\S]*?<\/title>/, "")
      .trim(),
    tiles,
    letters: attribute(pathElement(svg, "letters"), "d"),
    wordmark: attribute(pathElement(svg, "wordmark"), "d"),
    wordmarkElement: pathElement(svg, "wordmark"),
  };
}

/** The full logo, unaltered. */
export function fullLogo({ inner, viewBox }: Master): Artwork {
  return { markup: inner, viewBox };
}

/**
 * Full-colour tiles and white letters with a light wordmark for dark UI
 * surfaces, keeping the official RGB tiles vibrant on dark backgrounds.
 */
export function darkModeLogo(
  { inner, viewBox, wordmarkElement }: Master,
  wordmarkFill = "#FFFFFF"
): Artwork {
  if (!/\sfill="[^"]*"/.test(wordmarkElement)) {
    throw new Error("logo master: wordmark <path> is missing a fill attribute");
  }
  const recolouredWordmark = wordmarkElement.replace(
    /\sfill="[^"]*"/,
    ` fill="${wordmarkFill}"`
  );
  return {
    markup: inner.replace(wordmarkElement, recolouredWordmark),
    viewBox,
  };
}

/** The F-O-A tiles alone, cropped to the tiles' top and bottom (approved in #17). */
export function tilesOnly({
  inner,
  viewBox,
  tiles,
  wordmarkElement,
}: Master): Artwork {
  const top = Math.min(...tiles.map((t) => t.y));
  const bottom = Math.max(...tiles.map((t) => t.y + t.height));
  return {
    markup: inner.replace(wordmarkElement, "").trim(),
    viewBox: {
      x: viewBox.x,
      y: top,
      width: viewBox.width,
      height: bottom - top,
    },
  };
}

/**
 * The whole logo in one colour (approved in #17): flat tiles and wordmark in
 * `fill`, the letters and paw cut out of the tiles so the background shows
 * through. Preserves rounded tile corners while stripping gradients and sheen.
 */
export function singleColour(
  { viewBox, tiles, letters, wordmark }: Master,
  fill: string
): Artwork {
  const { x, y, width, height } = viewBox;
  const mask = `foa-knockout-${fill.replace(/\W/g, "").toLowerCase()}`;
  const rects = tiles
    .map((t) => {
      const rx = t.rx !== undefined ? ` rx="${t.rx}"` : "";
      const ry = t.ry !== undefined ? ` ry="${t.ry}"` : "";
      return `<rect x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}"${rx}${ry}/>`;
    })
    .join("");
  return {
    markup:
      `<mask id="${mask}" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${width}" height="${height}">` +
      `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#FFF"/>` +
      `<path fill="#000" d="${letters}"/></mask>` +
      `<g id="tiles" fill="${fill}" mask="url(#${mask})">${rects}</g>` +
      `<path id="wordmark" fill="${fill}" d="${wordmark}"/>`,
    viewBox,
  };
}

const round = (value: number, digits = 4) => +value.toFixed(digits);

/** The artwork as its own SVG file, sized to its viewBox. */
export function standaloneSvg(
  { markup, viewBox }: Artwork,
  title: string
): string {
  const { x, y, width, height } = viewBox;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">` +
    `<title>${title}</title>${markup}</svg>`
  );
}

export interface Canvas {
  width: number;
  height: number;
  /** Width the artwork is scaled to (uniformly); it is centred on the canvas. */
  logoWidth: number;
  /** Omit for a transparent background. */
  background?: string;
}

/** The artwork scaled to `logoWidth` and centred on a canvas. */
export function canvasSvg(
  { markup, viewBox }: Artwork,
  { width, height, logoWidth, background }: Canvas,
  title: string
): string {
  const scale = logoWidth / viewBox.width;
  const x = (width - logoWidth) / 2 - viewBox.x * scale;
  const y = (height - viewBox.height * scale) / 2 - viewBox.y * scale;
  const fill = background
    ? `<rect width="${width}" height="${height}" fill="${background}"/>`
    : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<title>${title}</title>${fill}` +
    `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale, 6)})">${markup}</g></svg>`
  );
}

/** Raster ICO frame sizes shipped in favicon.ico. */
export const FAVICON_SIZES = [16, 24, 32, 48] as const;

export type AppIconVariant = "favicon" | "apple-touch";

export interface AppIconOptions {
  /**
   * Optical tuning for 16 px and 24 px raster ICO frames: trims the outer
   * bezel and thickens the three vertical RGB bars so each colour remains
   * vivid and separated at 1× pixel density.
   */
  opticalSmall?: boolean;
}

/**
 * Modern browser tab and app icon emblem: a dark warm-obsidian beveled
 * squircle housing three equal-height rounded vertical bars in FOA's Red,
 * Green, and Blue brand colours.
 *
 * - `favicon`: transparent outside the squircle corners, with a crisp subtle
 *   rim that separates cleanly on both light and dark browser tabs.
 * - `apple-touch`: fully opaque edge-to-edge dark canvas so iOS applies its
 *   native squircle mask without black corner artefacts.
 */
export function appIconSvg(
  variant: AppIconVariant,
  title: string,
  { opticalSmall = false }: AppIconOptions = {}
): string {
  const small = variant === "favicon" && opticalSmall;

  const innerInset = small ? 4.5 : 6.5;
  const innerSize = 64 - innerInset * 2;
  const innerRadius = small ? 12.5 : 12;

  const barWidth = small ? 10.4 : 9.2;
  const barHeight = small ? 33 : 30;
  const barGap = small ? 4.4 : 4.2;
  const barRadius = small ? 4.4 : 4.2;
  const barsRowWidth = 3 * barWidth + 2 * barGap;
  const barStartX = round((64 - barsRowWidth) / 2);
  const barY = round((64 - barHeight) / 2);

  const barGradients = ["foa-icon-red", "foa-icon-green", "foa-icon-blue"];
  const bars = barGradients
    .map((grad, index) => {
      const x = round(barStartX + index * (barWidth + barGap));
      const base = `<rect x="${x}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="${barRadius}" ry="${barRadius}" fill="url(#${grad})"/>`;
      if (small) return base;
      const rim = `<rect x="${round(x + 0.45)}" y="${round(barY + 0.45)}" width="${round(barWidth - 0.9)}" height="${round(barHeight - 0.9)}" rx="${round(barRadius - 0.45)}" ry="${round(barRadius - 0.45)}" fill="none" stroke="url(#foa-icon-bar-rim)" stroke-width="0.9"/>`;
      return base + rim;
    })
    .join("");

  const outerShape =
    variant === "apple-touch"
      ? `<rect x="0" y="0" width="64" height="64" fill="url(#foa-icon-outer)"/>`
      : small
        ? `<rect x="0.75" y="0.75" width="62.5" height="62.5" rx="16.5" ry="16.5" fill="url(#foa-icon-outer)" stroke="url(#foa-icon-outer-rim)" stroke-width="1.5"/>`
        : `<rect x="1" y="1" width="62" height="62" rx="16.5" ry="16.5" fill="url(#foa-icon-outer)" stroke="url(#foa-icon-outer-rim)" stroke-width="1.25"/>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
    `<title>${title}</title>` +
    `<defs>` +
    `<linearGradient id="foa-icon-outer" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#2B2723"/>` +
    `<stop offset="50%" stop-color="#1B1815"/>` +
    `<stop offset="100%" stop-color="#12100E"/>` +
    `</linearGradient>` +
    `<linearGradient id="foa-icon-outer-rim" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#FFF" stop-opacity="0.28"/>` +
    `<stop offset="55%" stop-color="#FFF" stop-opacity="0.12"/>` +
    `<stop offset="100%" stop-color="#FFF" stop-opacity="0.06"/>` +
    `</linearGradient>` +
    `<linearGradient id="foa-icon-inner" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#1A1715"/>` +
    `<stop offset="100%" stop-color="#0E0C0B"/>` +
    `</linearGradient>` +
    `<linearGradient id="foa-icon-inner-rim" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#FFF" stop-opacity="0.22"/>` +
    `<stop offset="55%" stop-color="#FFF" stop-opacity="0.09"/>` +
    `<stop offset="100%" stop-color="#FFF" stop-opacity="0.05"/>` +
    `</linearGradient>` +
    `<radialGradient id="foa-icon-glow" cx="32" cy="11" r="28" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0%" stop-color="#FFF" stop-opacity="0.16"/>` +
    `<stop offset="48%" stop-color="#FFF" stop-opacity="0.05"/>` +
    `<stop offset="100%" stop-color="#FFF" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<linearGradient id="foa-icon-red" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#F04442"/>` +
    `<stop offset="55%" stop-color="#C92827"/>` +
    `<stop offset="100%" stop-color="#A51C1B"/>` +
    `</linearGradient>` +
    `<linearGradient id="foa-icon-green" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#2CD62B"/>` +
    `<stop offset="55%" stop-color="#07AC06"/>` +
    `<stop offset="100%" stop-color="#058504"/>` +
    `</linearGradient>` +
    `<linearGradient id="foa-icon-blue" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#556BFF"/>` +
    `<stop offset="55%" stop-color="#2B41F0"/>` +
    `<stop offset="100%" stop-color="#1E30C8"/>` +
    `</linearGradient>` +
    (small
      ? ""
      : `<linearGradient id="foa-icon-bar-rim" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="#FFF" stop-opacity="0.26"/>` +
        `<stop offset="45%" stop-color="#FFF" stop-opacity="0.05"/>` +
        `<stop offset="100%" stop-color="#FFF" stop-opacity="0"/>` +
        `</linearGradient>`) +
    `</defs>` +
    outerShape +
    `<rect x="${innerInset}" y="${innerInset}" width="${innerSize}" height="${innerSize}" rx="${innerRadius}" ry="${innerRadius}" fill="url(#foa-icon-inner)"/>` +
    `<rect x="${innerInset}" y="${innerInset}" width="${innerSize}" height="${innerSize}" rx="${innerRadius}" ry="${innerRadius}" fill="url(#foa-icon-glow)"/>` +
    `<rect x="${innerInset}" y="${innerInset}" width="${innerSize}" height="${innerSize}" rx="${innerRadius}" ry="${innerRadius}" fill="none" stroke="url(#foa-icon-inner-rim)" stroke-width="1"/>` +
    `<g id="bars">${bars}</g>` +
    `</svg>`
  );
}
