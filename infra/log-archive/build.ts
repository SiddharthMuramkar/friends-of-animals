import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { appRouteTemplates } from "./route-templates";

const here = path.dirname(fileURLToPath(import.meta.url));

/** One Node bundle, independent of the website and its runtime dependencies. */
export async function buildLogArchive(outDir: string): Promise<string> {
  const output = path.join(outDir, "receiver.cjs");
  await build({
    entryPoints: [path.join(here, "start.ts")],
    outfile: output,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    define: {
      LOG_ARCHIVE_ROUTE_TEMPLATES: JSON.stringify(appRouteTemplates()),
    },
    legalComments: "none",
    logLevel: "silent",
  });
  return output;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const output = await buildLogArchive(path.join(here, "dist"));
  console.log(`Built ${path.relative(process.cwd(), output)}`);
}
