// What scripts/check-vercel-output.ts does to the output of `vercel build`,
// kept apart from the script so it can be tested on a made-up output.
//
// Next compiles the server to CommonJS and writes .next/package.json
// ({"type": "commonjs"}) to say so. This repo needs that file: its own
// package.json says "type": "module". The Vercel builder (@vercel/next,
// through vercel 68.0.0) ships it with every page's function but not with
// the proxy's. There Node finds only the root package.json, takes
// .next/server/middleware.js for an ES module, and Vercel's launcher can't
// require() it: every route src/proxy.ts matches answers 500
// (MIDDLEWARE_INVOCATION_FAILED, ERR_REQUIRE_ESM; #291).

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { HOSTED_IMAGE_JOB_PATH } from "../src/worker-media/process-media";

/** The proxy's function in the output of `vercel build`. */
export const PROXY_FUNCTION = ".vercel/output/functions/_middleware.func";

/** The compiled proxy, by its path inside that function. */
export const PROXY_ENTRY = ".next/server/middleware.js";

/** Next's note that everything under .next is CommonJS. */
export const COMMONJS_MARKER = ".next/package.json";

type FunctionConfig = {
  /** Path inside the function to the file's path in the repo. */
  filePathMap?: Record<string, string>;
};

/**
 * The package.json that decides whether Node loads `file` as CommonJS or as
 * an ES module: the nearest one at or above its folder. `files` are the
 * paths inside one function.
 */
export function governingPackage(
  files: ReadonlySet<string>,
  file: string
): string | null {
  for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
    const candidate = dir === "." ? "package.json" : `${dir}/package.json`;
    if (files.has(candidate)) return candidate;
    if (dir === ".") return null;
  }
}

/**
 * Gives the proxy's function the CommonJS marker, the same entry the builder
 * gives each page's function, unless it already has one. Throws when the
 * output isn't shaped as expected or the proxy still wouldn't load as
 * CommonJS, and then changes nothing: the deploy must stop before it uploads.
 */
export function ensureProxyLoadsAsCommonJs(root: string): { added: boolean } {
  const configPath = path.join(root, PROXY_FUNCTION, ".vc-config.json");
  if (!existsSync(configPath)) {
    throw new Error(
      `No ${PROXY_FUNCTION}/.vc-config.json. Run \`vercel build\` first. ` +
        "If the builder has moved the proxy's function, update scripts/vercel-output.ts."
    );
  }
  const config = JSON.parse(readFileSync(configPath, "utf8")) as FunctionConfig;
  const files = config.filePathMap;
  if (!files || !(PROXY_ENTRY in files)) {
    throw new Error(
      `${PROXY_FUNCTION} doesn't list ${PROXY_ENTRY}, so this check can't tell how the proxy loads. ` +
        "If the builder has changed how it lists a function's files, update scripts/vercel-output.ts."
    );
  }

  const markerPath = path.join(root, COMMONJS_MARKER);
  const markerType = existsSync(markerPath)
    ? (JSON.parse(readFileSync(markerPath, "utf8")) as { type?: unknown }).type
    : undefined;
  if (markerType !== "commonjs") {
    throw new Error(
      `${COMMONJS_MARKER} must say {"type": "commonjs"} for the proxy to load; ` +
        (markerType === undefined
          ? "it is missing or names no type."
          : `it says ${JSON.stringify(markerType)}.`)
    );
  }

  const governing = governingPackage(
    new Set([...Object.keys(files), COMMONJS_MARKER]),
    PROXY_ENTRY
  );
  if (governing !== COMMONJS_MARKER) {
    throw new Error(
      `${governing} decides how ${PROXY_ENTRY} loads in the proxy's function, not ${COMMONJS_MARKER}.`
    );
  }

  const added = !(COMMONJS_MARKER in files);
  if (added) {
    files[COMMONJS_MARKER] = COMMONJS_MARKER;
    writeFileSync(configPath, JSON.stringify(config));
  }
  return { added };
}

/** Where `vercel build` writes one folder per function. */
const FUNCTIONS_DIR = ".vercel/output/functions";

export const MEDIA_FUNCTION = `${FUNCTIONS_DIR}/api/queues/media.func`;

/** The private media function must carry the standalone image process. */
export function checkHostedImageJobBundle(root: string): void {
  const configPath = path.join(root, MEDIA_FUNCTION, ".vc-config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8")) as FunctionConfig;
  if (!Object.hasOwn(config.filePathMap ?? {}, HOSTED_IMAGE_JOB_PATH)) {
    throw new Error(`${MEDIA_FUNCTION} is missing ${HOSTED_IMAGE_JOB_PATH}`);
  }
}

/**
 * Files only a trace of the whole repository puts in a function. Server
 * code that reads the file system at a path Turbopack can't scope makes it
 * trace everything (the build warns "Dynamic filesystem access causes
 * tracing of the whole project"): every function then carries the README,
 * the docs and the migration snapshots, about 115 MB each, and each cold
 * start pays for it (#324 round 2). Mark such a call
 * `/* turbopackIgnore: true *\/`.
 */
function isWholeProjectFile(file: string): boolean {
  return (
    file === "README.md" ||
    file.startsWith("docs/") ||
    file.startsWith("drizzle/meta/")
  );
}

/**
 * The functions (by path under .vercel/output/functions) whose file list
 * shows the build traced the whole repository into them.
 */
export function wholeProjectTraces(root: string): string[] {
  const dir = path.join(root, FUNCTIONS_DIR);
  const found: string[] = [];
  for (const entry of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (path.basename(entry) !== ".vc-config.json") continue;
    const config = JSON.parse(
      readFileSync(path.join(dir, entry), "utf8")
    ) as FunctionConfig;
    if (Object.keys(config.filePathMap ?? {}).some(isWholeProjectFile)) {
      found.push(path.dirname(entry).split(path.sep).join("/"));
    }
  }
  return found;
}
