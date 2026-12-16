// The same-origin Sentry tunnel, served at POST /monitoring. The
// browser SDK posts its envelopes here instead of to Sentry, so the
// Content Security Policy keeps `connect-src 'self'`. What may go on
// is decided by `tunnelEnvelope` (src/lib/observability/envelope.ts); this
// is the HTTP half: off without a DSN, size limit, forwarding.
//
// Nothing about the visitor is forwarded: no IP, no cookies, no headers.
// Per-IP rate limiting runs before reading the envelope body, failing open
// if the rate-limit database is unreachable.

import { parseDsn } from "@/lib/observability/config";
import {
  DEFAULT_MAX_ENVELOPE_BYTES,
  tunnelEnvelope,
} from "@/lib/observability/envelope";
import type { AppDb } from "@/server/db/app-db";
import {
  checkEndpointIpAllowance,
  type EndpointRateLimit,
} from "@/server/modules/public-forms/endpoint-rate-limit";

/** Per-IP limit for browser Sentry envelopes. */
export const TUNNEL_RATE_LIMIT = {
  form: "sentry_tunnel",
  max: 60,
  windowMs: 60_000,
} as const;

export type TunnelInput = {
  /** NEXT_PUBLIC_SENTRY_DSN; unset makes the route answer 404. */
  dsn: string | undefined;
  /** The server's APP_ENV, which replaces whatever the browser sent. */
  environment: string;
  /** Defaults to the global fetch; tests pass a stub. */
  fetch?: typeof fetch;
  /** Defaults to 1 MiB (DEFAULT_MAX_ENVELOPE_BYTES). */
  maxBytes?: number;
  /** Optional per-IP limiter backed by Postgres `form_rate_limit`. */
  rateLimit?: EndpointRateLimit & { db: AppDb };
};

/** How long Sentry gets to accept an envelope. */
const FORWARD_TIMEOUT_MS = 5000;

/** Sentry's answers the browser SDK reads to back off. */
const RATE_LIMIT_HEADERS = ["retry-after", "x-sentry-rate-limits"] as const;

const answer = (status: number, headers?: Record<string, string>) =>
  new Response(null, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });

/**
 * The request body, or undefined once it is over `maxBytes`: refused by
 * its Content-Length before reading, or as soon as it grows past it.
 */
async function readBody(
  request: Request,
  maxBytes: number
): Promise<Uint8Array | undefined> {
  const stated = Number(request.headers.get("content-length") ?? 0);
  if (stated > maxBytes) return undefined;
  if (request.body === null) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/** Answers one browser envelope. */
export async function handleTunnelRequest(
  request: Request,
  {
    dsn,
    environment,
    fetch: send = fetch,
    maxBytes = DEFAULT_MAX_ENVELOPE_BYTES,
    rateLimit,
  }: TunnelInput
): Promise<Response> {
  const ours = dsn ? parseDsn(dsn) : undefined;
  if (ours === undefined) return answer(404);

  if (rateLimit) {
    const allowance = await checkEndpointIpAllowance(request, {
      db: rateLimit.db,
      hash: rateLimit.hash,
      form: TUNNEL_RATE_LIMIT.form,
      max: rateLimit.max ?? TUNNEL_RATE_LIMIT.max,
      windowMs: rateLimit.windowMs ?? TUNNEL_RATE_LIMIT.windowMs,
      now: rateLimit.now,
    });
    if (!allowance.ok) {
      return answer(429, {
        "Retry-After": String(allowance.retryAfterSeconds),
      });
    }
  }

  const body = await readBody(request, maxBytes);
  if (body === undefined) return answer(413);

  const decision = tunnelEnvelope(body, { dsn: ours, environment, maxBytes });
  if (decision.kind === "reject") return answer(decision.status);
  if (decision.kind === "drop") return answer(200);

  let upstream: Response;
  try {
    upstream = await send(decision.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body: decision.body,
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
  } catch {
    return answer(502);
  }
  const passed: Record<string, string> = {};
  for (const name of RATE_LIMIT_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) passed[name] = value;
  }
  // Only the status and headers go back: free the connection. Not
  // awaited, since a cancel can wait on other readers of the body.
  upstream.body?.cancel().catch(() => {});
  return answer(upstream.status, passed);
}
