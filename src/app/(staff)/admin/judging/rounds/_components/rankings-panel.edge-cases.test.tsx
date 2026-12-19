import { describe, expect, it, vi } from "vitest";

import { latestDocument } from "@/server/modules/consent/repository";
import { scoringWorld } from "@/server/modules/judging/blind-testing";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { RankingsPanel } from "./rankings-panel";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("<RankingsPanel> mixed judge panels and suitableForAuction independence", () => {
  it("renders 2/3 and 0/2 judge recommendation counts across open and locked views without coupling suitableForAuction", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);

    // Onboard a third judge so Entry 1 has a 3-judge panel (2/3) and Entry 2 has a 2-judge panel (0/2).
    const thirdUser = await h.seed.member();
    await h.seed.grant(thirdUser, {
      role: "judge",
      scope: { type: "round", id: w.roundId },
    });
    const thirdActor = await h.signIn(thirdUser);
    const thirdJudge = h.as(thirdActor);
    const conduct = await latestDocument(h.db, "judge_conduct");
    const confidentiality = await latestDocument(h.db, "judge_confidentiality");
    expect(
      await thirdJudge.acceptJudgeTerms({
        roundId: w.roundId,
        conductDocumentId: conduct!.id,
        confidentialityDocumentId: confidentiality!.id,
      })
    ).toMatchObject({ ok: true });
    expect(
      await thirdJudge.declareConflicts({
        roundId: w.roundId,
        declaration: { none: true },
      })
    ).toMatchObject({ ok: true });

    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.otherJudgeUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });
    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: thirdUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });
    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.judgeUser.id,
        entryIds: [w.otherEntryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    const scoreEntry = async (
      actor: typeof w.judge,
      entryCode: string,
      value: number,
      recommendForAuction: boolean
    ) => {
      const api = h.as(actor);
      const detail = await api.getBlindEntry({ roundId: w.roundId, entryCode });
      if (!detail.ok) throw new Error(detail.error);
      expect(
        await api.saveScoreSheet({
          roundId: w.roundId,
          entryCode,
          baseVersion: detail.sheet.version,
          scores: Object.fromEntries(detail.criteria.map((c) => [c.id, value])),
          recommendForAuction,
        })
      ).toMatchObject({ ok: true, progress: "complete" });
    };

    // Entry 1: 2/3 recommended; Entry 2: 0/2 recommended.
    await scoreEntry(w.judge, w.code, 9, true);
    await scoreEntry(w.otherJudge, w.code, 9, true);
    await scoreEntry(thirdActor, w.code, 9, false);
    await scoreEntry(w.judge, w.otherCode, 7, false);
    await scoreEntry(w.otherJudge, w.otherCode, 7, false);

    // Open round: shows plural counts for both 2/3 and 0/2, without staff suitableForAuction inputs yet.
    const openHtml = await renderHtml(
      <RankingsPanel
        api={staff}
        roundId={w.roundId}
        mayManage
        mayOverride={false}
      />
    );
    const openText = visibleText(openHtml);
    expect(openText).toContain("2/3 judges recommended for charity auction");
    expect(openText).toContain("0/2 judges recommended for charity auction");
    expect(openHtml).not.toContain('name="suitableForAuction"');

    // Lock the round and set suitableForAuction opposite to judge signals:
    // Entry 1 (2/3 recommended) stays suitableForAuction=false; Entry 2 (0/2 recommended) becomes suitableForAuction=true.
    expect(await staff.lockJudgingRound({ roundId: w.roundId })).toMatchObject({
      ok: true,
    });
    expect(
      await staff.tagRoundOutcomes({
        roundId: w.roundId,
        tags: [
          {
            entryId: w.entryId,
            outcome: "winner",
            awardPosition: 1,
            suitableForAuction: false,
          },
          {
            entryId: w.otherEntryId,
            outcome: "runner_up",
            awardPosition: 2,
            suitableForAuction: true,
          },
        ],
      })
    ).toEqual({ ok: true, changed: 1 });

    // Locked manager view: each entry form shows its own judge count and independent suitableForAuction state.
    const lockedManageHtml = await renderHtml(
      <RankingsPanel
        api={staff}
        roundId={w.roundId}
        mayManage
        mayOverride={false}
      />
    );
    const forms = lockedManageHtml.match(/<form\b[\s\S]*?<\/form>/g) ?? [];
    const entry1Form = forms.find((f) => f.includes(w.entryId));
    const entry2Form = forms.find((f) => f.includes(w.otherEntryId));
    expect(entry1Form).toBeDefined();
    expect(entry2Form).toBeDefined();

    expect(visibleText(entry1Form!)).toContain(
      "2/3 judges recommended for charity auction"
    );
    const entry1Checkbox = entry1Form!.match(
      /<input\b[^>]*name="suitableForAuction"[^>]*>/
    );
    expect(entry1Checkbox?.[0]).not.toContain("checked");

    expect(visibleText(entry2Form!)).toContain(
      "0/2 judges recommended for charity auction"
    );
    const entry2Checkbox = entry2Form!.match(
      /<input\b[^>]*name="suitableForAuction"[^>]*>/
    );
    expect(entry2Checkbox?.[0]).toContain("checked");

    // Locked read-only view: shows both counts without rendering tag forms.
    const lockedReadOnlyHtml = await renderHtml(
      <RankingsPanel
        api={staff}
        roundId={w.roundId}
        mayManage={false}
        mayOverride={false}
      />
    );
    const readOnlyText = visibleText(lockedReadOnlyHtml);
    expect(readOnlyText).toContain(
      "2/3 judges recommended for charity auction"
    );
    expect(readOnlyText).toContain(
      "0/2 judges recommended for charity auction"
    );
    expect(readOnlyText).toContain("Suitable for auction");
    expect(lockedReadOnlyHtml).not.toContain('name="suitableForAuction"');
  });
});
