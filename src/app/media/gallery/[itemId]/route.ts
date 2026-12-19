import { connection } from "next/server";
import { as } from "@/server/app";
import { PUBLIC_READER } from "../../../(public)/competitions/_lib/public-reader";
import { galleryMediaResponse } from "./_lib/media-response";

export async function GET(
  request: Request,
  ctx: RouteContext<"/media/gallery/[itemId]">
) {
  await connection();
  return galleryMediaResponse(
    as(PUBLIC_READER),
    (await ctx.params).itemId,
    request
  );
}
