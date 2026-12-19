import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { LOCALE } from "@/i18n/formats";
import { messages } from "@/i18n/messages";
import {
  EMPTY_SCORE_SHEET,
  type ScoreSheet,
  type ScoringCriterion,
} from "@/server/modules/judging/blind/domain/score-sheet";
import { scoringWorld } from "@/server/modules/judging/blind-testing";
import { createHarness } from "@/test/harness";
import { renderHtml } from "@/test/render";

import {
  mergedDraft,
  patchFromDraft,
  patchFromFormData,
  type Draft,
} from "./score-draft";
import { ScoreForm } from "./score-form";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const CRITERION = {
  id: "01938a00-0000-7000-8000-00000000c001",
  label: "Originality",
  description: "Fresh perspective",
  weight: 100,
  minScore: 0,
  maxScore: 10,
};
const CRITERIA: readonly ScoringCriterion[] = [CRITERION];

function buildNonJsFormData({
  baseVersion,
  originalComment = "",
  comment = originalComment,
  originalRecommendForAuction,
  checkboxSubmitted,
  criteria = [],
}: {
  baseVersion: number;
  originalComment?: string;
  comment?: string;
  originalRecommendForAuction?: "true" | "false";
  checkboxSubmitted?: string;
  criteria?: readonly { id: string; original: string; value: string }[];
}) {
  const data = new FormData();
  data.set("baseVersion", String(baseVersion));
  data.set("originalComment", originalComment);
  data.set("comment", comment);
  if (originalRecommendForAuction !== undefined) {
    data.set("originalRecommendForAuction", originalRecommendForAuction);
  }
  if (checkboxSubmitted !== undefined) {
    data.set("recommendForAuction", checkboxSubmitted);
  }
  for (const c of criteria) {
    data.set(`original:${c.id}`, c.original);
    data.set(`score:${c.id}`, c.value);
  }
  return data;
}

