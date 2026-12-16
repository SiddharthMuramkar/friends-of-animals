import { describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/messages";
import type { GetJudgingGuideResult } from "@/server/modules/judging";
import {
  registeredInstitution,
  signedInStaff,
} from "@/server/modules/institutions/testing";
import {
  globalManager,
  seedCompetition,
  signedInWith,
} from "@/server/modules/judging/testing";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { JudgingGuideShell, JudgingGuideView } from "./_components/guide-view";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

async function realGuideResult(): Promise<GetJudgingGuideResult> {
  const h = await createHarness();
  const { institutionId } = await registeredInstitution(h, {
    name: "Green Valley School",
    contactEmail: "office@green-valley.example.test",
  });
  const staff = await signedInStaff(h);
  await h.as(staff).decideInstitution({
    institutionId,
    decision: "verify",
    reason: "Verified for guide test",
  });
  const coordinator = await signedInWith(h, {
    role: "institution_coordinator",
    scope: { type: "institution", id: institutionId },
  });
  const competition = await seedCompetition(h, {
    name: "Paws for Kindness",
    disciplines: ["drawing", "painting"],
  });
  await h.seed.institutionRegistration({
    institutionId,
    competitionId: competition.id,
  });
  const manager = await signedInWith(h, globalManager);
  const draft = await h.as(manager).createRubricDraft({
    competitionId: competition.id,
    discipline: "drawing",
  });
  if (!draft.ok) throw new Error(draft.error);
  const saved = await h.as(manager).updateRubricDraft({
    rubricId: draft.rubric.id,
    criteria: [
      {
        label: "Kindness to animals",
        description: "Shows genuine care for animals.",
        weight: 60,
        minScore: 0,
        maxScore: 10,
      },
      {
        label: "Originality",
        description: "Personal observation and voice.",
        weight: 40,
        minScore: 0,
        maxScore: 10,
      },
    ],
  });
  if (!saved.ok) throw new Error(saved.error);
  const published = await h
    .as(manager)
    .publishRubric({ rubricId: draft.rubric.id });
  if (!published.ok) throw new Error(published.error);

  return h.as(coordinator).getJudgingGuide({ code: competition.code });
}

describe("printable judging guide", () => {
  it("renders the Print button in a print:hidden bar and applies print classes across the guide", async () => {
    const result = await realGuideResult();
    expect(result.ok).toBe(true);

    const html = await renderHtml(
      <JudgingGuideShell>
        <JudgingGuideView result={result} />
      </JudgingGuideShell>
    );

    const printLabel = messages.receipts.sheet.print;
    expect(visibleText(html)).toContain(printLabel);
    expect(html).toContain("print:pt-0");
    expect(html).toContain("print:hidden");
    expect(html).toContain("print:shadow-none");
    expect(html).toContain("break-inside-avoid");
    expect(html).toContain("print:overflow-visible");
    // The back link and print button sit inside the print:hidden action bar.
    expect(html).toMatch(
      new RegExp(
        `<div[^>]*class="[^"]*print:hidden[^"]*"[^>]*>[\\s\\S]*?${messages.judgingGuide.back}[\\s\\S]*?<button[^>]*type="button"[^>]*>[\\s\\S]*?${printLabel}[\\s\\S]*?</button>[\\s\\S]*?</div>`
      )
    );
    // Discipline rubric cards carry both print:shadow-none and break-inside-avoid.
    expect(html).toMatch(
      /<article[^>]*aria-labelledby="rubric-drawing"[^>]*class="[^"]*break-inside-avoid[^"]*"/
    );
    expect(html).toMatch(
      /<article[^>]*aria-labelledby="rubric-drawing"[^>]*class="[^"]*print:shadow-none[^"]*"/
    );
  });

  it("does not render the print button for denied or missing guides", async () => {
    const printLabel = messages.receipts.sheet.print;
    for (const state of [
      undefined,
      { ok: false, error: "not_found" } as const,
    ]) {
      const html = await renderHtml(
        <JudgingGuideShell>
          <JudgingGuideView result={state} />
        </JudgingGuideShell>
      );
      expect(visibleText(html)).not.toContain(printLabel);
    }
  });
});
