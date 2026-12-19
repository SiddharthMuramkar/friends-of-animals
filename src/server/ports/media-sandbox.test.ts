import { describe, expect, it } from "vitest";

import { FakeErrorReporter } from "@/test/fakes/errors";
import { bareJpeg } from "@/test/fakes/media";
import { fakeSandboxProvider, type FakeCommand } from "@/test/fakes/sandbox";
import { readMediaFixture } from "@/test/media-fixtures";
import { essayPdf, fakeRasterPdf } from "@/test/pdf-fixtures";

import { MediaError } from "./media";
import { expectMediaError, streamOf } from "./media.contract";
import {
  PDF_SANDBOX_TIMEOUT_MS,
  sandboxPdfProcessor,
  sandboxVideoProcessor,
  VIDEO_SANDBOX_TIMEOUT_MS,
} from "./media-sandbox";
import { boundedSandboxRunner, PROVIDER_BACKSTOP_MS } from "./sandbox-runner";

const MP4_BYTES = Uint8Array.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);
const JPEG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff,
  0xd9,
]);

function probeJson({
  duration = "40.000000",
  video = true,
}: { duration?: string; video?: boolean } = {}) {
  return JSON.stringify({
    streams: [
      ...(video
        ? [
            {
              codec_type: "video",
              codec_name: "hevc",
              width: 3840,
              height: 2160,
              side_data_list: [
                { side_data_type: "Display Matrix", rotation: -90 },
              ],
              tags: { creation_time: "2026-11-01T10:00:00Z" },
            },
          ]
        : []),
      { codec_type: "audio", codec_name: "aac" },
    ],
    format: {
      format_name: "mov,mp4,m4a,3gp,3g2,mj2",
      duration,
      tags: { "com.apple.quicktime.location.ISO6709": "+18.9220+072.8347/" },
    },
  });
}

