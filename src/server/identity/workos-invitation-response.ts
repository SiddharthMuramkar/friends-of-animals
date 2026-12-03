import { NextResponse, type NextRequest } from "next/server";

import { productionSiteOrigin } from "@/lib/canonical-site";
import type { AppEnv } from "@/lib/site";
import { ROUTES } from "@/lib/routes";

import {
  sealWorkosInvitation,
  workosInvitationCookieName,
  workosInvitationCookieOptions,
} from "./workos-invitation-cookie";

/** Stash the native invitation, then redirect without its query string. */
export function workosInvitationResponse(
  request: NextRequest,
  config: { appEnv: AppEnv; siteUrl: string; now: Date; secret: string }
): NextResponse {
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: ROUTES.signUp.path,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  const { appEnv, siteUrl, now, secret } = config;
  if (
    appEnv === "production" &&
    productionSiteOrigin(siteUrl) !== request.nextUrl.origin
  )
    return response;
  const tokens = request.nextUrl.searchParams.getAll("invitation_token");
  const sealed =
    tokens.length === 1 && tokens[0]
      ? sealWorkosInvitation(tokens[0], now, secret)
      : null;
  if (sealed) {
    response.cookies.set(
      workosInvitationCookieName(appEnv),
      sealed,
      workosInvitationCookieOptions(appEnv)
    );
  }
  return response;
}
