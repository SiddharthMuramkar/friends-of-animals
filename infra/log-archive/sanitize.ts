/**
 * What the log archive keeps of a Vercel log entry: allowlisted
 * technical fields, known route templates and safe operational summaries.
 * Free-form text is not stored; arbitrary names/form data can't reliably
 * be recognised by a scrubber. Sentry is the separate error tracker.
 *
 * Field names follow https://vercel.com/docs/drains/reference/logs.
 */

import { isIP } from "node:net";

import { archiveRouteTemplate } from "./route-templates";

const oneOf =
  (...values: string[]) =>
  (value: string) =>
    values.includes(value);
const matches = (pattern: RegExp) => (value: string) => pattern.test(value);
const platformId = matches(/^[A-Za-z0-9_:-]{1,128}$/);
const region = matches(/^[a-z]{3}\d$/);
const host = oneOf(
  "friendsofanimals.dev",
  "www.friendsofanimals.dev",
  "friends-of-animals.vercel.app"
);

// Only Vercel-generated identifiers and enumerated platform fields are
// accepted here, never arbitrary user-provided text.
const STRINGS = {
  id: matches(/^\d{1,40}$/),
  deploymentId: matches(/^dpl_[A-Za-z0-9_-]{1,64}$/),
  source: oneOf(
    "build",
    "edge",
    "lambda",
    "static",
    "external",
    "firewall",
    "redirect"
  ),
  host,
  projectId: platformId,
  level: oneOf("info", "warning", "error", "fatal"),
  buildId: matches(/^bld_[A-Za-z0-9_-]{1,64}$/),
  type: oneOf(
    "command",
    "stdout",
    "stderr",
    "exit",
    "middleware",
    "middleware-invocation",
    "edge-function-invocation",
    "report",
    "fatal"
  ),
  requestId: platformId,
  environment: oneOf("production"),
  edgeType: oneOf("edge-function", "middleware"),
  invocationId: platformId,
  executionRegion: region,
  traceId: matches(/^[0-9a-f]{32}$/i),
  spanId: matches(/^[0-9a-f]{16}$/i),
} satisfies Record<string, (value: string) => boolean>;

const PROXY_STRINGS = {
  method: oneOf(
    "GET",
    "HEAD",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
    "CONNECT",
    "TRACE"
  ),
  host,
  region,
  scheme: oneOf("http", "https"),
  cacheId: platformId,
  pathType: oneOf(
    "func",
    "prerender",
    "background_func",
    "edge",
    "middleware",
    "streaming_func",
    "partial_prerender",
    "external",
    "static",
    "not_found",
    "unknown",
    "api"
  ),
  pathTypeVariant: oneOf("api"),
  vercelId: platformId,
  vercelCache: oneOf(
    "MISS",
    "HIT",
    "STALE",
    "BYPASS",
    "PRERENDER",
    "REVALIDATED"
  ),
  lambdaRegion: region,
  wafAction: oneOf("log", "challenge", "deny", "bypass", "rate_limit"),
  wafRuleId: matches(/^rule_[A-Za-z0-9_-]{1,64}$/),
} satisfies Record<string, (value: string) => boolean>;

// App action logs end with the error class and an optional SQLSTATE (no
// error message). Extract only recognised class names, not the prefix.
const ERROR_SUMMARY =
  /(?:^|: )((?:Error|TypeError|RangeError|SyntaxError|ReferenceError|AggregateError|DrizzleQueryError|PostgresError|ZodError|TimeoutError|AbortError|DOMException|DomainError)(?: \(Postgres [0-9A-Z]{5}\))?)$/;

const EVENT_NAMES = new Set([
  "csp.violation",
  "worker.started",
  "worker.stopped",
  "worker.failed",
  "worker.outbox_handled",
  "worker.outbox_failed",
  "worker.nightly_handled",
  "worker.nightly_failed",
  "worker.media_handled",
  "worker.media_failed",
  "errors.sdk_failed",
  "uncaughtException",
  "unhandledRejection",
  "boss.error",
  "tenant.attached",
  "tenant.detached",
  "tenant.attach_failed",
  "tenant.close_failed",
  "tenant.tick_failed",
  "tenant.drained",
  "discovery.failed",
]);

export function sanitizeMessage(message: string): string {
  // Bound work and discard the entire free-form payload even when a
  // summary can be extracted. Never copy an arbitrary JSON key/value.
  if (message.length > 8192) return "[redacted]";
  const summary = ERROR_SUMMARY.exec(message)?.[1];
  if (summary) return summary;
  if (message === "[Better Auth] warn" || message === "[Better Auth] error") {
    return message;
  }
  if (message.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(message);
      if (
        isRecord(value) &&
        typeof value.event === "string" &&
        EVENT_NAMES.has(value.event)
      ) {
        return value.event;
      }
    } catch {
      // Not a structured, recognised event.
    }
  }
  return "[redacted]";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function strings(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  rules: Record<string, (value: string) => boolean>
) {
  for (const [key, valid] of Object.entries(rules)) {
    const value = source[key];
    if (typeof value === "string" && valid(value)) target[key] = value;
  }
}

/** The archived form of one drained log entry. */
export function sanitizeEntry(
  entry: Record<string, unknown>,
  retainClientIp = false
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  strings(entry, out, STRINGS);
  if (isNumber(entry.timestamp)) out.timestamp = entry.timestamp;
  if (isNumber(entry.statusCode)) out.statusCode = entry.statusCode;
  if (typeof entry.message === "string") {
    out.message = sanitizeMessage(entry.message);
  }
  if (typeof entry.path === "string")
    out.path = archiveRouteTemplate(entry.path);
  // entrypoint/destination are optional code paths/URLs, not needed once
  // the request route and deployment id are retained.
  if (isRecord(entry.proxy)) {
    const proxy: Record<string, unknown> = {};
    for (const key of ["timestamp", "statusCode", "responseByteSize"]) {
      const value = entry.proxy[key];
      if (isNumber(value)) proxy[key] = value;
    }
    strings(entry.proxy, proxy, PROXY_STRINGS);
    const ip = entry.proxy.clientIp;
    if (retainClientIp && typeof ip === "string" && isIP(ip) !== 0) {
      proxy.clientIp = ip;
    }
    if (typeof entry.proxy.path === "string") {
      proxy.path = archiveRouteTemplate(entry.proxy.path);
    }
    out.proxy = proxy;
  }
  return out;
}
