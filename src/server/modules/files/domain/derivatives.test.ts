import { describe, expect, it } from "vitest";

import {
  DERIVATIVE_KINDS,
  derivativeExtension,
  fitInside,
  isBelowMinShortEdge,
  orientedSize,
  parsePdfPageKind,
  pdfPageKind,
  planImageDerivatives,
} from "./derivatives";

describe("orientedSize", () => {
  it("keeps width and height for orientations that don't turn the image", () => {
    for (const orientation of [undefined, 1, 2, 3, 4]) {
      expect(orientedSize({ width: 4032, height: 3024 }, orientation)).toEqual({
        width: 4032,
        height: 3024,
      });
    }
  });

  it("swaps width and height for orientations that turn it a quarter", () => {
    for (const orientation of [5, 6, 7, 8]) {
      expect(orientedSize({ width: 4032, height: 3024 }, orientation)).toEqual({
        width: 3024,
        height: 4032,
      });
    }
  });

  it("treats an orientation outside 1 to 8 as upright", () => {
    for (const orientation of [0, 9, -1, 6.5]) {
      expect(orientedSize({ width: 40, height: 30 }, orientation)).toEqual({
        width: 40,
        height: 30,
      });
    }
  });
});

describe("fitInside", () => {
  it("scales a landscape image so its long edge is the box", () => {
    expect(fitInside({ width: 4032, height: 3024 }, 1600)).toEqual({
      width: 1600,
      height: 1200,
    });
  });

  it("scales a portrait image so its long edge is the box", () => {
    expect(fitInside({ width: 3024, height: 4032 }, 320)).toEqual({
      width: 240,
      height: 320,
    });
  });

  it("rounds the short edge to the nearest pixel", () => {
    // 1000 x 333 into 320: 333 * 0.32 = 106.56.
    expect(fitInside({ width: 1000, height: 333 }, 320)).toEqual({
      width: 320,
      height: 107,
    });
  });

  it("never enlarges an image already inside the box", () => {
    expect(fitInside({ width: 800, height: 600 }, 1600)).toEqual({
      width: 800,
      height: 600,
    });
    expect(fitInside({ width: 1600, height: 900 }, 1600)).toEqual({
      width: 1600,
      height: 900,
    });
  });

  it("keeps a very thin image at least one pixel wide", () => {
    expect(fitInside({ width: 10000, height: 2 }, 320)).toEqual({
      width: 320,
      height: 1,
    });
  });

  it("refuses a size that isn't a positive whole number of pixels", () => {
    for (const size of [
      { width: 0, height: 10 },
      { width: 10, height: -1 },
      { width: 10.5, height: 10 },
      { width: Number.NaN, height: 10 },
    ]) {
      expect(() => fitInside(size, 320)).toThrow(RangeError);
    }
  });
});

describe("DERIVATIVE_KINDS", () => {
  it("makes WebP thumbnails and display copies of entry images", () => {
    expect(DERIVATIVE_KINDS.thumb_320).toMatchObject({
      maxEdge: 320,
      contentType: "image/webp",
    });
    expect(DERIVATIVE_KINDS.display_1600).toMatchObject({
      maxEdge: 1600,
      contentType: "image/webp",
    });
  });
});

describe("planImageDerivatives", () => {
  it("plans each kind from the upright size of the source", () => {
    // An iPhone portrait photo: stored landscape, EXIF orientation 6.
    expect(
      planImageDerivatives({ width: 4032, height: 3024, orientation: 6 }, [
        "thumb_320",
        "display_1600",
      ])
    ).toEqual([
      {
        kind: "thumb_320",
        width: 240,
        height: 320,
        contentType: "image/webp",
      },
      {
        kind: "display_1600",
        width: 1200,
        height: 1600,
        contentType: "image/webp",
      },
    ]);
  });

  it("keeps a small source at its own size in every kind it fits", () => {
    expect(
      planImageDerivatives({ width: 300, height: 200 }, [
        "thumb_320",
        "display_1600",
      ])
    ).toEqual([
      {
        kind: "thumb_320",
        width: 300,
        height: 200,
        contentType: "image/webp",
      },
      {
        kind: "display_1600",
        width: 300,
        height: 200,
        contentType: "image/webp",
      },
    ]);
  });

  it("plans only the kinds asked for, once each, in the order given", () => {
    expect(
      planImageDerivatives({ width: 2000, height: 1000 }, [
        "display_1600",
        "display_1600",
      ]).map((derivative) => derivative.kind)
    ).toEqual(["display_1600"]);
  });
});

describe("isBelowMinShortEdge", () => {
  it("is disabled when minShortEdgePx is undefined or 0", () => {
    expect(isBelowMinShortEdge({ width: 100, height: 100 })).toBe(false);
    expect(isBelowMinShortEdge({ width: 100, height: 100 }, 0)).toBe(false);
  });

  it("rejects images whose short edge is below the floor and accepts those at or above it", () => {
    expect(isBelowMinShortEdge({ width: 400, height: 800 }, 600)).toBe(true);
    expect(isBelowMinShortEdge({ width: 800, height: 400 }, 600)).toBe(true);
    expect(isBelowMinShortEdge({ width: 600, height: 800 }, 600)).toBe(false);
    expect(isBelowMinShortEdge({ width: 800, height: 600 }, 600)).toBe(false);
  });

  it("accounts for EXIF orientation on rotated images", () => {
    expect(
      isBelowMinShortEdge({ width: 600, height: 400, orientation: 6 }, 600)
    ).toBe(true);
    expect(
      isBelowMinShortEdge({ width: 800, height: 600, orientation: 6 }, 600)
    ).toBe(false);
  });
});

describe("PDF page preview derivative kinds", () => {
  it("builds and parses 1-indexed pdf_page_<n> kinds and uses jpg extension", () => {
    expect(pdfPageKind(1)).toBe("pdf_page_1");
    expect(pdfPageKind(12)).toBe("pdf_page_12");
    expect(parsePdfPageKind("pdf_page_1")).toBe(1);
    expect(parsePdfPageKind("pdf_page_40")).toBe(40);
    expect(parsePdfPageKind("pdf_page_0")).toBeNull();
    expect(parsePdfPageKind("pdf_page_01")).toBeNull();
    expect(parsePdfPageKind("pdf_clean")).toBeNull();
    expect(parsePdfPageKind("display_1600")).toBeNull();
    expect(derivativeExtension("pdf_page_1")).toBe("jpg");
    expect(() => pdfPageKind(0)).toThrow(RangeError);
    expect(() => pdfPageKind(-1)).toThrow(RangeError);
    expect(() => pdfPageKind(1.5)).toThrow(RangeError);
  });
});
