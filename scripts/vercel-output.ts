// What scripts/check-vercel-output.ts does to the output of `vercel build`,
// kept apart from the script so it can be tested on a made-up output.
//
// Next compiles the server to CommonJS and writes .next/package.json
// ({"type": "commonjs"}) to say so. This repo needs that file: its own
// package.json says "type": "module". The Vercel builder (@vercel/next,
// through vercel 68.0.0) ships it with every page's function but not with
// the proxy's. There Node finds only the root package.json, takes
// next/server/middleware.js for an ES module, and Vercel's launcher can't
// require() it: every route src/proxy.ts matches answers 500
// (MIDDLEWARE_INVOCATION_FAILED, ERR_REQUIRE_ESM).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { HOSTED_IMAGE_JOB_PATH } from "../src/worker-media/process-media";

/** The proxy's function in the output of `vercel build`. */
export const PROXY_FUNCTION = ".vercel/output/functions/_middleware.func";

/** The compiled proxy, by its path inside that function. */
export const PROXY_ENTRY = ".next/server/middleware.js";

/** Next's note that everything under .next is CommonJS. */
export const COMMONJS_MARKER = ".next/package.json";

/** The NFT trace file Next writes for the compiled proxy, under `.next/`. */
export const MIDDLEWARE_NFT_TRACE = "server/middleware.js.nft.json";

/** `.next/package.json` relative to `.next/server/`. */
export const MIDDLEWARE_NFT_COMMONJS_MARKER = "../package.json";

type FunctionConfig = {
  /** Path inside the function to the file's path in the repo. */
  filePathMap?: Record<string, string>;
  fileHashes?: Record<string, string>;
};

type TraceManifest = {
  files?: unknown;
  [key: string]: unknown;
};

function assertCommonJsMarker(markerPath: string, label: string): Buffer {
  const raw = existsSync(markerPath) ? readFileSync(markerPath) : null;
  const markerType = raw
    ? (JSON.parse(raw.toString("utf8")) as { type?: unknown }).type
    : undefined;
  if (markerType !== "commonjs" || !raw) {
    throw new Error(
      `${label} must say {"type": "commonjs"} for the proxy to load; ` +
        (markerType === undefined
          ? "it is missing or names no type."
          : `it says ${JSON.stringify(markerType)}.`)
    );
  }
  return raw;
}

/**
 * Ensures Next's middleware NFT trace lists `../package.json` (`.next/package.json`)
 * so `@vercel/next` packages the CommonJS marker into `_middleware.func` on both
 * local `vercel build` and remote Vercel Git builds. Also handles Next's
 * adapter output (`.next/output/functions/_middleware.func`) if present.
 */
export function ensureMiddlewareTraceHasCommonJsMarker(nextDir: string): {
  added: boolean;
} {
  const markerPath = path.join(nextDir, "package.json");
  const markerBytes = assertCommonJsMarker(markerPath, COMMONJS_MARKER);

  const tracePath = path.join(nextDir, MIDDLEWARE_NFT_TRACE);
  if (!existsSync(tracePath)) {
    throw new Error(
      `No ${path.join(path.basename(nextDir), MIDDLEWARE_NFT_TRACE)}. Run \`next build\` first. ` +
        "If Next has moved the proxy's trace file, update scripts/vercel-output.ts."
    );
  }

  const trace = JSON.parse(readFileSync(tracePath, "utf8")) as TraceManifest;
  if (
    !Array.isArray(trace.files) ||
    !trace.files.every((entry): entry is string => typeof entry === "string")
  ) {
    throw new Error(
      `${path.join(path.basename(nextDir), MIDDLEWARE_NFT_TRACE)} does not list string files.`
    );
  }

  let added = false;
  if (!trace.files.includes(MIDDLEWARE_NFT_COMMONJS_MARKER)) {
    trace.files = [...trace.files, MIDDLEWARE_NFT_COMMONJS_MARKER];
    writeFileSync(tracePath, JSON.stringify(trace));
    added = true;
  }

  // If Next's Vercel Build Adapter already emitted `.next/output/functions/_middleware.func`,
  // ensure its config also carries the CommonJS marker before Vercel packages `.next/output`.
  const adapterConfigPath = path.join(
    nextDir,
    "output",
    "functions",
    "_middleware.func",
    ".vc-config.json"
  );
  if (existsSync(adapterConfigPath)) {
    const adapterConfig = JSON.parse(
      readFileSync(adapterConfigPath, "utf8")
    ) as FunctionConfig;
    const files = adapterConfig.filePathMap;
    if (files && !(COMMONJS_MARKER in files)) {
      files[COMMONJS_MARKER] = COMMONJS_MARKER;
      if (adapterConfig.fileHashes) {
        adapterConfig.fileHashes[COMMONJS_MARKER] = createHash("sha256")
          .update(markerBytes)
          .digest("hex");
      }
      writeFileSync(adapterConfigPath, JSON.stringify(adapterConfig, null, 2));
      added = true;
    }
  }

  return { added };
}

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

  assertCommonJsMarker(path.join(root, COMMONJS_MARKER), COMMONJS_MARKER);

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
 * tracing of the whole project"): every function then carries the README
 * and the migration snapshots, about 115 MB each, and each cold
 * start pays for it. Mark such a call
 * `/* turbopackIgnore: true *\/`.
 */
function isWholeProjectFile(file: string): boolean {
  return file === "README.md" || file.startsWith("drizzle/meta/");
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
