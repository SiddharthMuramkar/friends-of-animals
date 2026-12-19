import type {
  ScoreConflict,
  ScoreSheet,
  ScoreSheetPatch,
  ScoringCriterion,
} from "@/server/modules/judging/blind/domain/score-sheet";
export type Draft = {
  scores: Record<string, string>;
  comment: string;
  recommendForAuction: boolean;
};
export function draftFromSheet(
  criteria: readonly ScoringCriterion[],
  sheet: ScoreSheet
): Draft {
  return {
    scores: Object.fromEntries(
      criteria.map((c) => [c.id, sheet.scores[c.id]?.value?.toString() ?? ""])
    ),
    comment: sheet.comment.text,
    recommendForAuction: sheet.recommendForAuction.value,
  };
}
export function dirty(draft: Draft, saved: Draft) {
  return (
    draft.comment !== saved.comment ||
    draft.recommendForAuction !== saved.recommendForAuction ||
    Object.keys(draft.scores).some(
      (id) => draft.scores[id] !== saved.scores[id]
    )
  );
}
export function patchFromDraft(
  criteria: readonly ScoringCriterion[],
  draft: Draft,
  sheet: ScoreSheet
): ScoreSheetPatch | null {
  const stored = draftFromSheet(criteria, sheet);
  const scores: Record<string, number | null> = {};
  for (const criterion of criteria) {
    const raw = draft.scores[criterion.id] ?? "";
    if (raw === stored.scores[criterion.id]) continue;
    const value = raw === "" ? null : Number(raw);
    if (
      value !== null &&
      (!/^\d+$/.test(raw) ||
        !Number.isInteger(value) ||
        value < criterion.minScore ||
        value > criterion.maxScore)
    )
      return null;
    scores[criterion.id] = value;
  }
  return {
    baseVersion: sheet.version,
    scores,
    ...(draft.comment !== stored.comment ? { comment: draft.comment } : {}),
    ...(draft.recommendForAuction !== stored.recommendForAuction
      ? { recommendForAuction: draft.recommendForAuction }
      : {}),
  };
}
/** Parses a progressive, non-JavaScript form post into a patch carrying only
 * fields that differ from the form's recorded baseline values. */
export function patchFromFormData(data: FormData): ScoreSheetPatch {
  const scores: Record<string, number | null> = {};
  for (const [name, value] of data.entries()) {
    if (!name.startsWith("score:") || typeof value !== "string") continue;
    const id = name.slice("score:".length);
    if (value !== data.get(`original:${id}`))
      scores[id] = value === "" ? null : Number(value);
  }
  const comment = data.get("comment");
  const originalRecommend = data.get("originalRecommendForAuction");
  const recommendForAuction = data.get("recommendForAuction") === "on";
  return {
    baseVersion: Number(data.get("baseVersion")),
    scores,
    ...(typeof comment === "string" && comment !== data.get("originalComment")
      ? { comment }
      : {}),
    ...(typeof originalRecommend === "string" &&
    recommendForAuction !== (originalRecommend === "true")
      ? { recommendForAuction }
      : {}),
  };
}
/** Apply a server response only to local fields the judge hasn't edited
 * since sending the patch. Keep conflicted fields until the judge chooses. */
export function mergedDraft(
  criteria: readonly ScoringCriterion[],
  current: Draft,
  sent: Draft,
  sheet: ScoreSheet,
  conflicts: readonly ScoreConflict[]
): Draft {
  const stored = draftFromSheet(criteria, sheet);
  const blocked = new Set(
    conflicts.flatMap((c) => (c.field === "score" ? [c.criterionId] : []))
  );
  return {
    scores: Object.fromEntries(
      criteria.map((c) => [
        c.id,
        current.scores[c.id] !== sent.scores[c.id] || blocked.has(c.id)
          ? (current.scores[c.id] ?? "")
          : (stored.scores[c.id] ?? ""),
      ])
    ),
    comment:
      current.comment !== sent.comment ||
      conflicts.some((c) => c.field === "comment")
        ? current.comment
        : stored.comment,
    recommendForAuction:
      current.recommendForAuction !== sent.recommendForAuction ||
      conflicts.some((c) => c.field === "recommendForAuction")
        ? current.recommendForAuction
        : stored.recommendForAuction,
  };
}
