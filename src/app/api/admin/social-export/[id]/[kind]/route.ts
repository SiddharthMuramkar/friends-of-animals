import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { as, currentActor } from "@/server/app";
import { socialExportResponse } from "../../_lib/response";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/admin/social-export/[id]/[kind]">
) {
  await connection();
  const { id, kind } = await ctx.params;
  return socialExportResponse({
    id,
    kind,
    resolve: async () =>
      as(await currentActor()).getSocialExportDownload({ exportId: id }),
    creditLine: async (name) => {
      const t = await getTranslations("socialExport");
      return t("creditDownload", { name });
    },
  });
}
