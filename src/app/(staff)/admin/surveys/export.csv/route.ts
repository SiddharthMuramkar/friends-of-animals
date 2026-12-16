import { connection, type NextRequest } from "next/server";
import { as, currentActor } from "@/server/app";
import { surveyExportResponse } from "./_lib/response";

export async function GET(request: NextRequest) {
  await connection();
  return surveyExportResponse(async () =>
    as(await currentActor()).exportSurvey({
      competitionId: request.nextUrl.searchParams.get("competitionId") ?? "",
    })
  );
}
