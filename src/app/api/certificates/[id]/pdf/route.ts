import { connection } from "next/server";
import { as, currentActor } from "@/server/app";
import { certificatePdfResponse } from "@/server/modules/certificates/read";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/certificates/[id]/pdf">
) {
  await connection();
  return certificatePdfResponse(async () =>
    as(await currentActor()).getCertificateDownloadUrl({
      certificateId: (await ctx.params).id,
    })
  );
}
