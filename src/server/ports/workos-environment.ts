import { z } from "zod";

import type { AppEnv } from "../../lib/site";
import { normaliseEmailAddress } from "./email";

export type WorkosEnvironment = {
  APP_ENV?: AppEnv | undefined;
  VERCEL?: string | undefined;
  VERCEL_ENV?: string | undefined;
  WORKOS_API_KEY?: string | undefined;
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
  if (
    (env.VERCEL_ENV === "production" && /^sk_live_\S+$/.test(key)) ||
    (env.VERCEL_ENV === "preview" && /^sk_test_\S+$/.test(key))
  )
    return key;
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
