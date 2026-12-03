import { connection, type NextRequest } from "next/server";

import { env } from "@/env";
import { DEVELOPMENT_AUTH_SECRET } from "@/server/identity/settings";
import { workosInvitationResponse } from "@/server/identity/workos-invitation-response";

/** WorkOS Applications → Redirects → User invitation URL. */
export async function GET(request: NextRequest) {
  await connection();
  const config = env();
  return workosInvitationResponse(request, {
    appEnv: config.APP_ENV,
    siteUrl: config.APP_URL,
    now: new Date(),
    secret: config.BETTER_AUTH_SECRET ?? DEVELOPMENT_AUTH_SECRET,
  });
}
