import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { createApp } from "@/server/app";
import { fileDerivative, outbox } from "@/server/db/schema";
import {
  CLIP,
  confirmedAdult,
  ESSAY_PDF_UPLOAD,
  PDF,
  submittedImage,
  VIDEO_UPLOAD,
} from "@/server/modules/entries/testing";
import {
  MediaNotConfiguredError,
  type PdfProcessor,
  type StampProcessor,
  type VideoProcessor,
} from "@/server/ports/media";
import {
  sandboxPdfProcessor,
  sandboxVideoProcessor,
} from "@/server/ports/media-sandbox";
import { boundedSandboxRunner } from "@/server/ports/sandbox-runner";
import { SEED_ACCOUNTS } from "@/server/seed/accounts";
import { seedCertificates } from "@/server/seed/certificates";
import { FakeErrorReporter } from "@/test/fakes/errors";
import { fakeSandboxProvider } from "@/test/fakes/sandbox";
import { createHarness } from "@/test/harness";
import { fakeRasterPdf } from "@/test/pdf-fixtures";
import { seedAuctionResults } from "@/test/seed-auction-results";

import { drainUntilIdle } from "./relay";
import { runnableHandlers } from "./queues";
import { consumeOutboxWake } from "./relay";
import type { WakeQueue } from "./wake";
import {
  freshWorkerDb,
  mediaCapabilities,
  mediaProcessorFor,
  privateQueueCallback,
  validateWorkerDatabaseUrl,
} from "./vercel-worker";

