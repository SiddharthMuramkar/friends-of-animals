import { createHmac } from "node:crypto";
import { createServer, request, type Server } from "node:http";
import { gunzipSync } from "node:zlib";

import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, expect, it } from "vitest";

import { decryptArchiveBatch } from "./encryption";
import { createObjectStore, objectStorageEndpoint } from "./object-store";
import { MAX_BODY_BYTES } from "./receiver";
import { createArchiveServer } from "./server";

const SECRET = "synthetic-drain-secret-0123456789";
const PROJECT = "prj_synthetic453";
const KEY = Buffer.alloc(32, 9);
const TOKEN = "synthetic-opaque-log-token";
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve()))
          )
      )
  );
});

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a loopback server.");
  }
  return new URL(`http://127.0.0.1:${address.port}/`);
}

async function archive({ fail = false } = {}) {
  const puts: {
    path: string;
    method?: string;
    condition?: string;
    body: Buffer;
  }[] = [];
  const endpoint = await listen(
    createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        puts.push({
          path: incoming.url ?? "",
          method: incoming.method,
          condition: incoming.headers["if-none-match"],
          body: Buffer.concat(chunks),
        });
        response.writeHead(fail ? 503 : 200);
        response.end(fail ? "<Error><Code>SlowDown</Code></Error>" : "");
      });
    })
  );
  const client = new S3Client({
    region: "auto",
    endpoint: endpoint.href,
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: { accessKeyId: "test-writer", secretAccessKey: "synthetic" },
  });
  const store = createObjectStore(client, "foa-private-log-archive", KEY);
  const url = await listen(
    createArchiveServer(
      { secret: SECRET, projectId: PROJECT, prefix: "vercel/" },
      store
    )
  );
  return { puts, url };
}

function batch(projectId = PROJECT, environment = "production") {
  return JSON.stringify([
    {
      projectId,
      environment,
      path: `/receipts/${TOKEN}?t=${TOKEN}`,
      message: `personal data ${TOKEN} but also unicode 한국어`,
      proxy: { clientIp: "192.0.2.1" },
    },
  ]);
}

function post(url: URL, body: string, secret = SECRET) {
  return fetch(url, {
    method: "POST",
    body,
    headers: {
      "x-vercel-signature": createHmac("sha1", secret)
        .update(body)
        .digest("hex"),
    },
  });
}

it("acknowledges a signed UTF-8 batch after an append-only encrypted write", async () => {
  const { puts, url } = await archive();
  const result = await post(url, batch());
  expect(result.status).toBe(200);
  expect(puts).toHaveLength(1);
  const put = puts[0]!;
  expect(put).toMatchObject({ method: "PUT", condition: "*" });
  const objectKey = new URL(put.path, url).pathname.replace(
    "/foa-private-log-archive/",
    ""
  );
  expect(objectKey).toMatch(
    /^vercel\/\d{4}\/\d{2}\/\d{2}\/.*\.ndjson\.gz\.enc$/
  );
  expect(put.body.includes(Buffer.from(TOKEN))).toBe(false);

  const readable = gunzipSync(
    decryptArchiveBatch(put.body, KEY, objectKey)
  ).toString("utf8");
  expect(JSON.parse(readable)).toMatchObject({
    path: "/receipts/[token]",
    message: "[redacted]",
  });
  expect(readable).not.toContain(TOKEN);
  expect(readable).not.toContain("192.0.2.1");
  expect(() =>
    decryptArchiveBatch(put.body, KEY, objectKey + "-wrong")
  ).toThrow();
});

it("rejects invalid signatures and foreign project or environment without writing", async () => {
  const { puts, url } = await archive();
  expect((await post(url, batch(), "synthetic-wrong-secret")).status).toBe(403);
  expect((await post(url, batch("prj_not_ours"))).status).toBe(403);
  expect((await post(url, batch(PROJECT, "preview"))).status).toBe(403);
  expect(puts).toHaveLength(0);
});

it("returns a failure instead of acknowledging unavailable storage", async () => {
  const { url } = await archive({ fail: true });
  const result = await post(url, batch());
  expect(result.status).toBe(500);
  expect(await result.json()).toEqual({ code: "archive_unavailable" });
});

it("bounds chunked requests even when Content-Length was omitted", async () => {
  const { puts, url } = await archive();
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const incoming = request(url, { method: "POST" }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    incoming.on("error", reject);
    incoming.write(Buffer.alloc(MAX_BODY_BYTES));
    incoming.end("one more");
  });

  expect(status).toBe(413);
  expect(puts).toHaveLength(0);
});

it("requires a non-Amazon HTTPS endpoint", () => {
  expect(objectStorageEndpoint("https://storage.example.test")).toBe(
    "https://storage.example.test"
  );
  expect(() =>
    objectStorageEndpoint("https://s3.ap-south-1.amazonaws.com")
  ).toThrow();
  expect(() => objectStorageEndpoint("http://storage.example.test")).toThrow();
  expect(() =>
    objectStorageEndpoint("https://secret@storage.example.test")
  ).toThrow();
});
