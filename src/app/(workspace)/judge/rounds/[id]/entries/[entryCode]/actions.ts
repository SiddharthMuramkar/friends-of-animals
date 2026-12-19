"use server";
import { redirect } from "next/navigation";
import { judgeEntryPath } from "@/lib/app-routes";
import { as, currentActor } from "@/server/app";
import type { SaveScoreSheetInput } from "@/server/modules/judging/blind";
import { patchFromFormData } from "./_components/score-draft";

export async function saveScorePatch(input: SaveScoreSheetInput) {
  return as(await currentActor()).saveScoreSheet(input);
}

/** The same use case handles the progressive, non-JavaScript form post.
 * Form fields name their baseline values so it also submits a patch, never
 * replaces the whole sheet. The server validates every submitted change. */
export async function submitScoreForm(
  roundId: string,
  entryCode: string,
  data: FormData
) {
  const result = await saveScorePatch({
    roundId,
    entryCode,
    ...patchFromFormData(data),
  });
  const state = result.ok
    ? result.conflicts.length
      ? "conflict"
      : "saved"
    : result.error === "invalid_scores" || result.error === "invalid_input"
      ? "invalid"
      : result.error === "round_locked"
        ? "locked"
        : "closed";
  redirect(`${judgeEntryPath(roundId, entryCode)}?saved=${state}`);
}
