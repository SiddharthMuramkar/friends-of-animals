import type { getTranslations } from "next-intl/server";

import type { FileProcessingErrorCode } from "@/server/ports/media";

type EntryProblemTranslator = Awaited<
  ReturnType<typeof getTranslations<"entries">>
>;

/**
 * Formats a failed entry upload's problem message in en-IN.
 * When `resolution_too_low` has a configured positive minimum short-edge pixel
 * floor, names that minimum pixel size so the user knows what to upload next.
 */
export function formatEntryProblem(
  t: EntryProblemTranslator,
  problem: FileProcessingErrorCode,
  minArtworkShortEdgePx = 0
): string {
  if (problem === "resolution_too_low" && minArtworkShortEdgePx > 0) {
    return t("problem.resolution_too_low_min", {
      minPx: minArtworkShortEdgePx,
    });
  }
  return t(`problem.${problem}`);
}
