/**
 * Checks an isolated log archive receiver (#453) with synthetic data only:
 * a signed batch must be accepted (200), a forged signature and another
 * project's batch refused (403). The accepted batch carries a request id
 * to find it in the bucket, and fake tokens in its path, query, referrer
 * and message that must not appear there.
 *
 *   LOG_ARCHIVE_DRAIN_SECRET=... VERCEL_PROJECT_ID=prj_... \
 *     pnpm log-archive:check https://<isolated-receiver>/
 */

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

type CheckInput = { url: string; secret: string; projectId: string };

export type CheckResult = {
  ok: boolean;
  lines: string[];
  /** What to look for in the bucket, and what must not be there. */
  marker: { requestId: string; token: string };
};

function syntheticBatch(
  projectId: string,
  requestId: string,
  token: string,
  environment = "production"
) {
  const now = Date.now();
  return JSON.stringify([
    {
      id: `synthetic-${requestId}`,
      deploymentId: "dpl_synthetic_check",
      source: "lambda",
      host: "log-archive-check.example",
      timestamp: now,
      projectId,
      level: "info",
      environment,
      requestId,
      path: "/receipts/[token]",
      statusCode: 200,
      message: `log-archive check: GET /receipts/${token}?t=${token} for synthetic@example.test`,
      proxy: {
        timestamp: now,
        method: "GET",
        host: "log-archive-check.example",
        path: `/receipts/${token}?t=${token}`,
        referer: `https://log-archive-check.example/consent/${token}`,
        userAgent: ["log-archive-check"],
        statusCode: 200,
        clientIp: "192.0.2.1",
      },
    },
  ]);
}

async function post(url: string, body: string, signature: string) {
  const response = await fetch(url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      "content-type": "application/json",
      "x-vercel-signature": signature,
    },
    body,
  });
  return response.status;
}

const sign = (body: string, secret: string) =>
  createHmac("sha1", secret).update(body, "utf8").digest("hex");

export async function checkReceiver({
  url,
  secret,
  projectId,
}: CheckInput): Promise<CheckResult> {
  const requestId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const batch = syntheticBatch(projectId, requestId, token);
  const foreign = syntheticBatch("prj_not_foa_synthetic", requestId, token);
  const preview = syntheticBatch(projectId, requestId, token, "preview");

  const cases: [string, number, Promise<number>][] = [
    [
      "signed synthetic batch accepted",
      200,
      post(url, batch, sign(batch, secret)),
    ],
    [
      "forged signature refused",
      403,
      post(url, batch, sign(batch, `${secret}-forged`)),
    ],
    ["other project refused", 403, post(url, foreign, sign(foreign, secret))],
    [
      "preview environment refused",
      403,
      post(url, preview, sign(preview, secret)),
    ],
  ];
  const lines: string[] = [];
  let ok = true;
  for (const [label, expected, pending] of cases) {
    const status = await pending;
    if (status === expected) lines.push(`ok   ${label} (${status})`);
    else {
      ok = false;
      lines.push(`FAIL ${label} (got ${status})`);
    }
  }
  return { ok, lines, marker: { requestId, token } };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const url = process.argv[2];
  const secret = process.env.LOG_ARCHIVE_DRAIN_SECRET;
  const projectId = process.env.VERCEL_PROJECT_ID;
  if (!url || !secret || !projectId) {
    console.error(
      "Usage: LOG_ARCHIVE_DRAIN_SECRET=... VERCEL_PROJECT_ID=prj_... pnpm log-archive:check <receiver URL>"
    );
    process.exit(2);
  }
  const result = await checkReceiver({ url, secret, projectId });
  for (const line of result.lines) console.log(line);
  console.log(
    `Find it under the configured prefix for UTC ${new Date().toISOString().slice(0, 10)}. Request ID ${result.marker.requestId}.`
  );
  process.exit(result.ok ? 0 : 1);
}
