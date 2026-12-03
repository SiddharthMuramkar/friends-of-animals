// `pnpm test:media`: video, raster PDF and stamping contracts using
// local ffmpeg/ffprobe and Poppler binaries. No VPS image needed.
// See docs/media-activation.md for local prerequisites.
//
// FFMPEG and FFPROBE name other binaries, and FOA_MEDIA_TMPDIR another
// scratch folder, when they live elsewhere. `pnpm test` never runs these.

import { defineConfig } from "vitest/config";

import base from "./vitest.config";

export default defineConfig({
  resolve: base.resolve,
  test: {
    include: ["src/**/*.media.test.ts"],
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
  },
});
