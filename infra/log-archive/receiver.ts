/**
 * The log archive's receiver: checks that a Vercel Log Drain
 * delivery is signed with the drain's secret and comes from FOA's
 * project, keeps only the sanitized fields of each entry, and writes the
 * batch to the archive before answering 200. A failed write answers
 * an error rather than acknowledging a lost batch. The HTTP adapter
 * supplies the store, the clock and ids.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { gzipSync } from "node:zlib";

import { sanitizeEntry } from "./sanitize";

/** Where gzipped sanitized batches go. */
export type ArchiveStore = {
  put(key: string, body: Uint8Array): Promise<void>;
};

export type ReceiverConfig = {
  /** The drain's signature secret. */
  secret: string;
  /** The one Vercel project whose logs are accepted. */
  projectId: string;
  /** The key prefix the writer may use, ending in "/". */
  prefix: string;
  /** Keep a validated client IP only if counsel has approved it. */
  retainClientIp?: boolean;
};

export type DrainRequest = {
  method: string;
  /** Header names in lower case. */
  headers: Record<string, string | undefined>;
  /** The body exactly as received. */
  body: Buffer;
};

export type DrainResponse = { status: number; body: string };

/**
 * Bound the receiver's work to 1.5 MiB. Confirm the delivered batch size
 * against the live drain; oversized bodies are rejected.
 */
export const MAX_BODY_BYTES = 1536 * 1024;

const answer = (status: number, code: string): DrainResponse => ({
  status,
  body: JSON.stringify({ code }),
});

/**
 * Whether `signature` is the hex HMAC-SHA1 of `body` under `secret`.
 * Both sides are hashed first, so the comparison takes the same time
 * whatever the length or content of what was sent.
 */
export function hasValidSignature(
  body: Buffer,
  signature: string | undefined,
  secret: string
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha1", secret).update(body).digest("hex");
  const digest = (value: string) =>
    createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(expected), digest(signature.trim()));
}

/** A JSON array of entries, or NDJSON; null when it is neither. */
function parseBatch(text: string): Record<string, unknown>[] | null {
  const isEntry = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  try {
    const trimmed = text.trim();
    if (trimmed === "") return [];
    if (trimmed.startsWith("[")) {
      const parsed: unknown = JSON.parse(trimmed);
      return Array.isArray(parsed) && parsed.every(isEntry) ? parsed : null;
    }
    const entries = trimmed
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line): unknown => JSON.parse(line));
    return entries.every(isEntry) ? entries : null;
  } catch {
    return null;
  }
}

/** `vercel/2027/01/15/20270115T043105Z-<id>.ndjson.gz`, in UTC. */
function objectKey(prefix: string, at: Date, id: string): string {
  const iso = at.toISOString();
  const [date] = iso.split("T");
  const stamp = `${iso.slice(0, 19).replace(/[-:]/g, "")}Z`;
  return `${prefix}${date!.replaceAll("-", "/")}/${stamp}-${id}.ndjson.gz`;
}

export async function receiveDrain(
  request: DrainRequest,
  config: ReceiverConfig,
  deps: {
    store: ArchiveStore;
    now: () => Date;
    id: () => string;
    /** Told why the archive could not be written. */
    onStoreError?: (error: unknown) => void;
  }
): Promise<DrainResponse> {
  if (request.method !== "POST") return answer(405, "method_not_allowed");
  if (request.body.length > MAX_BODY_BYTES) return answer(413, "too_large");
  if (
    !hasValidSignature(
      request.body,
      request.headers["x-vercel-signature"],
      config.secret
    )
  ) {
    return answer(403, "invalid_signature");
  }
  const entries = parseBatch(request.body.toString("utf8"));
  if (entries === null) return answer(400, "unreadable_batch");
  if (entries.some((entry) => entry.projectId !== config.projectId)) {
    return answer(403, "wrong_project");
  }
  if (
    entries.some(
      (entry) =>
        entry.environment !== undefined && entry.environment !== "production"
    )
  ) {
    return answer(403, "wrong_environment");
  }
  if (entries.length === 0) return answer(200, "ok");

  const ndjson = entries
    .map((entry) => JSON.stringify(sanitizeEntry(entry, config.retainClientIp)))
    .join("\n");
  try {
    await deps.store.put(
      objectKey(config.prefix, deps.now(), deps.id()),
      gzipSync(`${ndjson}\n`)
    );
  } catch (error) {
    deps.onStoreError?.(error);
    return answer(500, "archive_unavailable");
  }
  return answer(200, "ok");
}
