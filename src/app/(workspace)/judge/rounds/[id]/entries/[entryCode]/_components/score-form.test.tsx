import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { LOCALE } from "@/i18n/formats";
import { messages } from "@/i18n/messages";
import {
  EMPTY_SCORE_SHEET,
  type ScoreSheet,
  type ScoringCriterion,
} from "@/server/modules/judging/blind/domain/score-sheet";
import { renderHtml, visibleText } from "@/test/render";

import {
  dirty,
  draftFromSheet,
  mergedDraft,
  patchFromDraft,
  patchFromFormData,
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

describe("score-draft helpers for recommendForAuction", () => {
  it("tracks draft state, dirty detection, patch generation, and conflict merge", () => {
    const initial = draftFromSheet(CRITERIA, EMPTY_SCORE_SHEET);
    expect(initial).toEqual({
      scores: { [CRITERION.id]: "" },
      comment: "",
      recommendForAuction: false,
    });
    expect(dirty(initial, initial)).toBe(false);

    const toggled = { ...initial, recommendForAuction: true };
    expect(dirty(toggled, initial)).toBe(true);
    expect(patchFromDraft(CRITERIA, toggled, EMPTY_SCORE_SHEET)).toEqual({
      baseVersion: 0,
      scores: {},
      recommendForAuction: true,
    });

    const stored: ScoreSheet = {
      version: 2,
      scores: { [CRITERION.id]: { value: 8, changedAtVersion: 2 } },
      comment: { text: "", changedAtVersion: 0 },
      recommendForAuction: { value: false, changedAtVersion: 1 },
    };
    // When conflicted on recommendForAuction, keep the judge's local toggle until resolved.
    expect(
      mergedDraft(CRITERIA, toggled, toggled, stored, [
        { field: "recommendForAuction", current: false },
      ])
    ).toEqual({
      scores: { [CRITERION.id]: "8" },
      comment: "",
      recommendForAuction: true,
    });
    // Without a conflict, adopt the stored value for untouched fields.
    expect(mergedDraft(CRITERIA, initial, initial, stored, [])).toEqual({
      scores: { [CRITERION.id]: "8" },
      comment: "",
      recommendForAuction: false,
    });
  });

  it("parses progressive non-JS FormData patches accurately for checked, unchecked, and unchanged states", () => {
    const unchangedOff = new FormData();
    unchangedOff.set("baseVersion", "0");
    unchangedOff.set("originalComment", "");
    unchangedOff.set("comment", "");
    unchangedOff.set("originalRecommendForAuction", "false");
    expect(patchFromFormData(unchangedOff)).toEqual({
      baseVersion: 0,
      scores: {},
    });

    const turnedOn = new FormData();
    turnedOn.set("baseVersion", "1");
    turnedOn.set("originalComment", "");
    turnedOn.set("comment", "");
    turnedOn.set("originalRecommendForAuction", "false");
    turnedOn.set("recommendForAuction", "on");
    expect(patchFromFormData(turnedOn)).toEqual({
      baseVersion: 1,
      scores: {},
      recommendForAuction: true,
    });

    const unchangedOn = new FormData();
    unchangedOn.set("baseVersion", "2");
    unchangedOn.set("originalComment", "");
    unchangedOn.set("comment", "");
    unchangedOn.set("originalRecommendForAuction", "true");
    unchangedOn.set("recommendForAuction", "on");
    expect(patchFromFormData(unchangedOn)).toEqual({
      baseVersion: 2,
      scores: {},
    });

    const turnedOff = new FormData();
    turnedOff.set("baseVersion", "2");
    turnedOff.set("originalComment", "");
    turnedOff.set("comment", "");
    turnedOff.set("originalRecommendForAuction", "true");
    expect(patchFromFormData(turnedOff)).toEqual({
      baseVersion: 2,
      scores: {},
      recommendForAuction: false,
    });
  });
});

describe("<ScoreForm> charity auction recommendation checkbox", () => {
  const renderForm = (sheet: ScoreSheet, locked: boolean) =>
    renderHtml(
      <NextIntlClientProvider
        locale={LOCALE}
        timeZone="Asia/Kolkata"
        messages={{ judgeScoring: messages.judgeScoring }}
      >
        <ScoreForm
          roundId="01938a00-0000-7000-8000-000000000010"
          entryCode="PAWS27-E-TEST01"
          criteria={[CRITERION]}
          sheet={sheet}
          progress="not_started"
          locked={locked}
          previousEntryCode={null}
          nextEntryCode={null}
          initialStatus="idle"
        />
      </NextIntlClientProvider>
    );

  it("renders an accessible unchecked checkbox with >= 44px touch target and hidden baseline when open", async () => {
    const html = await renderForm(EMPTY_SCORE_SHEET, false);
    const text = visibleText(html);

    expect(text).toContain("Recommend for charity auction");
    expect(text).toContain("Does not affect the score or ranking.");
    expect(html).toContain(
      '<input type="hidden" name="originalRecommendForAuction" value="false"/>'
    );

    const labelMatch = html.match(
      /<label\b[^>]*for="score-recommend-auction"[^>]*>/
    );
    expect(labelMatch?.[0]).toContain("min-h-12");

    const inputMatch = html.match(
      /<input\b[^>]*id="score-recommend-auction"[^>]*>/
    );
    expect(inputMatch).not.toBeNull();
    expect(inputMatch?.[0]).toContain('type="checkbox"');
    expect(inputMatch?.[0]).toContain('name="recommendForAuction"');
    expect(inputMatch?.[0]).toContain(
      'aria-describedby="score-recommend-auction-help"'
    );
    expect(inputMatch?.[0]).not.toContain("checked");
    expect(inputMatch?.[0]).not.toContain("disabled");
  });

  it("renders checked and disabled when the round is locked", async () => {
    const recommended: ScoreSheet = {
      version: 1,
      scores: { [CRITERION.id]: { value: 9, changedAtVersion: 1 } },
      comment: { text: "", changedAtVersion: 0 },
      recommendForAuction: { value: true, changedAtVersion: 1 },
    };
    const html = await renderForm(recommended, true);

    expect(html).toContain(
      '<input type="hidden" name="originalRecommendForAuction" value="true"/>'
    );
    const inputMatch = html.match(
      /<input\b[^>]*id="score-recommend-auction"[^>]*>/
    );
    expect(inputMatch).not.toBeNull();
    expect(inputMatch?.[0]).toContain("checked");
    expect(inputMatch?.[0]).toContain("disabled");
  });
});
