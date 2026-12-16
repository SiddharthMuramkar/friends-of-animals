import { ipNetwork } from "@/lib/ip-network";
import type { AppDb } from "@/server/db/app-db";
import { requestMeta } from "@/server/identity/request";

import type { KeyedHash } from "./keyed-hash";
import { takeFormAllowance, type FormAllowance } from "./rate-limit";

export type EndpointRateLimit = {
  hash: KeyedHash;
  /** Defaults to `() => new Date()`; tests pass a fixed clock. */
  now?: () => Date;
  max?: number;
  windowMs?: number;
};

/**
 * Checks a fixed-window per-IP allowance backed by Postgres `form_rate_limit`.
 * Fails open when the database cannot be reached so health checks, wakes and
 * error telemetry still answer during an outage.
 */
export async function checkEndpointIpAllowance(
  request: Request | Headers,
  {
    db,
    hash,
    form,
    max,
    windowMs,
    now = () => new Date(),
  }: {
    db: AppDb;
    hash: KeyedHash;
    form: string;
    max: number;
    windowMs: number;
    now?: () => Date;
  }
): Promise<FormAllowance> {
  const headers = request instanceof Headers ? request : request.headers;
  const ip = ipNetwork(requestMeta(headers).ip);
  try {
    return await takeFormAllowance(db, {
      form,
      rules: [{ scope: "ip", key: ip, max, windowMs }],
      now: now(),
      hash,
    });
  } catch {
    return { ok: true };
  }
}

/** Standard 429 response for rate-limited unauthenticated endpoints. */
export function tooManyRequestsResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited" },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(retryAfterSeconds),
      },
    }
  );
}
