import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { buildLogArchive } from "./build";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

describe("buildLogArchive", () => {
  it("packs the receiver into a Lambda zip of one index.mjs that imports only Node and the S3 client", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "foa-log-archive-"));
    dirs.push(dir);

    const zip = await buildLogArchive(dir);

    expect(zip).toBe(path.join(dir, "log-archive.zip"));
    const listing = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" });
    expect(listing.trim().split("\n")).toEqual(["index.mjs"]);
    const code = execFileSync("unzip", ["-p", zip, "index.mjs"], {
      encoding: "utf8",
    });
    expect(code).toMatch(/export\s*\{[^}]*\bhandler\b/);
    const imports = [...code.matchAll(/^import\s.*?from\s*"([^"]+)"/gm)].map(
      (match) => match[1]
    );
    for (const specifier of imports) {
      expect(specifier).toMatch(/^(node:|@aws-sdk\/client-s3$)/);
    }
    // Route names are built into the package; the app source is not deployed.
    expect(code).toContain("/receipts/[token]");
  });
});
