import { describe, expect, it, vi } from "vitest";

import { FakeErrorReporter } from "@/test/fakes/errors";
import { bareJpeg } from "@/test/fakes/media";
import { readMediaFixture } from "@/test/media-fixtures";
import { essayPdf, fakeRasterPdf } from "@/test/pdf-fixtures";

import { MediaError } from "./media";
import { streamOf } from "./media.contract";
import { sandboxPdfProcessor, sandboxVideoProcessor } from "./media-sandbox";
import { boundedSandboxRunner } from "./sandbox-runner";
import { vercelSandboxProvider } from "./sandbox-vercel";

const MP4_BYTES = Uint8Array.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);
const JPEG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff,
  0xd9,
]);

const sdk = vi.hoisted(() => ({
  created: [] as Record<string, unknown>[],
  commands: [] as Array<{ cmd: string; args: string[] }>,
  running: 0,
  failNext: false as false | "snapshot_not_found",
  cleanPdf: new Uint8Array() as Uint8Array,
}));

vi.mock("@vercel/sandbox", () => {
  class Sandbox {
    #files = new Map<string, Uint8Array>();
    #stopped = false;
    constructor(readonly params: Record<string, unknown>) {}
    static async create(params: Record<string, unknown>) {
      sdk.created.push(params);
      const failure = sdk.failNext;
      sdk.failNext = false;
      if (failure === "snapshot_not_found") {
        throw Object.assign(new Error("Gone"), {
          response: { status: 410 },
          json: { error: { code: "snapshot_not_found" } },
        });
      }
      sdk.running += 1;
      return new Sandbox(params);
    }
    currentSession() {
      return { region: this.params.region };
    }
    async writeFiles(files: { path: string; content: Uint8Array }[]) {
      for (const file of files) this.#files.set(file.path, file.content);
    }
    async runCommand({ cmd, args = [] }: { cmd: string; args?: string[] }) {
      sdk.commands.push({ cmd, args });
      if (cmd === "ffprobe") {
        return {
          exitCode: 0,
          stdout: async () =>
            JSON.stringify({
              streams: [
                {
                  codec_type: "video",
                  codec_name: "h264",
                  width: 1280,
                  height: 720,
                },
              ],
              format: { duration: "12.0" },
            }),
          stderr: async () => "",
        };
      }
      if (cmd === "ffmpeg") {
        const out = args.at(-1) ?? "";
        if (out.endsWith("copy.mp4")) this.#files.set(out, MP4_BYTES);
        if (out.endsWith("poster.jpg")) this.#files.set(out, JPEG_BYTES);
        return { exitCode: 0, stdout: async () => "", stderr: async () => "" };
      }
      if (cmd === "/usr/local/bin/foa-render-essay-pdf") {
        this.#files.set("/vercel/sandbox/clean.pdf", sdk.cleanPdf);
        this.#files.set(
          "/vercel/sandbox/pages.json",
          new TextEncoder().encode(JSON.stringify({ count: 2 }))
        );
        this.#files.set("/vercel/sandbox/page-1.jpg", bareJpeg(900, 1200));
        this.#files.set("/vercel/sandbox/page-2.jpg", bareJpeg(900, 1200));
        return { exitCode: 0, stdout: async () => "", stderr: async () => "" };
      }
      if (cmd === "stat") {
        const file = this.#files.get(args.at(-1) ?? "");
        return {
          exitCode: file ? 0 : 1,
          stdout: async () => (file ? `${file.byteLength}\n` : ""),
          stderr: async () => "",
        };
      }
      return { exitCode: 127, stdout: async () => "", stderr: async () => "" };
    }
    async readFileToBuffer({ path }: { path: string }) {
      const file = this.#files.get(path);
      return file ? Buffer.from(file) : null;
    }
    async stop() {
      if (!this.#stopped) sdk.running -= 1;
      this.#stopped = true;
    }
    async delete() {}
  }
  return { Sandbox };
});

describe("Vercel Sandbox SDK transport boundary for media processors", () => {
  it("passes zero secrets and networkPolicy=deny-all for video and essay_pdf jobs", async () => {
    sdk.created.length = 0;
    sdk.commands.length = 0;
    sdk.running = 0;
    sdk.failNext = false;
    sdk.cleanPdf = fakeRasterPdf();

    vi.stubEnv("DATABASE_URL", "postgres://secret:pw@host/db");
    vi.stubEnv("R2_MEDIA_SECRET_ACCESS_KEY", "r2-secret-never-passed");
    try {
      const runner = boundedSandboxRunner(vercelSandboxProvider());
      const errors = new FakeErrorReporter();
      const video = sandboxVideoProcessor({
        runner,
        region: "sin1",
        snapshotId: "snap_media_sdk",
        errors,
      });
      const pdf = sandboxPdfProcessor({
        runner,
        region: "sin1",
        snapshotId: "snap_media_sdk",
        errors,
      });

      const videoResult = await video.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      });
      expect(videoResult.derivatives).toHaveLength(2);

      const pdfResult = await pdf.processPdf({ bytes: essayPdf() });
      expect(pdfResult.bytes).toEqual(sdk.cleanPdf);
      expect(pdfResult.pages.map((p) => p.kind)).toEqual([
        "pdf_page_1",
        "pdf_page_2",
      ]);

      expect(sdk.running).toBe(0);
      expect(sdk.created).toHaveLength(2);
      for (const created of sdk.created) {
        expect(created).toMatchObject({
          region: "sin1",
          failoverRegions: [],
          persistent: false,
          ports: [],
          env: {},
          networkPolicy: "deny-all",
          source: { type: "snapshot", snapshotId: "snap_media_sdk" },
        });
        expect(created.timeout as number).toBeLessThan(240_000);
        expect(JSON.stringify(created)).not.toContain("r2-secret-never-passed");
        expect(JSON.stringify(created)).not.toContain("postgres://secret");
      }

      // HTTP 410 snapshot_not_found from @vercel/sandbox becomes retryable + Sentry alert.
      sdk.failNext = "snapshot_not_found";
      const missingErr = await pdf.processPdf({ bytes: essayPdf() }).then(
        () => undefined,
        (reason: unknown) => reason
      );
      expect(missingErr).toBeInstanceOf(Error);
      expect(missingErr).not.toBeInstanceOf(MediaError);
      expect(errors.reported).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
