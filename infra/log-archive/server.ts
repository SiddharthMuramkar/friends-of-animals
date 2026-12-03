import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

import {
  MAX_BODY_BYTES,
  receiveDrain,
  type ArchiveStore,
  type ReceiverConfig,
} from "./receiver";

async function boundedBody(request: IncomingMessage): Promise<Buffer | null> {
  if (Number(request.headers["content-length"]) > MAX_BODY_BYTES) return null;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Expected request bytes.");
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

function send(response: ServerResponse, status: number, body: string) {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  response.end(body);
}

export function createArchiveServer(
  config: ReceiverConfig,
  store: ArchiveStore
) {
  return createServer(
    {
      headersTimeout: 5_000,
      requestTimeout: 15_000,
      connectionsCheckingInterval: 1_000,
    },
    (request, response) => {
      void handle(request, response).catch(() => {
        console.error("log-archive: receiver_failed");
        if (!response.headersSent && !response.destroyed) {
          send(response, 500, '{"code":"receiver_failed"}');
        }
      });
    }
  );

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.url !== "/" || request.method !== "POST") {
      response.shouldKeepAlive = false;
      if (request.url === "/") {
        response.setHeader("allow", "POST");
        send(response, 405, '{"code":"method_not_allowed"}');
      } else {
        send(response, 404, '{"code":"not_found"}');
      }
      return;
    }
    const body = await boundedBody(request);
    if (body === null) {
      response.shouldKeepAlive = false;
      send(response, 413, '{"code":"too_large"}');
      return;
    }
    const signature = request.headers["x-vercel-signature"];
    const result = await receiveDrain(
      {
        method: request.method,
        headers: {
          "x-vercel-signature":
            typeof signature === "string" ? signature : undefined,
        },
        body,
      },
      config,
      {
        now: () => new Date(),
        id: randomUUID,
        store: {
          async put(key, batch) {
            await store.put(key, batch);
            console.info("log-archive: stored");
          },
        },
        onStoreError: () => console.error("log-archive: archive_unavailable"),
      }
    );
    if (result.status >= 400 && result.status < 500) {
      // The receiver supplies fixed status codes; never log request data.
      console.warn(`log-archive: refused ${result.status} ${result.body}`);
    }
    send(response, result.status, result.body);
  }
}
