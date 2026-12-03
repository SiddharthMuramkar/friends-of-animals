import { createHmac } from "node:crypto";
import { gunzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { type ArchiveStore, receiveDrain } from "./receiver";

// Every value below is synthetic: a made-up project, tokens, addresses
// (example.test), an unallocated phone number and documentation IPs.
const SECRET = "synthetic-drain-secret-0123456789";
const PROJECT = "prj_synthetic320";
const TOKEN = "c3ludGhldGljLXJlY2VpcHQtdG9rZW4tMzIwLWFiY2RlZg";

const config = {
  secret: SECRET,
  projectId: PROJECT,
  prefix: "vercel/",
  retainClientIp: true,
};

function memoryStore() {
  const objects = new Map<string, Uint8Array>();
  const store: ArchiveStore & { failNext: boolean } = {
    failNext: false,
    async put(key, body) {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("synthetic S3 outage");
      }
      objects.set(key, body);
    },
  };
  const lines = (key: string) =>
    gunzipSync(objects.get(key)!)
      .toString("utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  return { store, objects, lines };
}

const sign = (body: string, secret = SECRET) =>
  createHmac("sha1", secret).update(Buffer.from(body, "utf8")).digest("hex");

function entry(overrides: Record<string, unknown> = {}) {
  return {
    id: "1573817250283254651097202070",
    deploymentId: "dpl_synthetic",
    source: "lambda",
    host: "friends-of-animals.vercel.app",
    timestamp: Date.UTC(2027, 0, 15, 4, 30),
    projectId: PROJECT,
    level: "info",
    message: "Rendered the page",
    requestId: "643af4e3-975a-4cc7-9e7a-1eda11539d90",
    statusCode: 200,
    path: "/receipts/[token]",
    environment: "production",
    executionRegion: "sin1",
    proxy: {
      timestamp: Date.UTC(2027, 0, 15, 4, 30),
      method: "GET",
      host: "friendsofanimals.dev",
      path: `/receipts/${TOKEN}?download=1`,
      userAgent: ["Mozilla/5.0 (synthetic)"],
      referer: `https://friendsofanimals.example/consent/${TOKEN}`,
      statusCode: 200,
      clientIp: "203.0.113.10",
      region: "sin1",
      scheme: "https",
    },
    ...overrides,
  };
}

async function deliver(
  body: string,
  {
    signature = sign(body),
    method = "POST",
    store = memoryStore().store,
  }: {
    signature?: string | null;
    method?: string;
    store?: ArchiveStore;
  } = {}
) {
  return receiveDrain(
    {
      method,
      headers: signature === null ? {} : { "x-vercel-signature": signature },
      body: Buffer.from(body, "utf8"),
    },
    config,
    {
      store,
      now: () => new Date(Date.UTC(2027, 0, 15, 4, 31, 5)),
      id: () => "0195f1d2-synthetic",
    }
  );
}

describe("receiveDrain", () => {
  it("stores a signed batch, then answers 200", async () => {
    const archive = memoryStore();
    const body = JSON.stringify([entry(), entry({ id: "2" })]);

    const response = await deliver(body, { store: archive.store });

    expect(response.status).toBe(200);
    expect([...archive.objects.keys()]).toEqual([
      "vercel/2027/01/15/20270115T043105Z-0195f1d2-synthetic.ndjson.gz",
    ]);
    const [stored] = archive.objects.keys();
    expect(archive.lines(stored!).map((line) => line.id)).toEqual([
      "1573817250283254651097202070",
      "2",
    ]);
  });

  it("accepts NDJSON as well as a JSON array", async () => {
    const archive = memoryStore();
    const body = [entry(), entry({ id: "2" })]
      .map((e) => JSON.stringify(e))
      .join("\n");

    const response = await deliver(body, { store: archive.store });

    expect(response.status).toBe(200);
    const [stored] = archive.objects.keys();
    expect(archive.lines(stored!)).toHaveLength(2);
  });

  it("refuses a batch with a wrong or missing signature, storing nothing", async () => {
    const archive = memoryStore();
    const body = JSON.stringify([entry()]);

    const forged = await deliver(body, {
      signature: sign(body, "not-the-secret"),
      store: archive.store,
    });
    const missing = await deliver(body, {
      signature: null,
      store: archive.store,
    });
    const truncated = await deliver(body, {
      signature: sign(body).slice(0, 20),
      store: archive.store,
    });
    const otherBody = await deliver(body, {
      signature: sign(`${body} `),
      store: archive.store,
    });

    for (const response of [forged, missing, truncated, otherBody]) {
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body)).toEqual({ code: "invalid_signature" });
    }
    expect(archive.objects.size).toBe(0);
  });

  it("checks the signature over the raw bytes, not re-encoded JSON", async () => {
    const archive = memoryStore();
    // Spacing and key order that JSON.stringify would not reproduce.
    const body = `[ {"projectId":"${PROJECT}",  "id":"raw", "timestamp": 1, "level":"info", "source":"lambda"} ]`;

    const response = await deliver(body, { store: archive.store });

    expect(response.status).toBe(200);
  });

  it("refuses a correctly signed batch from another project, storing nothing", async () => {
    const archive = memoryStore();
    const body = JSON.stringify([
      entry(),
      entry({ projectId: "prj_someone_else" }),
    ]);

    const response = await deliver(body, { store: archive.store });

    expect(response.status).toBe(403);
    expect(JSON.parse(response.body)).toEqual({ code: "wrong_project" });
    expect(archive.objects.size).toBe(0);
  });

  it("refuses explicit non-production entries in a signed production batch", async () => {
    const archive = memoryStore();
    const response = await deliver(
      JSON.stringify([entry(), entry({ environment: "preview" })]),
      { store: archive.store }
    );
    expect(response.status).toBe(403);
    expect(JSON.parse(response.body)).toEqual({ code: "wrong_environment" });
    expect(archive.objects.size).toBe(0);
  });

  it("answers 500 rather than acknowledging a failed write; a repeated delivery succeeds", async () => {
    const archive = memoryStore();
    archive.store.failNext = true;
    const body = JSON.stringify([entry()]);

    const failed = await deliver(body, { store: archive.store });
    const retried = await deliver(body, { store: archive.store });

    expect(failed.status).toBe(500);
    expect(failed.body).not.toContain("synthetic S3 outage");
    expect(retried.status).toBe(200);
    expect(archive.objects.size).toBe(1);
  });

  it("refuses other methods, oversized bodies and unreadable batches", async () => {
    const archive = memoryStore();
    const body = JSON.stringify([entry()]);
    const huge = JSON.stringify([
      entry({ message: "x".repeat(2 * 1024 * 1024) }),
    ]);

    expect((await deliver(body, { method: "GET" })).status).toBe(405);
    expect((await deliver(huge, { store: archive.store })).status).toBe(413);
    expect((await deliver("{not json", { store: archive.store })).status).toBe(
      400
    );
    expect((await deliver("[1, 2]", { store: archive.store })).status).toBe(
      400
    );
    expect(archive.objects.size).toBe(0);
  });

  it("answers 200 to an empty batch without writing anything", async () => {
    const archive = memoryStore();

    const response = await deliver("[]", { store: archive.store });

    expect(response.status).toBe(200);
    expect(archive.objects.size).toBe(0);
  });

  it("stores only known route templates and safe operational message summaries", async () => {
    const archive = memoryStore();
    const body = JSON.stringify([
      entry({
        message: JSON.stringify({
          name: "Synthetic Person",
          body: { notes: "private notes" },
        }),
        entrypoint: "/consent/short-secret",
        host: "synthetic-person.example",
        path: "/donate/checkout/0195f1d2-1234-7123-8123-123456789abc?t=short-secret",
        destination: "https://user:pass@example.test/consent/short-secret",
        proxy: {
          path: "/%63onsent/short-secret?token=short-secret",
          method: "GET private notes",
          clientIp: "not an IP",
          host: "synthetic-person.example",
        },
      }),
      entry({
        path: "/unknown/private-notes",
        message: "OTP 123456 and Synthetic Person",
      }),
      entry({
        path: "/receipts/request",
        message: "Contact form failed: DrizzleQueryError (Postgres 23505)",
      }),
    ]);
    await deliver(body, { store: archive.store });
    const [stored] = archive.objects.keys();
    const raw = gunzipSync(archive.objects.get(stored!)!).toString("utf8");
    for (const privateValue of [
      "Synthetic Person",
      "private notes",
      "private-notes",
      "short-secret",
      "synthetic-person.example",
      "123456789abc",
      "OTP 123456",
      "example.test",
      "not an IP",
    ]) {
      expect(raw).not.toContain(privateValue);
    }
    const [first, second, third] = archive.lines(stored!);
    expect(first.path).toBe("/donate/checkout/[donationId]");
    expect(first.proxy.path).toBe("/consent/[token]");
    expect(second.path).toBe("[unknown route]");
    expect(third.path).toBe("/receipts/request");
    expect(third.message).toBe("DrizzleQueryError (Postgres 23505)");
  });

  it("keeps only the operational label for a Worker callback", async () => {
    const archive = memoryStore();
    await deliver(
      JSON.stringify([
        entry({
          path: "/api/queues/outbox",
          message: JSON.stringify({
            event: "worker.outbox_failed",
            error: "sensitive provider text",
          }),
        }),
      ]),
      { store: archive.store }
    );
    const [stored] = archive.objects.keys();
    const [line] = archive.lines(stored!);
    expect(line.message).toBe("worker.outbox_failed");
    expect(line.path).toBe("/api/queues/outbox");
    expect(JSON.stringify(line)).not.toContain("sensitive provider text");
  });

  it("keeps only the operational label for a media consumer callback (#349)", async () => {
    const archive = memoryStore();
    await deliver(
      JSON.stringify([
        entry({
          path: "/api/queues/media",
          message: JSON.stringify({
            event: "worker.media_failed",
            error: "https://bucket.example/signed?X-Amz-Signature=abc",
          }),
        }),
      ]),
      { store: archive.store }
    );
    const [stored] = archive.objects.keys();
    const [line] = archive.lines(stored!);
    expect(line.message).toBe("worker.media_failed");
    expect(line.path).toBe("/api/queues/media");
    expect(JSON.stringify(line)).not.toContain("X-Amz-Signature");
  });

  it("stores the sanitized entry, never tokens, queries, referrers or personal data", async () => {
    const archive = memoryStore();
    const body = JSON.stringify([
      entry({
        message: `GET /consent/${TOKEN}?email=asha@example.test failed for asha@example.test, phone +91 98765 43210, Authorization: Bearer ${TOKEN}`,
        ja4Digest: "t13d1516h2_synthetic",
        branch: "main",
      }),
    ]);

    await deliver(body, { store: archive.store });

    const [stored] = archive.objects.keys();
    const [line] = archive.lines(stored!);
    expect(line).toEqual({
      id: "1573817250283254651097202070",
      deploymentId: "dpl_synthetic",
      source: "lambda",
      host: "friends-of-animals.vercel.app",
      timestamp: Date.UTC(2027, 0, 15, 4, 30),
      projectId: PROJECT,
      level: "info",
      message: "[redacted]",
      requestId: "643af4e3-975a-4cc7-9e7a-1eda11539d90",
      statusCode: 200,
      path: "/receipts/[token]",
      environment: "production",
      executionRegion: "sin1",
      proxy: {
        timestamp: Date.UTC(2027, 0, 15, 4, 30),
        method: "GET",
        host: "friendsofanimals.dev",
        path: "/receipts/[token]",
        statusCode: 200,
        clientIp: "203.0.113.10",
        region: "sin1",
        scheme: "https",
      },
    });
    const raw = gunzipSync(archive.objects.get(stored!)!).toString("utf8");
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain("example.test");
    expect(raw).not.toContain("Mozilla");
  });
});
