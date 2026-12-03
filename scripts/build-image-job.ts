import { build } from "esbuild";

import { HOSTED_IMAGE_JOB_PATH } from "../src/worker-media/process-media";

await build({
  entryPoints: ["src/worker-media/image-job.ts"],
  outfile: HOSTED_IMAGE_JOB_PATH,
  bundle: true,
  platform: "node",
  target: "node26",
  // The HEIC bundle contains its WASM decoder. Keep sharp's native addon
  // and platform-specific libvips packages in their normal module layout.
  external: ["sharp"],
  format: "cjs",
});
