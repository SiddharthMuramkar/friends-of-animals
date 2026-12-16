import "server-only";

import { cookies } from "next/headers";

import { env } from "@/env";
import { DEVELOPMENT_AUTH_SECRET } from "@/server/identity/settings";
import {
  readWorkosInvitation,
  workosInvitationCookieName,
  workosInvitationCookieOptions,
} from "@/server/identity/workos-invitation-cookie";

export async function readRequestInvitation(): Promise<string | undefined> {
  const config = env();
  const cookie = await cookies();
  return readWorkosInvitation(
    cookie.get(workosInvitationCookieName(config.APP_ENV))?.value,
    new Date(),
    config.FOA_AUTH_SECRET ?? DEVELOPMENT_AUTH_SECRET
  );
}

export async function clearRequestInvitation(): Promise<void> {
  const config = env();
  const cookie = await cookies();
  cookie.set(workosInvitationCookieName(config.APP_ENV), "", {
    ...workosInvitationCookieOptions(config.APP_ENV),
    maxAge: 0,
  });
}
