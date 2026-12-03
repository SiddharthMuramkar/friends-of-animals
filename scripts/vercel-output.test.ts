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
  ensureProxyLoadsAsCommonJs,
  governingPackage,
  MEDIA_FUNCTION,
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
    // The bundle `vercel build` makes today (#291): Node then reads this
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
    // A dynamic fs path in server code (#324 round 2) made every function
    // carry the README, the docs and the migration snapshots: ~115 MB each.
    const { root } = buildOutput({
      filePathMap: {
        "package.json": "package.json",
        [PROXY_ENTRY]: PROXY_ENTRY,
        "README.md": "README.md",
      },
    });
    withFunction(root, "index.func", [
      ".next/server/app/page.js",
      "docs/adr/0001-ci-e2e-and-prebuilt-deploys.md",
    ]);
    withFunction(root, "api/ok.func", [".next/server/app/api/ok.js"]);
    expect(wholeProjectTraces(root).toSorted()).toEqual([
      "_middleware.func",
      "index.func",
    ]);
  });
});
