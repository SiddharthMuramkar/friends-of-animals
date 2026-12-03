import { expect, it, vi } from "vitest";
import { FakeErrorReporter } from "@/test/fakes/errors";

import {
  freshWorkerDb,
  mediaCapabilities,
  mediaProcessorFor,
  privateQueueCallback,
  refreshScanSignatures,
  validateWorkerDatabaseUrl,
} from "./vercel-worker";
import { MediaNotConfiguredError } from "../ports/media";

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
  // out; the first query after a quiet spell must not use them (#324).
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

it("sets up the media consumer's processing only from its own storage key; Scan, images and certificates wait for their runners", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  expect([...mediaCapabilities({ r2, fileProcessing: [] })]).toEqual([
    "storage",
  ]);
  expect([
    ...mediaCapabilities({ r2: undefined, fileProcessing: ["images"] }),
  ]).toEqual([]);
});

it("runs images only once they are switched on, in a thread (#353)", async () => {
  const r2 = {
    accountId: "0".repeat(32),
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const on = mediaCapabilities({ r2, fileProcessing: ["scan", "images"] });
  expect([...on]).toEqual(["storage", "images"]);

  const off = mediaProcessorFor(mediaCapabilities({ r2, fileProcessing: [] }));
  await expect(
    off.processImage({ bytes: new Uint8Array(), kinds: [] })
  ).rejects.toBeInstanceOf(MediaNotConfiguredError);
  const media = mediaProcessorFor(on);
  await expect(
    media.processImage({ bytes: new Uint8Array([1]), kinds: [] })
  ).rejects.toMatchObject({ code: "unsupported_type" });
  await expect(
    media.processVideo({ source: new ReadableStream(), maxDurationMs: 1 })
  ).rejects.toBeInstanceOf(MediaNotConfiguredError);
});

it("can scan only with both its own storage key and a Sandbox region (#354)", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const sandbox = { region: "bom1", clamavName: "foa-clamav" } as const;
  expect([...mediaCapabilities({ r2, sandbox, fileProcessing: [] })]).toEqual([
    "storage",
    "scan",
  ]);
  expect([
    ...mediaCapabilities({ r2: undefined, sandbox, fileProcessing: [] }),
  ]).toEqual([]);
  expect([
    ...mediaCapabilities({ r2, sandbox: undefined, fileProcessing: [] }),
  ]).toEqual(["storage"]);
});

it("renders certificates only with its storage key, a Sandbox region and a built certificate snapshot (#358)", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  const sandbox = {
    region: "bom1",
    clamavName: "foa-clamav",
    certificatePdfName: "foa-certificate-pdf",
  } as const;
  expect([...mediaCapabilities({ r2, sandbox, fileProcessing: [] })]).toEqual([
    "storage",
    "scan",
    "certificates",
  ]);
  expect([
    ...mediaCapabilities({ r2: undefined, sandbox, fileProcessing: [] }),
  ]).toEqual([]);
  expect([
    ...mediaCapabilities({
      r2,
      sandbox: { region: "bom1", clamavName: "foa-clamav" },
      fileProcessing: [],
    }),
  ]).toEqual(["storage", "scan"]);
});

it("refreshes ClamAV signatures nightly only when scanning is set up, and reports a failure without throwing (#354)", async () => {
  const errors = new FakeErrorReporter();
  const refresh = vi.fn(async () => {
    const failure = new Error("ClamAV signatures refresh failed: update");
    failure.name = "RefreshError";
    throw failure;
  });

  await refreshScanSignatures(errors, { sandbox: undefined }, refresh);
  expect(refresh).not.toHaveBeenCalled();

  await refreshScanSignatures(
    errors,
    { sandbox: { region: "sin1", clamavName: "foa-clamav" } },
    refresh
  );
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(errors.reported.map((event) => event.message)).toEqual([
    "ClamAV signatures refresh failed: update",
  ]);
});