function videoSetup(
  options: {
    ffprobe?: FakeCommand;
    ffmpeg?: FakeCommand;
    stat?: FakeCommand;
    landIn?: string;
    timeoutMs?: number;
    maxInputBytes?: number;
    maxCopyBytes?: number;
    maxPosterBytes?: number;
  } = {}
) {
  const calls: Array<{ command: string; args: string[] }> = [];
  const provider = fakeSandboxProvider({
    ...(options.landIn ? { landIn: options.landIn } : {}),
    commands: {
      ffprobe: (args, files) => {
        calls.push({ command: "ffprobe", args });
        if (options.ffprobe) return options.ffprobe(args, files);
        return { exitCode: 0, stdout: probeJson(), stderr: "" };
      },
      ffmpeg: (args, files) => {
        calls.push({ command: "ffmpeg", args });
        if (options.ffmpeg) return options.ffmpeg(args, files);
        const output = args.at(-1) ?? "";
        if (output.endsWith("copy.mp4")) files.set(output, MP4_BYTES);
        if (output.endsWith("poster.jpg")) files.set(output, JPEG_BYTES);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      stat: (args, files) => {
        calls.push({ command: "stat", args });
        if (options.stat) return options.stat(args, files);
        const target = args.at(-1) ?? "";
        const data = files.get(target);
        if (!data) return { exitCode: 1, stdout: "", stderr: "missing" };
        return { exitCode: 0, stdout: `${data.byteLength}\n`, stderr: "" };
      },
    },
  });
  const errors = new FakeErrorReporter();
  const processor = sandboxVideoProcessor({
    runner: boundedSandboxRunner(provider),
    region: "sin1",
    snapshotId: "snap_media_fixture",
    errors,
    ...(options.timeoutMs !== undefined
      ? { timeoutMs: options.timeoutMs }
      : {}),
    ...(options.maxInputBytes !== undefined
      ? { maxInputBytes: options.maxInputBytes }
      : {}),
    ...(options.maxCopyBytes !== undefined
      ? { maxCopyBytes: options.maxCopyBytes }
      : {}),
    ...(options.maxPosterBytes !== undefined
      ? { maxPosterBytes: options.maxPosterBytes }
      : {}),
  });
  return { provider, errors, calls, processor };
}

describe("sandboxVideoProcessor", () => {
  it("probes, transcodes, and extracts a poster in a network-denied Sandbox and stops it", async () => {
    const { provider, calls, processor } = videoSetup();

    const result = await processor.processVideo({
      source: streamOf(readMediaFixture("gpsMov")),
      maxDurationMs: 180_000,
    });

    expect(provider.started).toEqual([
      expect.objectContaining({
        source: { snapshotId: "snap_media_fixture" },
        region: "sin1",
        network: "deny-all",
        timeoutMs: VIDEO_SANDBOX_TIMEOUT_MS + PROVIDER_BACKSTOP_MS,
      }),
    ]);
    expect(VIDEO_SANDBOX_TIMEOUT_MS + PROVIDER_BACKSTOP_MS).toBeLessThan(
      240_000
    );
    expect(provider.running).toBe(0);

    expect(calls.map((c) => c.command)).toEqual([
      "ffprobe",
      "ffmpeg",
      "ffmpeg",
      "stat",
      "stat",
    ]);
    // Every ffmpeg/ffprobe invocation pins the sniffed demuxer (mov).
    for (const call of calls.slice(0, 3)) {
      expect(call.args[call.args.indexOf("-f") + 1]).toBe("mov");
    }
    expect(calls[1]!.args).toEqual(
      expect.arrayContaining([
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-sn",
        "-dn",
        "-fflags",
        "+bitexact",
        "/vercel/sandbox/copy.mp4",
      ])
    );
    expect(calls[2]!.args.at(-1)).toBe("/vercel/sandbox/poster.jpg");
    expect(result.sniffedType).toBe("video/quicktime");
    expect(result.probe).toMatchObject({
      durationMs: 40_000,
      width: 2160,
      height: 3840,
    });
    expect(result.derivatives).toEqual([
      {
        kind: "video_mp4",
        contentType: "video/mp4",
        width: 1080,
        height: 1920,
        durationMs: 40_000,
        bytes: MP4_BYTES,
      },
      {
        kind: "video_poster",
        contentType: "image/jpeg",
        width: 720,
        height: 1280,
        durationMs: null,
        bytes: JPEG_BYTES,
      },
    ]);
  });

  it("opens WebM clips with the matroska demuxer only", async () => {
    const { calls, processor } = videoSetup();
    const result = await processor.processVideo({
      source: streamOf(readMediaFixture("clipWebm")),
      maxDurationMs: 180_000,
    });
    expect(result.sniffedType).toBe("video/webm");
    for (const call of calls.slice(0, 3)) {
      expect(call.args[call.args.indexOf("-f") + 1]).toBe("matroska");
    }
  });

  it("refuses non-video or oversized input before starting any Sandbox", async () => {
    const { provider, processor } = videoSetup({ maxInputBytes: 64 });

    for (const bad of [
      readMediaFixture("gpsJpeg"),
      readMediaFixture("iphoneHeic"),
      new TextEncoder().encode("%PDF-1.7\n"),
      new Uint8Array(),
    ]) {
      await expectMediaError(
        processor.processVideo({
          source: streamOf(bad),
          maxDurationMs: 180_000,
        }),
        "unsupported_type"
      );
    }

    await expectMediaError(
      processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "media_decode_failed"
    );
    expect(provider.started).toHaveLength(0);
  });

  it("maps probe and transcode failures to non-retryable MediaErrors without leaking stderr", async () => {
    const tooLong = videoSetup({
      ffprobe: () => ({
        exitCode: 0,
        stdout: probeJson({ duration: "181.5" }),
        stderr: "private-clip-name.mov",
      }),
    });
    await expectMediaError(
      tooLong.processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "video_too_long"
    );
    expect(tooLong.calls.map((c) => c.command)).toEqual(["ffprobe"]);
    expect(tooLong.provider.running).toBe(0);

    const noVideo = videoSetup({
      ffprobe: () => ({
        exitCode: 0,
        stdout: probeJson({ video: false }),
        stderr: "",
      }),
    });
    await expectMediaError(
      noVideo.processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "no_video_stream"
    );

    const badJson = videoSetup({
      ffprobe: () => ({
        exitCode: 0,
        stdout: "not-json",
        stderr: "SECRET_DIAGNOSTIC_TOKEN",
      }),
    });
    const badJsonErr = await badJson.processor
      .processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(badJsonErr).toBeInstanceOf(MediaError);
    expect(badJsonErr).toMatchObject({ code: "media_decode_failed" });
    expect(String(badJsonErr)).not.toContain("SECRET_DIAGNOSTIC_TOKEN");

    const badFfmpeg = videoSetup({
      ffmpeg: () => ({
        exitCode: 1,
        stdout: "",
        stderr: "SECRET_FFMPEG_STDERR",
      }),
    });
    const ffmpegErr = await badFfmpeg.processor
      .processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(ffmpegErr).toBeInstanceOf(MediaError);
    expect(ffmpegErr).toMatchObject({ code: "media_decode_failed" });
    expect(String(ffmpegErr)).not.toContain("SECRET_FFMPEG_STDERR");
    expect(badFfmpeg.provider.running).toBe(0);
  });

  it("refuses oversized, empty, or invalid-magic outputs as media_decode_failed", async () => {
    const oversizedCopy = videoSetup({
      maxCopyBytes: 10,
    });
    await expectMediaError(
      oversizedCopy.processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "media_decode_failed"
    );

    const oversizedPoster = videoSetup({
      maxPosterBytes: 5,
    });
    await expectMediaError(
      oversizedPoster.processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "media_decode_failed"
    );

    const badMagic = videoSetup({
      ffmpeg: (args, files) => {
        const output = args.at(-1) ?? "";
        files.set(output, new TextEncoder().encode("<html>not mp4</html>"));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    await expectMediaError(
      badMagic.processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "media_decode_failed"
    );
  });

  it("clamps timeout below 240s and maps Sandbox timeouts to MediaError(media_timeout)", async () => {
    const clamped = videoSetup({ timeoutMs: 999_000 });
    await clamped.processor.processVideo({
      source: streamOf(readMediaFixture("gpsMov")),
      maxDurationMs: 180_000,
    });
    expect(clamped.provider.started[0]!.timeoutMs).toBe(
      VIDEO_SANDBOX_TIMEOUT_MS + PROVIDER_BACKSTOP_MS
    );

    const slow = videoSetup({
      timeoutMs: 25,
      ffmpeg: () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve({ exitCode: 0, stdout: "", stderr: "" }),
            200
          )
        ),
    });
    await expectMediaError(
      slow.processor.processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      }),
      "media_timeout"
    );
    expect(slow.provider.running).toBe(0);
  });

  it("reports missing snapshots to Sentry and throws retryable errors on Sandbox outages", async () => {
    const { provider, errors, processor } = videoSetup();
    provider.failNextStart(1, "snapshot_missing");
    const missingErr = await processor
      .processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(missingErr).toBeInstanceOf(Error);
    expect(missingErr).not.toBeInstanceOf(MediaError);
    expect(errors.reported).toEqual([
      expect.objectContaining({
        message: "Media Sandbox snapshot is missing or expired",
        tags: expect.objectContaining({ where: "media.snapshot" }),
      }),
    ]);

    provider.failNextStart(1, "start");
    const startErr = await processor
      .processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(startErr).toBeInstanceOf(Error);
    expect(startErr).not.toBeInstanceOf(MediaError);
    expect(provider.running).toBe(0);

    const wrongRegion = videoSetup({ landIn: "iad1" });
    const regionErr = await wrongRegion.processor
      .processVideo({
        source: streamOf(readMediaFixture("gpsMov")),
        maxDurationMs: 180_000,
      })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(regionErr).toBeInstanceOf(Error);
    expect(regionErr).not.toBeInstanceOf(MediaError);
    expect(wrongRegion.provider.running).toBe(0);
  });
});