it("does not run jobs over ordinary local or CI HTTP", async () => {
  const run = vi.fn(async () => {});
  const route = privateQueueCallback("outbox", run);
  vi.stubEnv("VERCEL", undefined);
  try {
    const response = await route(
      new Request("http://localhost/api/queues/outbox", { method: "POST" })
    );
    expect(response.status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("requires the separate worker role, pooled Neon hostname and verified TLS", () => {
  const url =
    "postgres://foa_worker@ep-test-pooler.ap-southeast-1.aws.neon.tech/foa?sslmode=verify-full";
  expect(() => validateWorkerDatabaseUrl(url)).not.toThrow();
  for (const unsafe of [
    url.replace("foa_worker", "foa_app"),
    url.replace("foa_worker", "foa_migrator"),
    url.replace("-pooler", ""),
    url.replace("verify-full", "require"),
    url + "&host=other.example.test",
    url + "&sslmode=disable",
    url.replace(".neon.tech/", ".neon.tech,other.neon.tech/"),
  ]) {
    expect(() => validateWorkerDatabaseUrl(unsafe)).toThrow(
      "WORKER_DATABASE_URL must use the Worker's database login (foa_worker)"
    );
  }
});

it("opens a new pool for the first Queue callback after a quiet spell, like the website", async () => {
  // A frozen Function instance resumes with connections that already timed
  // out; the first query after a quiet spell must not use them.
  let now = 1_000_000;
  const pools: { id: number; ended: boolean }[] = [];
  const db = freshWorkerDb(
    () => {
      const pool = { id: pools.length + 1, ended: false };
      pools.push(pool);
      return {
        poolId: () => pool.id,
        $client: {
          end: async () => {
            pool.ended = true;
          },
        },
      };
    },
    () => now
  );

  expect(db.poolId()).toBe(1);
  now += 19_000;
  expect(db.poolId()).toBe(1);
  now += 5 * 60_000;
  expect(db.poolId()).toBe(2);
  await Promise.resolve();
  expect(pools.map((p) => p.ended)).toEqual([true, false]);
});

it("does not run media work over ordinary HTTP either", async () => {
  const run = vi.fn(async () => {});
  const route = privateQueueCallback("media", run);
  vi.stubEnv("VERCEL", undefined);
  try {
    const response = await route(
      new Request("http://localhost/api/queues/media", { method: "POST" })
    );
    expect(response.status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("requires media keys, the approved Scan snapshot and each processing switch", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const images = { processImage: vi.fn() };
  const sandboxScan = { region: "sin1", snapshotId: "snap_verified" } as const;
  const fileProcessing = ["scan", "images"] as const;
  expect([...mediaCapabilities({ r2, sandboxScan }, { images })]).toEqual([
    "storage",
  ]);
  expect([...mediaCapabilities({ r2, fileProcessing }, { images })]).toEqual([
    "storage",
  ]);
  expect([
    ...mediaCapabilities(
      { r2, sandboxScan, fileProcessing: ["images"] },
      { images }
    ),
  ]).toEqual(["storage"]);
  expect([
    ...mediaCapabilities(
      { r2, sandboxScan, fileProcessing: ["scan"] },
      { images }
    ),
  ]).toEqual(["storage", "scan"]);
  expect([...mediaCapabilities({ r2, sandboxScan, fileProcessing })]).toEqual([
    "storage",
    "scan",
  ]);
  expect([
    ...mediaCapabilities({ r2, sandboxScan, fileProcessing }, { images }),
  ]).toEqual(["storage", "scan", "images"]);
  expect([
    ...mediaCapabilities(
      { r2: undefined, sandboxScan, fileProcessing },
      { images }
    ),
  ]).toEqual([]);
});

it("keeps certificates behind their independent media storage and snapshot gate", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const sandboxCertificates = {
    region: "sin1",
    snapshotId: "snap_certificates",
  } as const;
  expect([...mediaCapabilities({ r2, sandboxCertificates })]).toEqual([
    "storage",
    "certificates",
  ]);
  expect([
    ...mediaCapabilities({ r2: undefined, sandboxCertificates }),
  ]).toEqual([]);
});

it("gates stamping behind media storage, a StampProcessor and FILE_PROCESSING=scan,images,stamping in production", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const images = { processImage: vi.fn() };
  const stamping: StampProcessor = { stampImage: vi.fn() };

  // Production defaults keep stamping off unless scan, images and stamping are all set.
  for (const steps of [
    [],
    ["scan"],
    ["scan", "images"],
    ["stamping"],
    ["scan", "stamping"],
    ["images", "stamping"],
  ] as const) {
    const caps = mediaCapabilities(
      { r2, fileProcessing: steps },
      { images, stamping }
    );
    expect(caps.has("stamping")).toBe(false);
    expect(runnableHandlers("media", caps)).not.toContain("stamping.render");
  }

  // With scan, images and stamping enabled in production, both R2 and a StampProcessor are required.
  const fullSteps = ["scan", "images", "stamping"] as const;
  expect([
    ...mediaCapabilities({ r2, fileProcessing: fullSteps }, { images }),
  ]).not.toContain("stamping");
  expect([
    ...mediaCapabilities(
      { r2: undefined, fileProcessing: fullSteps },
      { images, stamping }
    ),
  ]).toEqual([]);

  const prodEnabled = mediaCapabilities(
    { r2, fileProcessing: fullSteps },
    { images, stamping }
  );
  expect(prodEnabled.has("stamping")).toBe(true);
  expect(runnableHandlers("media", prodEnabled)).toContain("stamping.render");

  const localEnabled = mediaCapabilities(
    { appEnv: "local", r2, fileProcessing: [] },
    { images, stamping }
  );
  expect(localEnabled.has("stamping")).toBe(true);
  expect(runnableHandlers("media", localEnabled)).toContain("stamping.render");
});

it("gates video and essay_pdf behind media storage, scan, sandboxMedia snapshot, processors, and FILE_PROCESSING in production", async () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const sandboxScan = { region: "sin1", snapshotId: "snap_scan" } as const;
  const sandboxMedia = { region: "sin1", snapshotId: "snap_media" } as const;
  const video: VideoProcessor = { processVideo: vi.fn() };
  const pdf: PdfProcessor = { processPdf: vi.fn() };

  // Fail closed whenever snapshot, scan, flags, R2, or processors are missing.
  for (const off of [
    mediaCapabilities(
      { r2, sandboxScan, fileProcessing: ["scan", "video", "essay_pdf"] },
      { video, pdf }
    ),
    mediaCapabilities(
      { r2, sandboxMedia, fileProcessing: ["scan", "video", "essay_pdf"] },
      { video, pdf }
    ),
    mediaCapabilities(
      { r2, sandboxScan, sandboxMedia, fileProcessing: ["scan", "images"] },
      { video, pdf }
    ),
    mediaCapabilities(
      { r2, sandboxScan, sandboxMedia, fileProcessing: ["video", "essay_pdf"] },
      { video, pdf }
    ),
    mediaCapabilities({
      r2,
      sandboxScan,
      sandboxMedia,
      fileProcessing: ["scan", "video", "essay_pdf"],
    }),
    mediaCapabilities(
      {
        r2: undefined,
        sandboxScan,
        sandboxMedia,
        fileProcessing: ["scan", "video", "essay_pdf"],
      },
      { video, pdf }
    ),
  ]) {
    expect(off.has("video")).toBe(false);
    expect(off.has("essay_pdf")).toBe(false);
    expect(runnableHandlers("media", off)).not.toContain("files.process_video");
    expect(runnableHandlers("media", off)).not.toContain("files.process_pdf");
  }

  const videoOnly = mediaCapabilities(
    { r2, sandboxScan, sandboxMedia, fileProcessing: ["scan", "video"] },
    { video, pdf }
  );
  expect(videoOnly.has("video")).toBe(true);
  expect(videoOnly.has("essay_pdf")).toBe(false);
  expect(runnableHandlers("media", videoOnly)).toContain("files.process_video");
  expect(runnableHandlers("media", videoOnly)).not.toContain(
    "files.process_pdf"
  );
  const videoOnlyProc = mediaProcessorFor(videoOnly, { video, pdf });
  await expect(
    videoOnlyProc.processPdf({ bytes: new Uint8Array() })
  ).rejects.toBeInstanceOf(MediaNotConfiguredError);

  const essayOnly = mediaCapabilities(
    { r2, sandboxScan, sandboxMedia, fileProcessing: ["scan", "essay_pdf"] },
    { video, pdf }
  );
  expect(essayOnly.has("video")).toBe(false);
  expect(essayOnly.has("essay_pdf")).toBe(true);
  expect(runnableHandlers("media", essayOnly)).toContain("files.process_pdf");
  expect(runnableHandlers("media", essayOnly)).not.toContain(
    "files.process_video"
  );
  const essayOnlyProc = mediaProcessorFor(essayOnly, { video, pdf });
  await expect(
    essayOnlyProc.processVideo({
      source: new Blob([new Uint8Array()]).stream(),
      maxDurationMs: 1000,
    })
  ).rejects.toBeInstanceOf(MediaNotConfiguredError);
});

it("consumes stamping.render in the media worker when stamping is enabled in production and leaves it unclaimed when off", async () => {
  const h = await createHarness();
  await seedAuctionResults(h.deps);
  await seedCertificates(h.deps);
  await h.drain();
  const adult = await h.signIn(
    await h.seed.member({ email: SEED_ACCOUNTS.members[0]!.email })
  );
  const [mine] = await h.as(adult).listMyCertificates();
  // Isolate the media queue to the stamping.render delivery we are about to queue.
  await h.db.delete(outbox);
  expect(
    await createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images"] },
      },
    })
      .as(adult)
      .requestCertificateShare({ certificateId: mine!.id })
  ).toEqual({ ok: false, error: "not_ready" });
  expect(
    await createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images", "stamping"] },
      },
    })
      .as(adult)
      .requestCertificateShare({ certificateId: mine!.id })
  ).toMatchObject({ ok: true, status: "queued" });

  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const stampImage = vi.fn(async () => ({
    bytes: pngBytes,
    contentType: "image/png" as const,
    width: 1600,
    height: 1200,
  }));
  const stamping: StampProcessor = { stampImage };
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});

  // Production default: stamping is off, so the hosted media consumer claims nothing.
  const offCaps = mediaCapabilities(
    { r2, fileProcessing: ["scan", "images"] },
    { stamping }
  );
  expect(offCaps.has("stamping")).toBe(false);
  await consumeOutboxWake(
    { ...h.deps, media: mediaProcessorFor(offCaps, { stamping }) },
    wake,
    { queue: "media", capabilities: offCaps }
  );
  expect(stampImage).not.toHaveBeenCalled();
  expect(wake).not.toHaveBeenCalled();
  expect(
    await h.db
      .select({ status: outbox.status, attempts: outbox.attempts })
      .from(outbox)
      .where(eq(outbox.handler, "stamping.render"))
  ).toEqual([{ status: "pending", attempts: 0 }]);

  // Production with FILE_PROCESSING=scan,images,stamping and a StampProcessor processes the job.
  const onCaps = mediaCapabilities(
    { r2, fileProcessing: ["scan", "images", "stamping"] },
    { stamping }
  );
  expect(onCaps.has("stamping")).toBe(true);
  await consumeOutboxWake(
    { ...h.deps, media: mediaProcessorFor(onCaps, { stamping }) },
    wake,
    { queue: "media", capabilities: onCaps }
  );
  expect(stampImage).toHaveBeenCalledOnce();
  expect(stampImage).toHaveBeenCalledWith({
    bytes: expect.any(Uint8Array),
    variant: "certificate_share",
  });
  expect(
    await h.db
      .select({ status: outbox.status })
      .from(outbox)
      .where(eq(outbox.handler, "stamping.render"))
  ).toEqual([{ status: "dispatched" }]);
  const share = await h
    .as(adult)
    .getCertificateShareUrl({ certificateId: mine!.id });
  if (!share.ok) throw new Error(share.error);
  expect(await h.storage.get(share.url)).toMatchObject({
    ok: true,
    contentType: "image/png",
  });
});

