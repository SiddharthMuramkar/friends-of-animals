import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { HOSTED_IMAGE_JOB_PATH } from "../src/worker-media/process-media";

import {
  checkHostedImageJobBundle,
  COMMONJS_MARKER,
  ensureMiddlewareTraceHasCommonJsMarker,
  ensureProxyLoadsAsCommonJs,
  governingPackage,
  MEDIA_FUNCTION,
  MIDDLEWARE_NFT_COMMONJS_MARKER,
  MIDDLEWARE_NFT_TRACE,
  PROXY_ENTRY,
  PROXY_FUNCTION,
  wholeProjectTraces,
} from "./vercel-output";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** What `vercel build` leaves behind, as far as the proxy's function goes. */
function buildOutput({
  filePathMap = {
    "package.json": "package.json",
    [PROXY_ENTRY]: PROXY_ENTRY,
    ".next/server/chunks/proxy.js": ".next/server/chunks/proxy.js",
  },
  marker = '{"type": "commonjs"}',
  config = true,
}: {
  filePathMap?: Record<string, string>;
  marker?: string | null;
  config?: boolean;
} = {}): { root: string; configPath: string } {
  const root = mkdtempSync(path.join(tmpdir(), "vercel-output-"));
  roots.push(root);
  // This repo's package.json: the reason the marker matters.
  writeFileSync(path.join(root, "package.json"), '{"type": "module"}');
  mkdirSync(path.join(root, ".next/server/chunks"), { recursive: true });
  writeFileSync(path.join(root, PROXY_ENTRY), "module.exports = {};");
  if (marker !== null) writeFileSync(path.join(root, COMMONJS_MARKER), marker);
  const configPath = path.join(root, PROXY_FUNCTION, ".vc-config.json");
  if (config) {
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        handler: "___next_launcher.cjs",
        runtime: "nodejs26.x",
        filePathMap,
      })
    );
  }
  return { root, configPath };
}

function readConfig(configPath: string): {
  handler: string;
  runtime: string;
  filePathMap: Record<string, string>;
} {
  return JSON.parse(readFileSync(configPath, "utf8"));
}

describe("checkHostedImageJobBundle", () => {
  it("requires the compiled image job in the media function's output", () => {
    const { root } = buildOutput();
    const dir = path.join(root, MEDIA_FUNCTION);
    mkdirSync(dir, { recursive: true });
    const config = path.join(dir, ".vc-config.json");
    writeFileSync(config, JSON.stringify({ filePathMap: {} }));
    expect(() => checkHostedImageJobBundle(root)).toThrow(
      HOSTED_IMAGE_JOB_PATH
    );

    writeFileSync(
      config,
      JSON.stringify({
        filePathMap: { [HOSTED_IMAGE_JOB_PATH]: HOSTED_IMAGE_JOB_PATH },
      })
    );
    expect(() => checkHostedImageJobBundle(root)).not.toThrow();
  });
});

describe("governingPackage", () => {
  it("is the nearest package.json at or above the file's folder", () => {
    const files = new Set(["package.json", ".next/package.json", PROXY_ENTRY]);
    expect(governingPackage(files, PROXY_ENTRY)).toBe(".next/package.json");
    expect(governingPackage(files, "src/proxy.ts")).toBe("package.json");
  });

  it("is the root package.json when the function has no closer one", () => {
    // The bundle `vercel build` makes today: Node then reads this
    // repo's "type": "module" and won't require() the proxy.
    const files = new Set(["package.json", PROXY_ENTRY]);
    expect(governingPackage(files, PROXY_ENTRY)).toBe("package.json");
  });

  it("is nothing when no package.json is above the file", () => {
    expect(governingPackage(new Set([PROXY_ENTRY]), PROXY_ENTRY)).toBeNull();
  });
});

