import type { Actor } from "../actor";
import type { Deps } from "../deps";
import { errorSummaryForLogs } from "../errors";
import { requestMeta } from "./request";
import { readLinkedWorkOSSession } from "./workos-session";
import { readWorkosSessionCookie } from "./workos-session-cookie";

/** A WorkOS browser session is accepted only while its FOA session is live. */
export async function resolveActor(
  deps: Deps,
  headers: Headers
): Promise<Actor> {
  const meta = requestMeta(headers);
  const sealed = readWorkosSessionCookie(headers, deps.appEnv);
  const provider = deps.identityProvider;
  if (!sealed || !provider) return { kind: "visitor", meta };
  try {
    // Reading does not refresh or set cookies. The signed-in Proxy path
    // owns refresh; rendering and public routes cannot extend a session.
    const identity = await provider.readSession(sealed);
    const active = identity && (await readLinkedWorkOSSession(deps, identity));
    if (!active) return { kind: "visitor", meta };
    return {
      kind: "user",
      userId: active.userId,
      sessionId: active.sessionId,
      meta,
    };
  } catch (error) {
    throw new Error(`Session lookup failed: ${errorSummaryForLogs(error)}`);
  }
}

export type WorkosCookieRefresh =
  | { status: "valid" }
  | { status: "expired" }
  | { status: "refreshed"; sealedSession: string; expiresAt: Date };

/** The proxy calls this on actual signed-in destinations only. */
export async function refreshWorkosCookie(
  deps: Deps,
  sealed: string
): Promise<WorkosCookieRefresh> {
  const provider = deps.identityProvider;
  if (!provider) return { status: "expired" };
  if (await provider.readSession(sealed)) return { status: "valid" };
  const identity = await provider.refreshSession(sealed);
  if (!identity) return { status: "expired" };
  const active = await readLinkedWorkOSSession(deps, identity);
  return active
    ? {
        status: "refreshed",
        sealedSession: identity.sealedSession,
        expiresAt: active.expiresAt,
      }
    : { status: "expired" };
}
