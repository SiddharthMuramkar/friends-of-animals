import "server-only";

import { existsSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";

import type { StampProcessor } from "@/server/ports/media";
import { stampProcessor } from "@/server/ports/media-stamp";

const BRAND_DIRECTORY = "public/brand";
const REQUIRED_BRAND_ASSETS = [
  "foa-logo-watermark.png",
  "foa-logo-watermark-white.png",
  "foa-logo-watermark-black.png",
  "apple-touch-icon.png",
] as const;

export function hostedStampProcessor(): StampProcessor | undefined {
  const brandDirectory = join(
    /* turbopackIgnore: true */ process.cwd(),
    BRAND_DIRECTORY
  );
  if (
    !sharp.versions.vips ||
    !REQUIRED_BRAND_ASSETS.every((asset) =>
      existsSync(/* turbopackIgnore: true */ join(brandDirectory, asset))
    )
  ) {
    return undefined;
  }
  return stampProcessor({ brandDirectory });
}
