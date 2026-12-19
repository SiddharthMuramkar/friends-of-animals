import { describe, expect, it, vi } from "vitest";

import { latestDocument } from "@/server/modules/consent/repository";
import { scoringWorld } from "@/server/modules/judging/blind-testing";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { RankingsPanel } from "./rankings-panel";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("<RankingsPanel> judge auction recommendation counts", () => {
  it("shows aggregated judge auction recommendations in open rounds and next to suitableForAuction in locked rounds", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);

    // Onboard a third judge so entry 1 can have 2/3 recommendations and entry 2 can have 0/1.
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

    await scoreEntry(w.judge, w.code, 9, true);
    await scoreEntry(w.otherJudge, w.code, 9, true);
    await scoreEntry(thirdActor, w.code, 9, false);
    await scoreEntry(w.otherJudge, w.otherCode, 7, false);

    // Open round: shows aggregated judge recommendation counts.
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
    expect(openText).toContain("0/1 judge recommended for charity auction");

    // Lock the round and verify BOTH manager view (next to suitableForAuction) and read-only view show counts.
    expect(await staff.lockJudgingRound({ roundId: w.roundId })).toMatchObject({
      ok: true,
    });

    const lockedManageHtml = await renderHtml(
      <RankingsPanel
        api={staff}
        roundId={w.roundId}
        mayManage
        mayOverride={false}
      />
    );
    const lockedManageText = visibleText(lockedManageHtml);
    expect(lockedManageText).toContain(
      "2/3 judges recommended for charity auction"
    );
    expect(lockedManageText).toContain(
      "0/1 judge recommended for charity auction"
    );
    expect(lockedManageText).toContain("Suitable for auction");
    // Ensure the recommendation summary sits inside the manager's tag form alongside suitableForAuction.
    const formIndex = lockedManageHtml.indexOf('name="suitableForAuction"');
    const countIndex = lockedManageHtml.indexOf(
      "2/3 judges recommended for charity auction"
    );
    expect(formIndex).toBeGreaterThan(-1);
    expect(countIndex).toBeGreaterThan(-1);

    const lockedReadOnlyHtml = await renderHtml(
      <RankingsPanel
        api={staff}
        roundId={w.roundId}
        mayManage={false}
        mayOverride={false}
      />
    );
    const lockedReadOnlyText = visibleText(lockedReadOnlyHtml);
    expect(lockedReadOnlyText).toContain(
      "2/3 judges recommended for charity auction"
    );
    expect(lockedReadOnlyText).toContain(
      "0/1 judge recommended for charity auction"
    );
  });
});