describe("ensureProxyLoadsAsCommonJs", () => {
  it("adds the CommonJS marker the builder left out of the proxy function", () => {
    const { root, configPath } = buildOutput();
    const before = readConfig(configPath);
    expect(
      governingPackage(new Set(Object.keys(before.filePathMap)), PROXY_ENTRY)
    ).toBe("package.json");

    expect(ensureProxyLoadsAsCommonJs(root)).toEqual({ added: true });

    const after = readConfig(configPath);
    expect(after.filePathMap).toEqual({
      ...before.filePathMap,
      [COMMONJS_MARKER]: COMMONJS_MARKER,
    });
    expect(
      governingPackage(new Set(Object.keys(after.filePathMap)), PROXY_ENTRY)
    ).toBe(COMMONJS_MARKER);
    // Nothing else about the function changes.
    expect({ ...after, filePathMap: null }).toEqual({
      ...before,
      filePathMap: null,
    });
  });

  it("leaves a function that already has the marker untouched", () => {
    const { root, configPath } = buildOutput({
      filePathMap: {
        "package.json": "package.json",
        [COMMONJS_MARKER]: COMMONJS_MARKER,
        [PROXY_ENTRY]: PROXY_ENTRY,
      },
    });
    const before = readFileSync(configPath, "utf8");

    expect(ensureProxyLoadsAsCommonJs(root)).toEqual({ added: false });
    expect(readFileSync(configPath, "utf8")).toBe(before);
  });

  it("refuses an output with no proxy function", () => {
    const { root } = buildOutput({ config: false });
    expect(() => ensureProxyLoadsAsCommonJs(root)).toThrow(
      /_middleware\.func\/\.vc-config\.json/
    );
  });

  it("refuses a proxy function that doesn't list its entry", () => {
    const { root, configPath } = buildOutput({
      filePathMap: { "package.json": "package.json" },
    });
    const before = readFileSync(configPath, "utf8");

    expect(() => ensureProxyLoadsAsCommonJs(root)).toThrow(
      /\.next\/server\/middleware\.js/
    );
    expect(readFileSync(configPath, "utf8")).toBe(before);
  });

  it.each([
    { outcome: "is missing", marker: null },
    { outcome: 'says "type": "module"', marker: '{"type": "module"}' },
    { outcome: "names no type", marker: "{}" },
  ])("refuses a build whose .next/package.json $outcome", ({ marker }) => {
    const { root, configPath } = buildOutput({ marker });
    const before = readFileSync(configPath, "utf8");

    expect(() => ensureProxyLoadsAsCommonJs(root)).toThrow(
      /\.next\/package\.json/
    );
    expect(readFileSync(configPath, "utf8")).toBe(before);
  });

  it("refuses a function where a closer package.json would still decide", () => {
    const { root, configPath } = buildOutput({
      filePathMap: {
        "package.json": "package.json",
        ".next/server/package.json": "package.json",
        [PROXY_ENTRY]: PROXY_ENTRY,
      },
    });
    const before = readFileSync(configPath, "utf8");

    expect(() => ensureProxyLoadsAsCommonJs(root)).toThrow(
      /\.next\/server\/package\.json/
    );
    expect(readFileSync(configPath, "utf8")).toBe(before);
  });
});

