import { createHash } from "node:crypto";
import { z } from "zod";

import type { AppEnv } from "../../lib/site";
import { normaliseEmailAddress } from "./email";

export type WorkosEnvironment = {
  APP_ENV?: AppEnv | undefined;
  VERCEL?: string | undefined;
  VERCEL_ENV?: string | undefined;
  WORKOS_API_KEY?: string | undefined;
  WORKOS_CLIENT_ID?: string | undefined;
  WORKOS_PRODUCTION_CREDENTIALS_SHA256?: string | undefined;
};

/** A rehearsal uses production-shaped behaviour on a private Preview target. */
export function isWorkosRehearsal(env: WorkosEnvironment): boolean {
  return (
    env.APP_ENV === "production" &&
    env.VERCEL === "1" &&
    env.VERCEL_ENV === "preview"
  );
}

/** Refuse cross-environment keys and hosted calls without a known target. */
export function workosApiKeyFor(env: WorkosEnvironment): string | undefined {
  if (env.APP_ENV !== "production" || env.VERCEL !== "1") return;
  const key = env.WORKOS_API_KEY?.trim();
  if (!key) return;
  if (isWorkosRehearsal(env))
    return isLegacyWorkosStagingKey(key) ? key : undefined;
  if (env.VERCEL_ENV !== "production") return;

  const legacyLive = /^sk_live_\S+$/.test(key);
  const opaque = /^sk_(?!(?:live|test)_)\S+$/.test(key);
  if (!legacyLive && !opaque) return;

  // WorkOS no longer guarantees an environment prefix. Require an
  // independently verified Production key and client ID for opaque keys.
  const fingerprint = env.WORKOS_PRODUCTION_CREDENTIALS_SHA256;
  if (fingerprint === undefined) return legacyLive ? key : undefined;
  const clientId = env.WORKOS_CLIENT_ID?.trim();
  if (
    !clientId ||
    !/^client_\S+$/.test(clientId) ||
    !/^[0-9a-f]{64}$/.test(fingerprint)
  )
    return;
  const actual = createHash("sha256")
    .update(`${clientId}\n${key}`)
    .digest("hex");
  return actual === fingerprint ? key : undefined;
}

export function isLegacyWorkosStagingKey(key: string): boolean {
  return /^sk_test_\S+$/.test(key);
}

const email = z.email().max(254);

/** An absent, empty or partly malformed list leaves rehearsal sign-in closed. */
export function workosStagingRecipients(
  value: string | undefined
): ReadonlySet<string> | null {
  if (!value) return null;
  const addresses = value.split(",").map(normaliseEmailAddress);
  if (addresses.some((address) => !email.safeParse(address).success))
    return null;
  return new Set(addresses);
}
