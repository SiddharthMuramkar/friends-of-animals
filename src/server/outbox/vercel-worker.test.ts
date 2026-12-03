import { expect, it, vi } from "vitest";

import {
  freshWorkerDb,
  privateQueueCallback,
  validateWorkerDatabaseUrl,
} from "./vercel-worker";

it.each(["outbox", "nightly", "scan", "media"] as const)(
  "does not run %s jobs over ordinary local or CI HTTP",
  async (kind) => {
    const run = vi.fn(async () => {});
    const route = privateQueueCallback(kind, run);
    vi.stubEnv("VERCEL", undefined);
    try {
      const response = await route(
        new Request(`http://localhost/api/queues/${kind}`, { method: "POST" })
      );
      expect(response.status).toBe(404);
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  }
);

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

it.each(["scan", "media"] as const)(
  "rejects a non-queue HTTP request before %s runs",
  async (kind) => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("APP_URL", "https://example.test");
    const run = vi.fn(async () => {});
    const route = privateQueueCallback(kind, run);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await route(
        new Request(`https://example.test/api/queues/${kind}`, {
          method: "POST",
          body: JSON.stringify({ kind: "wake", dueAt: "2027-01-02T00:00:00Z" }),
          headers: { "Content-Type": "application/json" },
        })
      );
      expect(response.status).toBe(400);
      expect(run).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      vi.unstubAllEnvs();
    }
  }
);