describe("ensureMiddlewareTraceHasCommonJsMarker", () => {
  function nextBuildOutput({
    files = ["chunks/proxy.js"],
    marker = '{"type": "commonjs"}',
    trace = true,
    adapterConfig,
  }: {
    files?: unknown;
    marker?: string | null;
    trace?: boolean;
    adapterConfig?: Record<string, unknown>;
  } = {}): { nextDir: string; tracePath: string; adapterConfigPath: string } {
    const root = mkdtempSync(path.join(tmpdir(), "next-middleware-trace-"));
    roots.push(root);
    const nextDir = path.join(root, ".next");
    mkdirSync(path.join(nextDir, "server"), { recursive: true });
    if (marker !== null) {
      writeFileSync(path.join(nextDir, "package.json"), marker);
    }
    const tracePath = path.join(nextDir, MIDDLEWARE_NFT_TRACE);
    if (trace) {
      writeFileSync(tracePath, JSON.stringify({ version: 1, files }));
    }
    const adapterConfigPath = path.join(
      nextDir,
      "output",
      "functions",
      "_middleware.func",
      ".vc-config.json"
    );
    if (adapterConfig) {
      mkdirSync(path.dirname(adapterConfigPath), { recursive: true });
      writeFileSync(adapterConfigPath, JSON.stringify(adapterConfig));
    }
    return { nextDir, tracePath, adapterConfigPath };
  }

  it("adds ../package.json to middleware.js.nft.json when missing", () => {
    const { nextDir, tracePath } = nextBuildOutput();

    expect(ensureMiddlewareTraceHasCommonJsMarker(nextDir)).toEqual({
      added: true,
    });

    const after = JSON.parse(readFileSync(tracePath, "utf8")) as {
      version: number;
      files: string[];
    };
    expect(after).toEqual({
      version: 1,
      files: ["chunks/proxy.js", MIDDLEWARE_NFT_COMMONJS_MARKER],
    });
  });

  it("leaves middleware.js.nft.json untouched when ../package.json is already listed", () => {
    const { nextDir, tracePath } = nextBuildOutput({
      files: ["chunks/proxy.js", MIDDLEWARE_NFT_COMMONJS_MARKER],
    });
    const before = readFileSync(tracePath, "utf8");

    expect(ensureMiddlewareTraceHasCommonJsMarker(nextDir)).toEqual({
      added: false,
    });
    expect(readFileSync(tracePath, "utf8")).toBe(before);
  });

  it("also adds .next/package.json to adapter _middleware.func output when present", () => {
    const { nextDir, adapterConfigPath } = nextBuildOutput({
      adapterConfig: {
        handler: "___next_launcher.cjs",
        filePathMap: { [PROXY_ENTRY]: PROXY_ENTRY },
        fileHashes: { [PROXY_ENTRY]: "abc" },
      },
    });

    expect(ensureMiddlewareTraceHasCommonJsMarker(nextDir)).toEqual({
      added: true,
    });

    const after = JSON.parse(readFileSync(adapterConfigPath, "utf8")) as {
      filePathMap: Record<string, string>;
      fileHashes: Record<string, string>;
    };
    expect(after.filePathMap[COMMONJS_MARKER]).toBe(COMMONJS_MARKER);
    expect(after.fileHashes[COMMONJS_MARKER]).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses a build with no middleware.js.nft.json", () => {
    const { nextDir } = nextBuildOutput({ trace: false });
    expect(() => ensureMiddlewareTraceHasCommonJsMarker(nextDir)).toThrow(
      /middleware\.js\.nft\.json/
    );
  });

  it.each([
    { outcome: "is missing", marker: null },
    { outcome: 'says "type": "module"', marker: '{"type": "module"}' },
    { outcome: "names no type", marker: "{}" },
  ])("refuses a build whose .next/package.json $outcome", ({ marker }) => {
    const { nextDir } = nextBuildOutput({ marker });
    expect(() => ensureMiddlewareTraceHasCommonJsMarker(nextDir)).toThrow(
      /\.next\/package\.json/
    );
  });
});

describe("wholeProjectTraces", () => {
  function withFunction(root: string, name: string, files: string[]) {
    const dir = path.join(root, ".vercel/output/functions", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, ".vc-config.json"),
      JSON.stringify({
        handler: "___next_launcher.cjs",
        filePathMap: Object.fromEntries(files.map((f) => [f, f])),
      })
    );
  }

  it("passes functions that carry only their own code", () => {
    const { root } = buildOutput();
    withFunction(root, "index.func", [
      ".next/server/app/page.js",
      "node_modules/next/package.json",
      "src/server/db/types/encrypted-text.ts",
    ]);
    expect(wholeProjectTraces(root)).toEqual([]);
  });

  it("names each function the build traced the whole repository into", () => {
    // A dynamic fs path in server code made every function carry the README
    // and the migration snapshots: ~115 MB each.
    const { root } = buildOutput({
      filePathMap: {
        "package.json": "package.json",
        [PROXY_ENTRY]: PROXY_ENTRY,
        "README.md": "README.md",
      },
    });
    withFunction(root, "index.func", [
      ".next/server/app/page.js",
      "drizzle/meta/0000_snapshot.json",
    ]);
    withFunction(root, "api/ok.func", [".next/server/app/api/ok.js"]);
    expect(wholeProjectTraces(root).toSorted()).toEqual([
      "_middleware.func",
      "index.func",
    ]);
  });
});