function pdfSetup(
  options: {
    render?: FakeCommand;
    stat?: FakeCommand;
    landIn?: string;
    timeoutMs?: number;
    maxInputBytes?: number;
    maxOutputBytes?: number;
    maxPagePreviewBytes?: number;
  } = {}
) {
  const cleanPdf = fakeRasterPdf();
  const page1 = bareJpeg(900, 1200);
  const page2 = bareJpeg(900, 1200);
  const pagesManifest = new TextEncoder().encode(JSON.stringify({ count: 2 }));
  const calls: Array<{ command: string; args: string[] }> = [];
  const provider = fakeSandboxProvider({
    ...(options.landIn ? { landIn: options.landIn } : {}),
    commands: {
      "/usr/local/bin/foa-render-essay-pdf": (args, files) => {
        calls.push({ command: "/usr/local/bin/foa-render-essay-pdf", args });
        if (options.render) return options.render(args, files);
        files.set("/vercel/sandbox/clean.pdf", cleanPdf);
        files.set("/vercel/sandbox/pages.json", pagesManifest);
        files.set("/vercel/sandbox/page-1.jpg", page1);
        files.set("/vercel/sandbox/page-2.jpg", page2);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      stat: (args, files) => {
        calls.push({ command: "stat", args });
        if (options.stat) return options.stat(args, files);
        const target = args.at(-1) ?? "";
        const data = files.get(target);
        if (!data) return { exitCode: 1, stdout: "", stderr: "missing" };
        return { exitCode: 0, stdout: `${data.byteLength}\n`, stderr: "" };
      },
    },
  });
  const errors = new FakeErrorReporter();
  const processor = sandboxPdfProcessor({
    runner: boundedSandboxRunner(provider),
    region: "bom1",
    snapshotId: "snap_media_fixture",
    errors,
    ...(options.timeoutMs !== undefined
      ? { timeoutMs: options.timeoutMs }
      : {}),
    ...(options.maxInputBytes !== undefined
      ? { maxInputBytes: options.maxInputBytes }
      : {}),
    ...(options.maxOutputBytes !== undefined
      ? { maxOutputBytes: options.maxOutputBytes }
      : {}),
    ...(options.maxPagePreviewBytes !== undefined
      ? { maxPagePreviewBytes: options.maxPagePreviewBytes }
      : {}),
  });
  return { provider, errors, calls, processor, cleanPdf, page1, page2 };
}

describe("sandboxPdfProcessor", () => {
  it("renders a raster-only essay PDF and per-page JPEG previews inside a network-denied Sandbox and validates output bounds", async () => {
    const { provider, calls, processor, cleanPdf, page1, page2 } = pdfSetup();

    const copy = await processor.processPdf({ bytes: essayPdf() });

    expect(copy).toEqual({
      kind: "pdf_clean",
      contentType: "application/pdf",
      width: null,
      height: null,
      durationMs: null,
      bytes: cleanPdf,
      pages: [
        {
          kind: "pdf_page_1",
          contentType: "image/jpeg",
          width: 900,
          height: 1200,
          durationMs: null,
          bytes: page1,
        },
        {
          kind: "pdf_page_2",
          contentType: "image/jpeg",
          width: 900,
          height: 1200,
          durationMs: null,
          bytes: page2,
        },
      ],
    });
    expect(provider.started).toEqual([
      expect.objectContaining({
        source: { snapshotId: "snap_media_fixture" },
        region: "bom1",
        network: "deny-all",
        timeoutMs: PDF_SANDBOX_TIMEOUT_MS + PROVIDER_BACKSTOP_MS,
      }),
    ]);
    expect(PDF_SANDBOX_TIMEOUT_MS + PROVIDER_BACKSTOP_MS).toBeLessThan(240_000);
    expect(calls.map((c) => c.command)).toEqual([
      "/usr/local/bin/foa-render-essay-pdf",
      "stat",
      "stat",
      "stat",
      "stat",
    ]);
    expect(provider.running).toBe(0);
  });

  it("refuses missing, oversized, or non-JPEG preview pages cleanly", async () => {
    const missingManifest = pdfSetup({
      render: (_, files) => {
        files.set("/vercel/sandbox/clean.pdf", fakeRasterPdf());
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    await expectMediaError(
      missingManifest.processor.processPdf({ bytes: essayPdf() }),
      "media_decode_failed"
    );

    const badPreviewMagic = pdfSetup({
      render: (_, files) => {
        files.set("/vercel/sandbox/clean.pdf", fakeRasterPdf());
        files.set(
          "/vercel/sandbox/pages.json",
          new TextEncoder().encode(JSON.stringify({ count: 1 }))
        );
        files.set(
          "/vercel/sandbox/page-1.jpg",
          new TextEncoder().encode("not a jpeg image")
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    await expectMediaError(
      badPreviewMagic.processor.processPdf({ bytes: essayPdf() }),
      "media_decode_failed"
    );

    const oversizedPreview = pdfSetup({ maxPagePreviewBytes: 8 });
    await expectMediaError(
      oversizedPreview.processor.processPdf({ bytes: essayPdf() }),
      "pdf_too_large"
    );
  });

  it("refuses non-PDF and oversized PDFs before starting a Sandbox", async () => {
    const { provider, processor } = pdfSetup({ maxInputBytes: 32 });
    await expectMediaError(
      processor.processPdf({ bytes: readMediaFixture("gpsJpeg") }),
      "unsupported_type"
    );
    await expectMediaError(
      processor.processPdf({ bytes: essayPdf() }),
      "pdf_too_large"
    );
    expect(provider.started).toHaveLength(0);
  });

  it("maps helper exit codes and output checks cleanly without leaking diagnostics", async () => {
    const tooManyPages = pdfSetup({
      render: () => ({
        exitCode: 10,
        stdout: "",
        stderr: "PRIVATE_ESSAY_TEXT",
      }),
    });
    await expectMediaError(
      tooManyPages.processor.processPdf({ bytes: essayPdf() }),
      "pdf_too_large"
    );

    const corrupt = pdfSetup({
      render: () => ({
        exitCode: 11,
        stdout: "PRIVATE_ESSAY_STDOUT",
        stderr: "PRIVATE_ESSAY_STDERR",
      }),
    });
    const corruptErr = await corrupt.processor
      .processPdf({ bytes: essayPdf() })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(corruptErr).toBeInstanceOf(MediaError);
    expect(corruptErr).toMatchObject({ code: "media_decode_failed" });
    expect(String(corruptErr)).not.toContain("PRIVATE_ESSAY");

    const rendererDown = pdfSetup({
      render: () => ({ exitCode: 12, stdout: "", stderr: "" }),
    });
    const downErr = await rendererDown.processor
      .processPdf({ bytes: essayPdf() })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );
    expect(downErr).toBeInstanceOf(Error);
    expect(downErr).not.toBeInstanceOf(MediaError);

    const oversizedOut = pdfSetup({ maxOutputBytes: 10 });
    await expectMediaError(
      oversizedOut.processor.processPdf({ bytes: essayPdf() }),
      "pdf_too_large"
    );

    const badOutput = pdfSetup({
      render: (_, files) => {
        files.set(
          "/vercel/sandbox/clean.pdf",
          new TextEncoder().encode("%PDF-1.4\ntruncated")
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    await expectMediaError(
      badOutput.processor.processPdf({ bytes: essayPdf() }),
      "media_decode_failed"
    );
  });

  it("maps timeouts to media_timeout and missing snapshots to Sentry + retryable error", async () => {
    const slow = pdfSetup({
      timeoutMs: 25,
      render: () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve({ exitCode: 0, stdout: "", stderr: "" }),
            200
          )
        ),
    });
    await expectMediaError(
      slow.processor.processPdf({ bytes: essayPdf() }),
      "media_timeout"
    );
    expect(slow.provider.running).toBe(0);

    const { provider, errors, processor } = pdfSetup();
    provider.failNextStart(1, "snapshot_missing");
    const err = await processor.processPdf({ bytes: essayPdf() }).then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(MediaError);
    expect(errors.reported).toEqual([
      expect.objectContaining({
        message: "Media Sandbox snapshot is missing or expired",
        tags: expect.objectContaining({ where: "media.snapshot" }),
      }),
    ]);
    expect(provider.running).toBe(0);
  });
});
