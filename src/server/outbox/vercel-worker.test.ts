import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { createApp } from "@/server/app";
import { outbox } from "@/server/db/schema";
import type { StampProcessor } from "@/server/ports/media";
import { SEED_ACCOUNTS } from "@/server/seed/accounts";
import { seedCertificates } from "@/server/seed/certificates";
import { createHarness } from "@/test/harness";
import { seedAuctionResults } from "@/test/seed-auction-results";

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
  expect([...mediaCapabilities({ r2, sandboxScan }, images)]).toEqual([
    "storage",
  ]);
  expect([...mediaCapabilities({ r2, fileProcessing }, images)]).toEqual([
    "storage",
  ]);
  expect([
    ...mediaCapabilities(
      { r2, sandboxScan, fileProcessing: ["images"] },
      images
    ),
  ]).toEqual(["storage"]);
  expect([
    ...mediaCapabilities({ r2, sandboxScan, fileProcessing: ["scan"] }, images),
  ]).toEqual(["storage", "scan"]);
  expect([...mediaCapabilities({ r2, sandboxScan, fileProcessing })]).toEqual([
    "storage",
    "scan",
  ]);
  expect([
    ...mediaCapabilities({ r2, sandboxScan, fileProcessing }, images),
  ]).toEqual(["storage", "scan", "images"]);
  expect([
    ...mediaCapabilities(
      { r2: undefined, sandboxScan, fileProcessing },
      images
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
      images,
      stamping
    );
    expect(caps.has("stamping")).toBe(false);
    expect(runnableHandlers("media", caps)).not.toContain("stamping.render");
  }

  // With scan, images and stamping enabled in production, both R2 and a StampProcessor are required.
  const fullSteps = ["scan", "images", "stamping"] as const;
  expect([
    ...mediaCapabilities({ r2, fileProcessing: fullSteps }, images),
  ]).not.toContain("stamping");
  expect([
    ...mediaCapabilities(
      { r2: undefined, fileProcessing: fullSteps },
      images,
      stamping
    ),
  ]).toEqual([]);

  const prodEnabled = mediaCapabilities(
    { r2, fileProcessing: fullSteps },
    images,
    stamping
  );
  expect(prodEnabled.has("stamping")).toBe(true);
  expect(runnableHandlers("media", prodEnabled)).toContain("stamping.render");

  const localEnabled = mediaCapabilities(
    { appEnv: "local", r2, fileProcessing: [] },
    images,
    stamping
  );
  expect(localEnabled.has("stamping")).toBe(true);
  expect(runnableHandlers("media", localEnabled)).toContain("stamping.render");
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
    undefined,
    stamping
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
    undefined,
    stamping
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
