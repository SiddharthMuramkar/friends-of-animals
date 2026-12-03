import type { AppEnv } from "@/lib/site";

import type { CookieJar, CookieOptions } from "../ports/cookies";

const NAME = "foa_workos_session";

export function workosSessionCookieName(appEnv: AppEnv): string {
  return appEnv === "production" ? `__Host-${NAME}` : NAME;
}

export function workosSessionCookieOptions(
  appEnv: AppEnv,
  expiry: Date
): CookieOptions {
  return {
    expires: expiry,
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: workosSessionCookieName(appEnv).startsWith("__Host-"),
  };
}

/** Accept only the cookie this deployment issues, exactly once. */
export function readWorkosSessionCookie(
  headers: Headers,
  appEnv: AppEnv
): string | null {
  const name = workosSessionCookieName(appEnv);
  let value: string | null = null;
  for (const part of headers.get("cookie")?.split(";") ?? []) {
    const equal = part.indexOf("=");
    if (equal === -1 || part.slice(0, equal).trim() !== name) continue;
    const candidate = part.slice(equal + 1).trim();
    if (value !== null || !candidate) return null;
    try {
      value = decodeURIComponent(candidate);
    } catch {
      return null;
    }
  }
  return value;
}

export async function saveWorkosSessionCookie(
  cookies: CookieJar,
  appEnv: AppEnv,
  sealedSession: string,
  expiry: Date
): Promise<void> {
  await cookies.set(
    workosSessionCookieName(appEnv),
    sealedSession,
    workosSessionCookieOptions(appEnv, expiry)
  );
}

export async function clearWorkosSessionCookie(
  cookies: CookieJar,
  appEnv: AppEnv
): Promise<void> {
  await cookies.set(workosSessionCookieName(appEnv), "", {
    ...workosSessionCookieOptions(appEnv, new Date(0)),
    maxAge: 0,
  });
}
