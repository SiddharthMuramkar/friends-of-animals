import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";

import { afterEach, describe, expect, it } from "vitest";

import { checkReceiver } from "./check";
import { receiveDrain } from "./receiver";

// `pnpm log-archive:check` against a receiver served over local HTTP, the
// way the owner runs it against an isolated deployed receiver.

const SECRET = "synthetic-drain-secret-0123456789";
const PROJECT = "prj_synthetic320";

const servers: { close(): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function localReceiver(projectId = PROJECT) {
  const objects = new Map<string, Uint8Array>();
  let n = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", async () => {
      const response = await receiveDrain(
        {
          method: req.method ?? "",
          headers: req.headers as Record<string, string>,
          body: Buffer.concat(chunks),
        },
        { secret: SECRET, projectId, prefix: "vercel/" },
        {
          store: {
            async put(key, body) {
              objects.set(key, body);
            },
          },
          now: () => new Date(),
          id: () => `id-${++n}`,
        }
      );
      res.statusCode = response.status;
      res.end(response.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, objects };
}

describe("checkReceiver", () => {
  it("passes when a signed batch is stored and forged or foreign ones are refused", async () => {
    const receiver = await localReceiver();

    const result = await checkReceiver({
      url: receiver.url,
      secret: SECRET,
      projectId: PROJECT,
    });

    expect(result.ok).toBe(true);
    expect(result.lines).toEqual([
      "ok   signed synthetic batch accepted (200)",
      "ok   forged signature refused (403)",
      "ok   other project refused (403)",
      "ok   preview environment refused (403)",
    ]);
    expect(receiver.objects.size).toBe(1);
    const [stored] = receiver.objects.values();
    const text = gunzipSync(stored!).toString("utf8");
    // The synthetic tokens, query and referrer never reach the archive.
    expect(text).toContain("/receipts/[token]");
    expect(text).not.toContain(result.marker.token);
    expect(text).not.toContain("referer");
    expect(text).toContain(result.marker.requestId);
  });

  it("fails when the receiver serves a different project", async () => {
    const receiver = await localReceiver("prj_other");

    const result = await checkReceiver({
      url: receiver.url,
      secret: SECRET,
      projectId: PROJECT,
    });

    expect(result.ok).toBe(false);
    expect(result.lines[0]).toBe(
      "FAIL signed synthetic batch accepted (got 403)"
    );
  });
});
