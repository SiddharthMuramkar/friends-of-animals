import { describe, expect, it, vi } from "vitest";

import { SITE_ART_IDS } from "./art";
import { siteArt, siteArtIfMade } from "./index";
import type { PlannedArtId } from "./planned";

// next's bundler turns each .webp import into StaticImageData; Vite gives a
// URL string, so the generated imports are faked here.
vi.mock("./generated", () => ({
  ART_FILES: new Proxy(
    {},
    {
      get: (_, id) => ({
        src: `/_next/static/media/${String(id)}.0abc.webp`,
        width: 640,
        height: 480,
        blurDataURL: "data:image/webp;base64,UklGRg==",
        blurWidth: 8,
        blurHeight: 6,
      }),
    }
  ),
}));

describe("siteArt", () => {
  it("gives every drawing a plain src without the blur placeholder", () => {
    for (const id of SITE_ART_IDS) {
      const { src, plain } = siteArt(id);
      expect(plain).toStrictEqual({
        src: src.src,
        width: src.width,
        height: src.height,
      });
      expect(src.blurDataURL).toBeDefined();
    }
  });
});

describe("siteArtIfMade", () => {
  it("gives a made drawing, and null for one that isn't made yet", () => {
    const made = "living-cat" as PlannedArtId;
    const notMade = "living-not-made" as PlannedArtId;
    expect(siteArtIfMade(made)).toStrictEqual(siteArt("living-cat"));
    expect(siteArtIfMade(notMade)).toBeNull();
  });
});
