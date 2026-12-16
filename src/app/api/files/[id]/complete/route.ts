import type { NextRequest } from "next/server";

import { siteUrl } from "@/env";
import { as, currentActor } from "@/server/app";

import {
  checkCompleteRequest,
  completeRequest,
  toResponse,
} from "../../_lib/file-requests";

// Confirms an upload once the browser's PUT has finished. Rules in
// ../../_lib/file-requests.ts. A POST handler is never prerendered.

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/files/[id]/complete">
) {
  const checked = checkCompleteRequest(request, siteUrl().origin);
  if (!checked.ok) return toResponse(checked.response);
  const { id } = await ctx.params;
  const actor = await currentActor();
  return toResponse(await completeRequest(as(actor), id, checked));
}