describe("non-JS progressive score form submission edge cases", () => {
  it("handles omitted unchecked checkbox, toggle on/off, two-tab disjoint merge, conflict, and locked-round rejection end-to-end", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const judge = h.as(w.judge);
    const otherJudge = h.as(w.otherJudge);
    const manager = h.as(w.manager);
    const input = { roundId: w.roundId, entryCode: w.code };

    const detail = await judge.getBlindEntry(input);
    if (!detail.ok) throw new Error(detail.error);

    // 1. Browser submits scores with checkbox UNCHECKED (field omitted from FormData, baseline "false").
    //    Patch must omit recommendForAuction so recommendForAuctionVersion remains 0.
    const initialPost = buildNonJsFormData({
      baseVersion: 0,
      originalRecommendForAuction: "false",
      criteria: detail.criteria.map((c) => ({
        id: c.id,
        original: "",
        value: "8",
      })),
    });
    const initialPatch = patchFromFormData(initialPost);
    expect("recommendForAuction" in initialPatch).toBe(false);
    expect(
      await judge.saveScoreSheet({ ...input, ...initialPatch })
    ).toMatchObject({
      ok: true,
      progress: "complete",
      sheet: {
        version: 1,
        recommendForAuction: { value: false, changedAtVersion: 0 },
      },
    });

    // 2. Non-JS toggle ON (checkbox sends "on", baseline "false").
    const toggleOnPost = buildNonJsFormData({
      baseVersion: 1,
      originalRecommendForAuction: "false",
      checkboxSubmitted: "on",
      criteria: detail.criteria.map((c) => ({
        id: c.id,
        original: "8",
        value: "8",
      })),
    });
    expect(
      await judge.saveScoreSheet({
        ...input,
        ...patchFromFormData(toggleOnPost),
      })
    ).toMatchObject({
      ok: true,
      changed: true,
      conflicts: [],
      sheet: {
        version: 2,
        recommendForAuction: { value: true, changedAtVersion: 2 },
      },
    });

    // 3. Non-JS toggle OFF (browser OMITS unchecked checkbox from FormData while baseline is "true").
    const toggleOffPost = buildNonJsFormData({
      baseVersion: 2,
      originalRecommendForAuction: "true",
      criteria: detail.criteria.map((c) => ({
        id: c.id,
        original: "8",
        value: "8",
      })),
    });
    const toggleOffPatch = patchFromFormData(toggleOffPost);
    expect(toggleOffPatch.recommendForAuction).toBe(false);
    expect(
      await judge.saveScoreSheet({ ...input, ...toggleOffPatch })
    ).toMatchObject({
      ok: true,
      changed: true,
      conflicts: [],
      sheet: {
        version: 3,
        recommendForAuction: { value: false, changedAtVersion: 3 },
      },
    });

    // 4. Two-tab non-JS disjoint merge: Tab B enables recommendForAuction at v0->v1 on otherCode;
    //    Tab A (rendered at v0 with unchecked baseline) posts ONLY a comment with checkbox omitted.
    //    Because patchFromFormData omits unchanged recommendForAuction, Tab A must NOT conflict or clear Tab B's flag.
    const otherInput = { roundId: w.roundId, entryCode: w.otherCode };
    expect(
      await otherJudge.saveScoreSheet({
        ...otherInput,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toMatchObject({
      ok: true,
      sheet: {
        version: 1,
        recommendForAuction: { value: true, changedAtVersion: 1 },
      },
    });
    const tabACommentOnly = buildNonJsFormData({
      baseVersion: 0,
      originalComment: "",
      comment: "Strong composition",
      originalRecommendForAuction: "false",
    });
    expect(
      await otherJudge.saveScoreSheet({
        ...otherInput,
        ...patchFromFormData(tabACommentOnly),
      })
    ).toMatchObject({
      ok: true,
      changed: true,
      conflicts: [],
      sheet: {
        version: 2,
        comment: { text: "Strong composition", changedAtVersion: 2 },
        recommendForAuction: { value: true, changedAtVersion: 1 },
      },
    });

    // 5. Two-tab non-JS conflict: Tab B turns flag off (v3), then stale Tab A (v0, baseline "false")
    //    submits checkbox "on" -> conflict reported, stored false preserved.
    expect(
      await otherJudge.saveScoreSheet({
        ...otherInput,
        baseVersion: 2,
        recommendForAuction: false,
      })
    ).toMatchObject({
      ok: true,
      sheet: {
        version: 3,
        recommendForAuction: { value: false, changedAtVersion: 3 },
      },
    });
    const staleTabAChecked = buildNonJsFormData({
      baseVersion: 0,
      originalRecommendForAuction: "false",
      checkboxSubmitted: "on",
    });
    expect(
      await otherJudge.saveScoreSheet({
        ...otherInput,
        ...patchFromFormData(staleTabAChecked),
      })
    ).toMatchObject({
      ok: true,
      changed: false,
      conflicts: [{ field: "recommendForAuction", current: false }],
      sheet: {
        version: 3,
        recommendForAuction: { value: false, changedAtVersion: 3 },
      },
    });

    // 6. Missing baseline or non-"on" checkbox payload never spuriously sets recommendForAuction: true.
    expect(
      patchFromFormData(
        buildNonJsFormData({
          baseVersion: 0,
          checkboxSubmitted: "on",
        })
      )
    ).toEqual({ baseVersion: 0, scores: {} });
    expect(
      patchFromFormData(
        buildNonJsFormData({
          baseVersion: 0,
          originalRecommendForAuction: "false",
          checkboxSubmitted: "false",
        })
      )
    ).toEqual({ baseVersion: 0, scores: {} });

    // 7. Complete otherEntry, lock round, and verify a crafted non-JS post toggling the checkbox is rejected.
    const otherDetail = await otherJudge.getBlindEntry(otherInput);
    if (!otherDetail.ok) throw new Error(otherDetail.error);
    expect(
      await otherJudge.saveScoreSheet({
        ...otherInput,
        baseVersion: otherDetail.sheet.version,
        scores: Object.fromEntries(otherDetail.criteria.map((c) => [c.id, 7])),
      })
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await manager.lockJudgingRound({ roundId: w.roundId })
    ).toMatchObject({ ok: true, mode: "complete" });

    const craftedLockedPost = buildNonJsFormData({
      baseVersion: 3,
      originalRecommendForAuction: "false",
      checkboxSubmitted: "on",
    });
    expect(
      await judge.saveScoreSheet({
        ...input,
        ...patchFromFormData(craftedLockedPost),
      })
    ).toEqual({ ok: false, error: "round_locked" });
  });
});

describe("<ScoreForm> locked and unlocked checkbox edge cases", () => {
  const renderForm = (sheet: ScoreSheet, locked: boolean) =>
    renderHtml(
      <NextIntlClientProvider
        locale={LOCALE}
        timeZone="Asia/Kolkata"
        messages={{ judgeScoring: messages.judgeScoring }}
      >
        <ScoreForm
          roundId="01938a00-0000-7000-8000-000000000010"
          entryCode="PAWS27-E-EDGE01"
          criteria={[CRITERION]}
          sheet={sheet}
          progress="complete"
          locked={locked}
          previousEntryCode={null}
          nextEntryCode={null}
          initialStatus={locked ? "locked" : "idle"}
        />
      </NextIntlClientProvider>
    );

  it("renders disabled unchecked checkbox, readonly inputs, and no submit button when locked with recommendForAuction=false", async () => {
    const html = await renderForm(EMPTY_SCORE_SHEET, true);

    expect(html).toContain(
      '<input type="hidden" name="originalRecommendForAuction" value="false"/>'
    );
    const checkbox = html.match(
      /<input\b[^>]*id="score-recommend-auction"[^>]*>/
    );
    expect(checkbox).not.toBeNull();
    expect(checkbox?.[0]).toContain("disabled");
    expect(checkbox?.[0]).not.toContain("checked");

    // No save/submit button when locked; score input and comment textarea are read-only.
    expect(html).not.toContain('type="submit"');
    const scoreInput = html.match(
      new RegExp(`<input\\b[^>]*id="score-${CRITERION.id}"[^>]*>`)
    );
    expect(scoreInput?.[0]).toMatch(/readonly/i);
    const commentBox = html.match(/<textarea\b[^>]*id="score-comment"[^>]*>/);
    expect(commentBox?.[0]).toMatch(/readonly/i);
  });

  it("renders enabled checked checkbox with baseline true and submit button when open with recommendForAuction=true", async () => {
    const recommended: ScoreSheet = {
      version: 2,
      scores: { [CRITERION.id]: { value: 9, changedAtVersion: 1 } },
      comment: { text: "", changedAtVersion: 0 },
      recommendForAuction: { value: true, changedAtVersion: 2 },
    };
    const html = await renderForm(recommended, false);

    expect(html).toContain(
      '<input type="hidden" name="originalRecommendForAuction" value="true"/>'
    );
    const checkbox = html.match(
      /<input\b[^>]*id="score-recommend-auction"[^>]*>/
    );
    expect(checkbox).not.toBeNull();
    expect(checkbox?.[0]).toContain("checked");
    expect(checkbox?.[0]).not.toContain("disabled");
    expect(html).toContain('type="submit"');
  });

  it("renders disabled checked checkbox with no submit button when locked with recommendForAuction=true", async () => {
    const recommended: ScoreSheet = {
      version: 2,
      scores: { [CRITERION.id]: { value: 9, changedAtVersion: 1 } },
      comment: { text: "", changedAtVersion: 0 },
      recommendForAuction: { value: true, changedAtVersion: 2 },
    };
    const html = await renderForm(recommended, true);

    const checkbox = html.match(
      /<input\b[^>]*id="score-recommend-auction"[^>]*>/
    );
    expect(checkbox?.[0]).toContain("checked");
    expect(checkbox?.[0]).toContain("disabled");
    expect(html).not.toContain('type="submit"');
  });
});

describe("score-draft in-flight and validation edge cases", () => {
  it("preserves a local recommendForAuction toggle made while a disjoint score save was in flight", () => {
    const sent: Draft = {
      scores: { [CRITERION.id]: "8" },
      comment: "",
      recommendForAuction: false,
    };
    const current: Draft = {
      scores: { [CRITERION.id]: "8" },
      comment: "",
      recommendForAuction: true,
    };
    const stored: ScoreSheet = {
      version: 1,
      scores: { [CRITERION.id]: { value: 8, changedAtVersion: 1 } },
      comment: { text: "", changedAtVersion: 0 },
      recommendForAuction: { value: false, changedAtVersion: 0 },
    };

    expect(mergedDraft(CRITERIA, current, sent, stored, [])).toEqual({
      scores: { [CRITERION.id]: "8" },
      comment: "",
      recommendForAuction: true,
    });
  });

  it("omits unchanged recommendForAuction and returns null when any score is invalid", () => {
    const validDraft: Draft = {
      scores: { [CRITERION.id]: "7" },
      comment: "",
      recommendForAuction: false,
    };
    const patch = patchFromDraft(CRITERIA, validDraft, EMPTY_SCORE_SHEET);
    expect(patch).toEqual({
      baseVersion: 0,
      scores: { [CRITERION.id]: 7 },
    });
    expect(patch && "recommendForAuction" in patch).toBe(false);

    for (const badScore of ["11", "7.5", "-1"]) {
      const invalidDraft: Draft = {
        scores: { [CRITERION.id]: badScore },
        comment: "",
        recommendForAuction: true,
      };
      expect(patchFromDraft(CRITERIA, invalidDraft, EMPTY_SCORE_SHEET)).toBe(
        null
      );
    }
  });
});
