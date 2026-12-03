import { appEnv } from "@/lib/site";

import { readWorkosSessionCookie } from "./workos-session-cookie";

/** An optimistic presence test. The page still resolves a live session. */
export function hasSessionCookie(headers: Headers): boolean {
  return readWorkosSessionCookie(headers, appEnv()) !== null;
}
