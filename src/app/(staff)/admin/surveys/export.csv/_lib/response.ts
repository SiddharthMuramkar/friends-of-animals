import type { UseCases } from "@/server/app";
import { DomainError } from "@/server/errors";

export type SurveyExportResult = Awaited<ReturnType<UseCases["exportSurvey"]>>;

const HEADERS = { "Cache-Control": "private, no-store" };

export async function surveyExportResponse(
  resolve: () => Promise<SurveyExportResult>
): Promise<Response> {
  try {
    const result = await resolve();
    if (!result.ok) {
      return new Response(null, { status: 404, headers: HEADERS });
    }
    return new Response(result.csv, {
      headers: {
        ...HEADERS,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return new Response(null, { status: 403, headers: HEADERS });
  }
}
