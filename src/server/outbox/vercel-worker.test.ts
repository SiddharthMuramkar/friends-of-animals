import { expect, it, vi } from "vitest";

import {
  freshWorkerDb,
  mediaCapabilities,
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

it("requires media storage and a bundled image processor before accepting image work", () => {
  const r2 = {
    accountId: "0123456789abcdef0123456789abcdef",
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
    bucket: "foa-files",
  };
  expect([...mediaCapabilities({ r2 })]).toEqual(["storage"]);
  const images = { processImage: vi.fn() };
  expect([...mediaCapabilities({ r2 }, images)]).toEqual(["storage", "images"]);
  expect([...mediaCapabilities({ r2: undefined }, images)]).toEqual([]);
  const sandboxScan = { region: "sin1", snapshotId: "snap_verified" } as const;
  expect([...mediaCapabilities({ r2, sandboxScan }, images)]).toEqual([
    "storage",
    "images",
    "scan",
  ]);
  expect([...mediaCapabilities({ r2: undefined, sandboxScan })]).toEqual([]);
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
