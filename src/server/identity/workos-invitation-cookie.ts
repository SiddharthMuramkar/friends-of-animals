import { createHmac, timingSafeEqual } from "node:crypto";

import type { AppEnv } from "@/lib/site";

import type { CookieOptions } from "../ports/cookies";

const COOKIE = "foa_workos_invite";
const MAX_AGE_SECONDS = 15 * 60;
const TOKEN = /^[A-Za-z0-9_-]{16,512}$/;

export function workosInvitationCookieName(appEnv: AppEnv): string {
  return appEnv === "production" ? `__Host-${COOKIE}` : COOKIE;
}

export function workosInvitationCookieOptions(appEnv: AppEnv): CookieOptions {
  return {
    httpOnly: true,
    secure: appEnv === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  };
}

function signature(secret: string, payload: string): string {
  return createHmac("sha256", secret)
    .update("foa-workos-invitation/v1\0")
    .update(payload)
    .digest("base64url");
}

/** Hold the provider invitation privately across the code form. */
export function sealWorkosInvitation(
  token: string,
  now: Date,
  secret: string
): string | null {
  if (!TOKEN.test(token)) return null;
  const payload = `${now.getTime()}.${token}`;
  return `${payload}.${signature(secret, payload)}`;
}

/** Invalid, expired and tampered invitations all have the same outcome. */
export function readWorkosInvitation(
  sealed: string | undefined,
  now: Date,
  secret: string
): string | undefined {
  const [issued, token, mac, extra] = sealed?.split(".") ?? [];
  if (!issued || !token || !mac || extra !== undefined || !TOKEN.test(token)) {
    return undefined;
  }
  const age = now.getTime() - Number(issued);
  if (!Number.isFinite(age) || age < 0 || age >= MAX_AGE_SECONDS * 1000) {
    return undefined;
  }
  const expected = Buffer.from(signature(secret, `${issued}.${token}`));
  const candidate = Buffer.from(mac);
  if (
    candidate.length !== expected.length ||
    !timingSafeEqual(candidate, expected)
  ) {
    return undefined;
  }
  return token;
}