it("consumes video and essay_pdf jobs through the Sandbox processors only when enabled in production", async () => {
  const h = await createHarness();
  const participant = await confirmedAdult(h, {
    disciplines: ["videography", "essay"],
  });
  await submittedImage(h, participant, VIDEO_UPLOAD);
  const essayParticipant = await confirmedAdult(h, {
    disciplines: ["essay"],
  });
  await submittedImage(h, essayParticipant, ESSAY_PDF_UPLOAD);
  await drainUntilIdle(h.deps, { queue: ["default", "scan"] });

  const mp4 = Uint8Array.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
  ]);
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const cleanPdf = fakeRasterPdf();
  const provider = fakeSandboxProvider({
    commands: {
      ffprobe: () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          streams: [
            {
              codec_type: "video",
              codec_name: "h264",
              width: 1280,
              height: 720,
            },
          ],
          format: { duration: "15.0" },
        }),
        stderr: "",
      }),
      ffmpeg: (args, files) => {
        const out = args.at(-1) ?? "";
        if (out.endsWith("copy.mp4")) files.set(out, mp4);
        if (out.endsWith("poster.jpg")) files.set(out, jpg);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      "/usr/local/bin/foa-render-essay-pdf": (_, files) => {
        files.set("/vercel/sandbox/clean.pdf", cleanPdf);
        files.set(
          "/vercel/sandbox/pages.json",
          new TextEncoder().encode(JSON.stringify({ count: 1 }))
        );
        files.set(
          "/vercel/sandbox/page-1.jpg",
          Uint8Array.from([
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x04, 0xb0, 0x03, 0x84,
            0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
          ])
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      stat: (args, files) => {
        const data = files.get(args.at(-1) ?? "");
        return data
          ? { exitCode: 0, stdout: `${data.byteLength}\n`, stderr: "" }
          : { exitCode: 1, stdout: "", stderr: "missing" };
      },
    },
  });
  const runner = boundedSandboxRunner(provider);
  const errors = new FakeErrorReporter();
  const video = sandboxVideoProcessor({
    runner,
    region: "sin1",
    snapshotId: "snap_media_prod",
    errors,
  });
  const pdf = sandboxPdfProcessor({
    runner,
    region: "sin1",
    snapshotId: "snap_media_prod",
    errors,
  });

  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const sandboxScan = { region: "sin1", snapshotId: "snap_scan" } as const;
  const sandboxMedia = {
    region: "sin1",
    snapshotId: "snap_media_prod",
  } as const;
  const wake = vi.fn(async (_at: Date, _queue?: WakeQueue) => {});

  // Fail-closed when SANDBOX_MEDIA_SNAPSHOT_ID is unset: neither job is claimed.
  const offCaps = mediaCapabilities(
    { r2, sandboxScan, fileProcessing: ["scan", "video", "essay_pdf"] },
    { video, pdf }
  );
  await consumeOutboxWake(
    { ...h.deps, media: mediaProcessorFor(offCaps, { video, pdf }) },
    wake,
    { queue: "media", capabilities: offCaps }
  );
  expect(provider.started).toHaveLength(0);
  expect(
    await h.db
      .select({ handler: outbox.handler, status: outbox.status })
      .from(outbox)
      .where(eq(outbox.status, "pending"))
  ).toEqual(
    expect.arrayContaining([
      { handler: "files.process_video", status: "pending" },
      { handler: "files.process_pdf", status: "pending" },
    ])
  );

  // Enabled with SANDBOX_MEDIA_SNAPSHOT_ID + FILE_PROCESSING=scan,video,essay_pdf.
  const onCaps = mediaCapabilities(
    {
      r2,
      sandboxScan,
      sandboxMedia,
      fileProcessing: ["scan", "video", "essay_pdf"],
    },
    { video, pdf }
  );
  await consumeOutboxWake(
    { ...h.deps, media: mediaProcessorFor(onCaps, { video, pdf }) },
    wake,
    { queue: "media", capabilities: onCaps }
  );
  expect(provider.started).toHaveLength(2);
  expect(provider.running).toBe(0);
  const kinds = (
    await h.db.select({ kind: fileDerivative.kind }).from(fileDerivative)
  )
    .map((r) => r.kind)
    .sort();
  expect(kinds).toEqual([
    "pdf_clean",
    "pdf_page_1",
    "video_mp4",
    "video_poster",
  ]);
  expect(CLIP.length).toBeGreaterThan(0);
  expect(PDF.length).toBeGreaterThan(0);
});
