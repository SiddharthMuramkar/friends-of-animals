import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";

import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createHandler, type FunctionUrlEvent } from "./handler";

// The Lambda adapter against a local stand-in for S3 that records each
// request, so the real S3 client's PutObject is what gets checked. No AWS
// account or network is involved; the live checks are in README.md.

const SECRET = "synthetic-drain-secret-0123456789";
const PROJECT = "prj_synthetic320";

type Recorded = {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
};

const servers: { close(): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  vi.restoreAllMocks();
});

async function fakeS3({ fail = false } = {}) {
  const requests: Recorded[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      res.statusCode = fail ? 503 : 200;
      res.setHeader("ETag", '"synthetic"');
      res.end(fail ? "<Error><Code>SlowDown</Code></Error>" : "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  const s3 = new S3Client({
    region: "ap-south-1",
    endpoint: `http://127.0.0.1:${port}`,
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: { accessKeyId: "AKIASYNTHETIC", secretAccessKey: "synthetic" },
  });
  return { s3, requests };
}

const env = {
  DRAIN_SECRET: SECRET,
  VERCEL_PROJECT_ID: PROJECT,
  ARCHIVE_BUCKET: "foa-log-archive-synthetic",
  ARCHIVE_PREFIX: "vercel/",
};

function event(body: string, { base64 = false, signature = "" } = {}) {
  const raw = Buffer.from(body, "utf8");
  return {
    requestContext: { http: { method: "POST" } },
    headers: {
      "content-type": "application/json",
      "x-vercel-signature":
        signature || createHmac("sha1", SECRET).update(raw).digest("hex"),
    },
    body: base64 ? raw.toString("base64") : body,
    isBase64Encoded: base64,
  } satisfies FunctionUrlEvent;
}

const batch = JSON.stringify([
  {
    id: "1",
    projectId: PROJECT,
    source: "lambda",
    level: "error",
    timestamp: 1,
    message: "Contact form failed: DrizzleQueryError (Postgres 23505)",
  },
]);

describe("log archive Lambda handler", () => {
  it("writes the batch with PutObject under the prefix, encrypted, never overwriting", async () => {
    const { s3, requests } = await fakeS3();
    const logged = vi.spyOn(console, "info").mockImplementation(() => {});
    const handler = createHandler({ s3, env });

    const response = await handler(event(batch, { base64: true }));

    expect(response.statusCode).toBe(200);
    expect(logged).toHaveBeenCalledExactlyOnceWith("log-archive: stored");
    expect(requests).toHaveLength(1);
    const [put] = requests;
    expect(put!.method).toBe("PUT");
    expect(put!.url).toMatch(
      /^\/foa-log-archive-synthetic\/vercel\/\d{4}\/\d{2}\/\d{2}\/\d{8}T\d{6}Z-[0-9a-f-]{36}\.ndjson\.gz/
    );
    expect(put!.headers["x-amz-server-side-encryption"]).toBe("AES256");
    expect(put!.headers["if-none-match"]).toBe("*");
    expect(put!.headers["content-type"]).toBe("application/x-ndjson");
    expect(put!.headers["content-encoding"]).toBe("gzip");
    expect(JSON.parse(gunzipSync(put!.body).toString("utf8"))).toMatchObject({
      id: "1",
      message: "DrizzleQueryError (Postgres 23505)",
    });
  });

  it("answers 403 to a forged delivery without calling S3", async () => {
    const { s3, requests } = await fakeS3();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const handler = createHandler({ s3, env });

    const response = await handler(event(batch, { signature: "0".repeat(40) }));

    expect(response.statusCode).toBe(403);
    expect(requests).toHaveLength(0);
  });

  it("answers 500 and logs only the error's class when S3 refuses the write", async () => {
    const { s3 } = await fakeS3({ fail: true });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const successes = vi.spyOn(console, "info").mockImplementation(() => {});
    const handler = createHandler({ s3, env });

    const response = await handler(event(batch));

    expect(response.statusCode).toBe(500);
    expect(successes).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledOnce();
    expect(String(logged.mock.calls[0]?.[0])).toMatch(
      /^log-archive: archive_unavailable \w+$/
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain("Contact form");
  });

  it("refuses to start without its configuration", () => {
    const { DRAIN_SECRET: _omitted, ...rest } = env;
    expect(() => createHandler({ s3: new S3Client({}), env: rest })).toThrow(
      "DRAIN_SECRET"
    );
  });
});
