import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildMediaSandboxSnapshot,
  MEDIA_BUILD_MIRRORS,
  parseBuildSnapshotArgs,
  type MediaSnapshotBuild,
  type MediaSnapshotBuilder,
} from "./build-snapshot";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DOCKERFILE = join(HERE, "Dockerfile");
const HELPER = join(HERE, "render-essay-pdf");

function runHelper(
  workDir: string,
  fakeBinDir: string
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", [HELPER, workDir], {
      env: {
        NODE_ENV: "test",
        PATH: `${fakeBinDir}:/usr/bin:/bin`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    void once(child, "close").then(([code]) =>
      resolve({ code: code as number | null, stdout, stderr })
    );
  });
}

function makeFakePdftoppm(binDir: string, body: string) {
  const path = join(binDir, "pdftoppm");
  writeFileSync(path, `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
  chmodSync(path, 0o755);
}

describe("infra/media-sandbox Dockerfile", () => {
  it("pins a minimal base image by digest with ffmpeg, poppler-utils, helper, and non-root user", () => {
    const content = readFileSync(DOCKERFILE, "utf8");
    expect(content).toMatch(/^FROM\s+[^\s]+@sha256:[0-9a-f]{64}$/m);
    expect(content).toContain("ffmpeg");
    expect(content).toContain("poppler-utils");
    expect(content).toContain("ffprobe");
    expect(content).toContain("pdftoppm");
    expect(content).toContain("pdfinfo");
    expect(content).toMatch(
      /COPY\s+--chmod=755\s+render-essay-pdf\s+\/usr\/local\/bin\/foa-render-essay-pdf/
    );
    expect(content).toContain("WORKDIR /vercel/sandbox");
    const users = [...content.matchAll(/^USER\s+(\S+)$/gm)].map((m) => m[1]);
    expect(users.length).toBeGreaterThanOrEqual(1);
    expect(users.at(-1)).not.toBe("root");
  });
});

describe("infra/media-sandbox/render-essay-pdf", () => {
  it("packs valid P6 PPM pages into clean.pdf, writes per-page JPEG previews + pages.json, and removes temporary files", async () => {
    const root = mkdtempSync(join(tmpdir(), "foa-render-pdf-test-"));
    const bin = join(root, "bin");
    const work = join(root, "work");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(bin);
    mkdirSync(work);
    try {
      writeFileSync(join(work, "original.pdf"), "%PDF-1.4\n%%EOF\n");
      makeFakePdftoppm(
        bin,
        [
          'prefix="${@: -1}"',
          'if [[ " $* " == *" -jpeg "* ]]; then',
          '  python3 -c \'import sys; p=sys.argv[1]; jpg=bytes([0xff,0xd8,0xff,0xc0,0x00,0x0b,0x08,0x02,0x00,0x01,0x90,0x01,0x01,0x11,0x00,0xff,0xd9]); open(p+"-01.jpg","wb").write(jpg); open(p+"-02.jpg","wb").write(jpg)\' "$prefix"',
          "else",
          '  python3 -c \'import sys; p=sys.argv[1]; open(p+"-01.ppm","wb").write(b"P6\\n4 3\\n255\\n"+b"\\xaa\\xbb\\xcc"*12); open(p+"-02.ppm","wb").write(b"P6\\n3 4\\n255\\n"+b"\\x11\\x22\\x33"*12)\' "$prefix"',
          "fi",
        ].join("\n")
      );
      const res = await runHelper(work, bin);
      expect(res).toEqual({ code: 0, stdout: "", stderr: "" });
      const clean = readFileSync(join(work, "clean.pdf"));
      const text = clean.toString("latin1");
      expect(text.startsWith("%PDF-1.4\n")).toBe(true);
      expect(text).toContain("/Count 2");
      expect(text).toContain("/Filter /FlateDecode");
      expect(text).toMatch(/startxref\s+\d+\s+%%EOF\s*$/);
      expect(
        JSON.parse(readFileSync(join(work, "pages.json"), "utf8"))
      ).toEqual({ count: 2 });
      expect([
        ...readFileSync(join(work, "page-1.jpg")).subarray(0, 3),
      ]).toEqual([0xff, 0xd8, 0xff]);
      expect([
        ...readFileSync(join(work, "page-2.jpg")).subarray(0, 3),
      ]).toEqual([0xff, 0xd8, 0xff]);
      expect(readdirSync(work).filter((name) => name.endsWith(".ppm"))).toEqual(
        []
      );
      expect(
        readdirSync(work).filter((name) => name.startsWith("preview-"))
      ).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exits 10 when the document exceeds 40 pages", async () => {
    const root = mkdtempSync(join(tmpdir(), "foa-render-pdf-41-"));
    const bin = join(root, "bin");
    const work = join(root, "work");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(bin);
    mkdirSync(work);
    try {
      writeFileSync(join(work, "original.pdf"), "%PDF-1.4\n%%EOF\n");
      makeFakePdftoppm(
        bin,
        [
          'prefix="${@: -1}"',
          'python3 -c \'import sys; p=sys.argv[1]; [open(f"{p}-{i:02d}.ppm","wb").write(b"P6\\n1 1\\n255\\n\\x00\\x00\\x00") for i in range(1,42)]\' "$prefix"',
        ].join("\n")
      );
      const res = await runHelper(work, bin);
      expect(res).toEqual({ code: 10, stdout: "", stderr: "" });
      expect(readdirSync(work)).not.toContain("clean.pdf");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exits 11 and discards stderr when pdftoppm emits any warning", async () => {
    const root = mkdtempSync(join(tmpdir(), "foa-render-pdf-warn-"));
    const bin = join(root, "bin");
    const work = join(root, "work");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(bin);
    mkdirSync(work);
    try {
      writeFileSync(join(work, "original.pdf"), "%PDF-1.4\n%%EOF\n");
      makeFakePdftoppm(
        bin,
        [
          'prefix="${@: -1}"',
          'echo "Syntax Warning: SECRET_STUDENT_NAME_LEAK" >&2',
          'python3 -c \'import sys; open(sys.argv[1]+"-01.ppm","wb").write(b"P6\\n1 1\\n255\\n\\x00\\x00\\x00")\' "$prefix"',
        ].join("\n")
      );
      const res = await runHelper(work, bin);
      expect(res).toEqual({ code: 11, stdout: "", stderr: "" });
      expect(res.stdout).not.toContain("SECRET_STUDENT_NAME_LEAK");
      expect(res.stderr).not.toContain("SECRET_STUDENT_NAME_LEAK");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exits 12 when pdftoppm fails with renderer exit code 2", async () => {
    const root = mkdtempSync(join(tmpdir(), "foa-render-pdf-exit2-"));
    const bin = join(root, "bin");
    const work = join(root, "work");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(bin);
    mkdirSync(work);
    try {
      writeFileSync(join(work, "original.pdf"), "%PDF-1.4\n%%EOF\n");
      makeFakePdftoppm(bin, "exit 2");
      const res = await runHelper(work, bin);
      expect(res).toEqual({ code: 12, stdout: "", stderr: "" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("buildMediaSandboxSnapshot", () => {
  function fakeBuilder(
    options: {
      installed?: boolean;
      failCommand?: string;
      snapshotId?: string;
      delayMs?: number;
    } = {}
  ) {
    const calls: Array<{ command: string; args: string[] }> = [];
    const written = new Map<string, Uint8Array>();
    let stopped = 0;
    let installed = options.installed ?? false;

    const build: MediaSnapshotBuild = {
      async writeFiles(files) {
        for (const f of files) written.set(f.path, f.content);
      },
      async run(command, args = []) {
        if (options.delayMs) {
          await new Promise((r) => setTimeout(r, options.delayMs));
        }
        calls.push({ command, args });
        if (options.failCommand && command === options.failCommand) {
          return { exitCode: 1, stdout: "", stderr: "failed" };
        }
        if (
          !installed &&
          (command === "ffmpeg" ||
            command === "ffprobe" ||
            command === "pdftoppm" ||
            command === "pdfinfo") &&
          args.length === 1 &&
          (args[0] === "-version" || args[0] === "-v")
        ) {
          return { exitCode: 127, stdout: "", stderr: "not found" };
        }
        if (command === "apt-get" && args[0] === "install") {
          installed = true;
        }
        return { exitCode: 0, stdout: "ok\n", stderr: "" };
      },
      async snapshot() {
        return options.snapshotId ?? "snap_media_built_123";
      },
      async stop() {
        stopped += 1;
      },
    };
    const builder: MediaSnapshotBuilder = {
      async open() {
        return build;
      },
    };
    return { builder, calls, written, getStopped: () => stopped };
  }

  it("installs ffmpeg and poppler-utils, installs the PDF helper, validates binaries, snapshots, and stops", async () => {
    const { builder, calls, written, getStopped } = fakeBuilder();
    const result = await buildMediaSandboxSnapshot(builder);
    expect(result).toEqual({ snapshotId: "snap_media_built_123" });
    expect(getStopped()).toBe(1);
    expect(written.has("/usr/local/bin/foa-render-essay-pdf")).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.command === "apt-get" &&
          c.args.includes("ffmpeg") &&
          c.args.includes("poppler-utils")
      )
    ).toBe(true);
    expect(calls.some((c) => c.command === "ffmpeg")).toBe(true);
    expect(calls.some((c) => c.command === "ffprobe")).toBe(true);
    expect(calls.some((c) => c.command === "pdftoppm")).toBe(true);
    expect(calls.some((c) => c.command === "pdfinfo")).toBe(true);
    expect(MEDIA_BUILD_MIRRORS.length).toBeGreaterThan(0);
  });

  it("always stops the build Sandbox on validation failure or timeout", async () => {
    const failing = fakeBuilder({ installed: true, failCommand: "pdfinfo" });
    await expect(buildMediaSandboxSnapshot(failing.builder)).rejects.toThrow(
      /Media sandbox snapshot build failed: validation/
    );
    expect(failing.getStopped()).toBe(1);

    const slow = fakeBuilder({ installed: true, delayMs: 60 });
    await expect(
      buildMediaSandboxSnapshot(slow.builder, { timeoutMs: 20 })
    ).rejects.toThrow(/Media sandbox snapshot build failed: timeout/);
    expect(slow.getStopped()).toBe(1);
  });

  it("parses approved regions and rejects invalid CLI arguments", () => {
    expect(parseBuildSnapshotArgs(["--region", "sin1"])).toEqual({
      ok: true,
      region: "sin1",
    });
    expect(
      parseBuildSnapshotArgs([
        "--",
        "--region",
        "bom1",
        "--previous-snapshot",
        "snap_prev_1",
      ])
    ).toEqual({
      ok: true,
      region: "bom1",
      previousSnapshotId: "snap_prev_1",
    });
    expect(parseBuildSnapshotArgs(["--region", "iad1"]).ok).toBe(false);
    expect(parseBuildSnapshotArgs([]).ok).toBe(false);
  });
});
