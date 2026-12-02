/**
 * What the log archive keeps of one Vercel log entry (#320): an allow-list
 * of fields, with paths reduced to route templates and messages scrubbed.
 * Field names follow https://vercel.com/docs/drains/reference/logs.
 *
 * Kept: times, deployment, request, trace and invocation ids, status,
 * level, region, host, method, route template, and the client IP (a
 * security field, kept pending counsel's review, #299). Dropped: user
 * agents, TLS fingerprints, referrers, query strings, branch and project
 * names, and anything Vercel adds later until it is listed here.
 */

import { redactText, stripQuery } from "../../src/lib/observability/scrub";

const KEPT_STRINGS = [
  "id",
  "deploymentId",
  "source",
  "host",
  "projectId",
  "level",
  "buildId",
  "entrypoint",
  "type",
  "requestId",
  "environment",
  "edgeType",
  "invocationId",
  "executionRegion",
  "traceId",
  "spanId",
] as const;

const KEPT_PROXY_STRINGS = [
  "method",
  "host",
  "region",
  "clientIp",
  "scheme",
  "cacheId",
  "pathType",
  "pathTypeVariant",
  "vercelId",
  "vercelCache",
  "lambdaRegion",
  "wafAction",
  "wafRuleId",
] as const;

const KEPT_PROXY_NUMBERS = [
  "timestamp",
  "statusCode",
  "responseByteSize",
] as const;

/** Longest value kept from any field but `message`. */
const MAX_FIELD = 512;

/**
 * A run of 32 or more token characters: a link token, an API key, a
 * signature. Bounded, so it runs in linear time.
 */
const LONG_TOKEN = /[A-Za-z0-9_-]{32,4096}/g;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `Bearer <x>`, `Basic <x>`, and `password=<x>`-style pairs. */
const AUTH_SCHEME = /\b(Bearer|Basic)\s+[^\s"',;]{1,4096}/gi;
const SECRET_PAIR =
  /\b(password|passwd|secret|token|api[_-]?key|signature|authorization|cookie)(["']?\s{0,3}[=:]\s{0,3}["']?)(?!(?:Bearer|Basic)\s)[^\s"',;&]{1,4096}/gi;

/** A log message without personal data, credentials, tokens or queries. */
export function sanitizeMessage(message: string): string {
  return redactText(message)
    .replace(AUTH_SCHEME, "$1 [redacted]")
    .replace(SECRET_PAIR, "$1$2[redacted]")
    .replace(LONG_TOKEN, (run) => (UUID.test(run) ? run : "[redacted]"));
}

/** A path or URL as its route template, without query or fragment. */
export function sanitizePath(path: string): string {
  return sanitizeMessage(stripQuery(path)).slice(0, MAX_FIELD);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** The archived form of one drained log entry. */
export function sanitizeEntry(
  entry: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEPT_STRINGS) {
    const value = entry[key];
    if (typeof value === "string") out[key] = value.slice(0, MAX_FIELD);
  }
  if (isNumber(entry.timestamp)) out.timestamp = entry.timestamp;
  if (isNumber(entry.statusCode)) out.statusCode = entry.statusCode;
  if (typeof entry.message === "string") {
    out.message = sanitizeMessage(entry.message);
  }
  if (typeof entry.path === "string") out.path = sanitizePath(entry.path);
  if (typeof entry.destination === "string") {
    out.destination = sanitizePath(entry.destination);
  }
  if (isRecord(entry.proxy)) {
    const proxy: Record<string, unknown> = {};
    for (const key of KEPT_PROXY_NUMBERS) {
      const value = entry.proxy[key];
      if (isNumber(value)) proxy[key] = value;
    }
    for (const key of KEPT_PROXY_STRINGS) {
      const value = entry.proxy[key];
      if (typeof value === "string") proxy[key] = value.slice(0, MAX_FIELD);
    }
    if (typeof entry.proxy.path === "string") {
      proxy.path = sanitizePath(entry.proxy.path);
    }
    out.proxy = proxy;
  }
  return out;
}
