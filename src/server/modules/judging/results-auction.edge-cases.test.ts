import { describe, expect, it } from "vitest";
import { createHarness, type Harness } from "@/test/harness";
import type { Actor } from "../../actor";
import { latestDocument } from "../consent/repository";
import { scoringWorld, withdrawJudgedEntry } from "./blind-testing";
import { signedInWith } from "./testing";

async function onboardJudge(
  h: Harness,
  staff: ReturnType<Harness["as"]>,
  roundId: string,
  entryIds: string[]
) {
  const user = await h.seed.member();
  await h.seed.grant(user, {
    role: "judge",
    scope: { type: "round", id: roundId },
  });
  const actor = await h.signIn(user);
  const api = h.as(actor);
  const conduct = await latestDocument(h.db, "judge_conduct");
  const confidentiality = await latestDocument(h.db, "judge_confidentiality");
  expect(
    await api.acceptJudgeTerms({
      roundId,
      conductDocumentId: conduct!.id,
      confidentialityDocumentId: confidentiality!.id,
    })
  ).toMatchObject({ ok: true });
  expect(
    await api.declareConflicts({ roundId, declaration: { none: true } })
  ).toMatchObject({ ok: true });
  if (entryIds.length) {
    expect(
      await staff.assignEntries({
        roundId,
        judgeUserId: user.id,
        entryIds,
      })
    ).toMatchObject({ ok: true, assigned: entryIds.length });
  }
  return { user, actor };
}

async function scoreAll(
  h: Harness,
  actor: Actor,
  roundId: string,
  entryCode: string,
  values: number[],
  recommendForAuction?: boolean
) {
  const api = h.as(actor);
  const detail = await api.getBlindEntry({ roundId, entryCode });
  if (!detail.ok) throw new Error(detail.error);
  return api.saveScoreSheet({
    roundId,
    entryCode,
    baseVersion: detail.sheet.version,
    scores: Object.fromEntries(
      detail.criteria.map((c, i) => [c.id, values[i]!])
    ),
    ...(recommendForAuction !== undefined ? { recommendForAuction } : {}),
  });
}

const staffAdmin = (h: Harness) =>
  signedInWith(h, { role: "staff_admin", scope: { type: "global" } });

describe("admin rankings auction recommendation edge cases", () => {
  it("never counts draft recommendForAuction: true (zero-score, partial, or cleared-after-complete) in open rankings or override-locked snapshots", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);
    const input = { roundId: w.roundId };

    // Assign w.judge to w.otherEntryId as well so w.otherEntryId has 2 assigned judges.
    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.judgeUser.id,
        entryIds: [w.otherEntryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    // Entry 1: draft with recommendForAuction: true and 0 scores -> remains unscored.
    expect(
      await h.as(w.judge).saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.code,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toMatchObject({ ok: true, progress: "in_progress" });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [],
      unscored: expect.arrayContaining([
        expect.objectContaining({ entryId: w.entryId }),
      ]),
      unscoredCount: 3,
    });

    // Entry 1: fill 3 of 4 criteria while keeping recommendForAuction: true -> still unscored.
    const detail1 = await h
      .as(w.judge)
      .getBlindEntry({ roundId: w.roundId, entryCode: w.code });
    if (!detail1.ok) throw new Error(detail1.error);
    expect(
      await h.as(w.judge).saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.code,
        baseVersion: detail1.sheet.version,
        scores: Object.fromEntries(
          detail1.criteria.slice(0, 3).map((c) => [c.id, 9])
        ),
      })
    ).toMatchObject({ ok: true, progress: "in_progress" });

    // Entry 2: Judge B completes with recommendForAuction: false; Judge A saves partial 3/4 + recommendForAuction: true.
    expect(
      await scoreAll(
        h,
        w.otherJudge,
        w.roundId,
        w.otherCode,
        [8, 8, 8, 8],
        false
      )
    ).toMatchObject({ ok: true, progress: "complete" });
    const detail2 = await h
      .as(w.judge)
      .getBlindEntry({ roundId: w.roundId, entryCode: w.otherCode });
    if (!detail2.ok) throw new Error(detail2.error);
    expect(
      await h.as(w.judge).saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.otherCode,
        baseVersion: 0,
        scores: Object.fromEntries(
          detail2.criteria.slice(0, 3).map((c) => [c.id, 9])
        ),
        recommendForAuction: true,
      })
    ).toMatchObject({ ok: true, progress: "in_progress" });

    // Open rankings count ONLY the completed sheet (0/1), ignoring both incomplete drafts.
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
      unscored: [{ entryId: w.entryId }],
      unscoredCount: 2,
    });

    // Completing Judge A's 4th criterion on Entry 2 immediately counts their recommendation (1/2).
    const fourthId = detail2.criteria[3]!.id;
    expect(
      await h.as(w.judge).saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.otherCode,
        baseVersion: 1,
        scores: { [fourthId]: 9 },
      })
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        {
          entryId: w.otherEntryId,
          sheetsCounted: 2,
          auctionRecommendations: 1,
        },
      ],
    });

    // Clearing that criterion back to null leaves completedAt & recommendForAuction: true in DB
    // but MUST immediately remove the sheet from both sheetsCounted and auctionRecommendations.
    expect(
      await h.as(w.judge).saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.otherCode,
        baseVersion: 2,
        scores: { [fourthId]: null },
      })
    ).toMatchObject({ ok: true, progress: "in_progress" });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
    });

    // Override-lock freezes the exact same exclusion: 0/1 on Entry 2, Entry 1 stays unscored.
    const adminApi = h.as(await staffAdmin(h));
    expect(
      await adminApi.lockJudgingRound({
        roundId: w.roundId,
        overrideReason: "Locking with incomplete draft sheets excluded",
      })
    ).toMatchObject({ ok: true, mode: "override", rankedCount: 1 });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      round: { status: "locked" },
      ranked: [
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
      unscored: [{ entryId: w.entryId }],
    });
  });

  it("aggregates mixed panels (2/3, 0/2 with toggled-back draft, and 3/3) accurately in both open and locked rounds", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);
    const input = { roundId: w.roundId };

    const third = await onboardJudge(h, staff, w.roundId, [w.entryId]);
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
        judgeUserId: w.judgeUser.id,
        entryIds: [w.otherEntryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    // Entry 1: 2 of 3 judges recommend (true, true, false).
    expect(
      await scoreAll(h, w.judge, w.roundId, w.code, [8, 8, 8, 8], true)
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(h, w.otherJudge, w.roundId, w.code, [8, 8, 8, 8], true)
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(h, third.actor, w.roundId, w.code, [8, 8, 8, 8], false)
    ).toMatchObject({ ok: true, progress: "complete" });

    // Entry 2: 0 of 2 judges recommend (one toggles true -> false before completing; one stays default false).
    expect(
      await h.as(w.judge).saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.otherCode,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toMatchObject({ ok: true, progress: "in_progress" });
    expect(
      await scoreAll(h, w.judge, w.roundId, w.otherCode, [7, 7, 7, 7], false)
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(h, w.otherJudge, w.roundId, w.otherCode, [7, 7, 7, 7])
    ).toMatchObject({ ok: true, progress: "complete" });

    // Open round: 2/3 and 0/2.
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      round: { status: "open" },
      ranked: [
        {
          entryId: w.entryId,
          sheetsCounted: 3,
          auctionRecommendations: 2,
        },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 2,
          auctionRecommendations: 0,
        },
      ],
    });

    // Lock the round and verify exact snapshot preservation (2/3 and 0/2).
    expect(await staff.lockJudgingRound(input)).toMatchObject({
      ok: true,
      mode: "complete",
      rankedCount: 2,
    });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      round: { status: "locked" },
      ranked: [
        {
          entryId: w.entryId,
          sheetsCounted: 3,
          auctionRecommendations: 2,
          suitableForAuction: false,
        },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 2,
          auctionRecommendations: 0,
          suitableForAuction: false,
        },
      ],
    });
  });

  it("handles unanimous 3/3 recommendations across open and locked rounds", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);
    const input = { roundId: w.roundId };

    const third = await onboardJudge(h, staff, w.roundId, [w.entryId]);
    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.otherJudgeUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    for (const actor of [w.judge, w.otherJudge, third.actor]) {
      expect(
        await scoreAll(h, actor, w.roundId, w.code, [9, 9, 9, 9], true)
      ).toMatchObject({ ok: true, progress: "complete" });
    }
    expect(
      await scoreAll(
        h,
        w.otherJudge,
        w.roundId,
        w.otherCode,
        [6, 6, 6, 6],
        false
      )
    ).toMatchObject({ ok: true, progress: "complete" });

    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        { entryId: w.entryId, sheetsCounted: 3, auctionRecommendations: 3 },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
    });

    expect(await staff.lockJudgingRound(input)).toMatchObject({
      ok: true,
      mode: "complete",
      rankedCount: 2,
    });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      round: { status: "locked" },
      ranked: [
        { entryId: w.entryId, sheetsCounted: 3, auctionRecommendations: 3 },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
    });
  });

  it("excludes recommendations from newly conflicted or revoked judges before lock and omits withdrawn entries after lock", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);
    const input = { roundId: w.roundId };

    const third = await onboardJudge(h, staff, w.roundId, [w.otherEntryId]);
    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.otherJudgeUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    // Entry 1: w.judge recommends (true), w.otherJudge does not (false) -> 1/2.
    expect(
      await scoreAll(h, w.judge, w.roundId, w.code, [8, 8, 8, 8], true)
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(h, w.otherJudge, w.roundId, w.code, [8, 8, 8, 8], false)
    ).toMatchObject({ ok: true, progress: "complete" });

    // Entry 2: third recommends (true), w.otherJudge does not (false) -> 1/2.
    expect(
      await scoreAll(h, third.actor, w.roundId, w.otherCode, [7, 7, 7, 7], true)
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(
        h,
        w.otherJudge,
        w.roundId,
        w.otherCode,
        [7, 7, 7, 7],
        false
      )
    ).toMatchObject({ ok: true, progress: "complete" });

    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        { entryId: w.entryId, sheetsCounted: 2, auctionRecommendations: 1 },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 2,
          auctionRecommendations: 1,
        },
      ],
    });

    // Live institution conflict arises for w.judge (score_sheet row still exists in DB).
    await h.seed.grant(w.judgeUser, {
      role: "institution_coordinator",
      scope: { type: "institution", id: w.school.institutionId },
    });
    // Staff flags a direct conflict for third judge on Entry 2 (deletes assignment + cascades sheet).
    expect(
      await staff.flagConflict({
        roundId: w.roundId,
        judgeUserId: third.user.id,
        entryId: w.otherEntryId,
        note: "Declared later connection",
      })
    ).toEqual({ ok: true });

    // Both excluded judges' recommendations must disappear immediately from open rankings.
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        { entryId: w.entryId, sheetsCounted: 1, auctionRecommendations: 0 },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
    });

    // Override-lock freezes the post-conflict counts (0/1 each).
    const adminApi = h.as(await staffAdmin(h));
    expect(
      await adminApi.lockJudgingRound({
        roundId: w.roundId,
        overrideReason: "Conflicted judge sheet excluded at lock",
      })
    ).toMatchObject({ ok: true, mode: "override", rankedCount: 2 });
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        { entryId: w.entryId, sheetsCounted: 1, auctionRecommendations: 0 },
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
    });

    // Participation withdrawal after lock removes the entry from locked rankings view.
    await withdrawJudgedEntry(h, w.entryId);
    expect(await staff.getRoundRankings(input)).toMatchObject({
      ok: true,
      ranked: [
        {
          entryId: w.otherEntryId,
          sheetsCounted: 1,
          auctionRecommendations: 0,
        },
      ],
    });
  });

  it("proves scoring math, criterion tie-breaks, and shared ranks are strictly invariant to recommendForAuction", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);
    const input = { roundId: w.roundId };

    // Assign w.judge to w.otherEntryId as well so Entry 2 can average 68 and 70 -> 69/1.
    expect(
      await staff.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.judgeUser.id,
        entryIds: [w.otherEntryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    // Entry 1: weighted 69/1 with higher first-criterion score (9), 0/1 recommended.
    expect(
      await scoreAll(h, w.judge, w.roundId, w.code, [9, 6, 6, 6], false)
    ).toMatchObject({ ok: true, progress: "complete" });
    // Entry 2: mean weighted 69/1 (68 and 70), lower first-criterion mean (7), 2/2 recommended.
    expect(
      await scoreAll(
        h,
        w.otherJudge,
        w.roundId,
        w.otherCode,
        [7, 7, 7, 6],
        true
      )
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(h, w.judge, w.roundId, w.otherCode, [7, 7, 7, 7], true)
    ).toMatchObject({ ok: true, progress: "complete" });

    const beforeFlip = await staff.getRoundRankings(input);
    if (!beforeFlip.ok) throw new Error(beforeFlip.error);

    const mathProjection = (rows: typeof beforeFlip.ranked) =>
      rows.map((r) => ({
        entryId: r.entryId,
        rank: r.rank,
        scoreNumerator: r.scoreNumerator,
        scoreDenominator: r.scoreDenominator,
        sheetsCounted: r.sheetsCounted,
        decidedBy: r.decidedBy,
      }));

    expect(beforeFlip.ranked).toMatchObject([
      {
        entryId: w.entryId,
        rank: 1,
        scoreNumerator: "69",
        scoreDenominator: "1",
        sheetsCounted: 1,
        decidedBy: null,
        auctionRecommendations: 0,
      },
      {
        entryId: w.otherEntryId,
        rank: 2,
        scoreNumerator: "69",
        scoreDenominator: "1",
        sheetsCounted: 2,
        auctionRecommendations: 2,
      },
    ]);
    expect(beforeFlip.ranked[1]?.decidedBy).toMatchObject({
      criterionId: expect.any(String),
    });

    // Flip recommendForAuction on EVERY sheet without changing a single criterion score.
    const flip = async (actor: Actor, entryCode: string, next: boolean) => {
      const api = h.as(actor);
      const detail = await api.getBlindEntry({ roundId: w.roundId, entryCode });
      if (!detail.ok) throw new Error(detail.error);
      expect(
        await api.saveScoreSheet({
          roundId: w.roundId,
          entryCode,
          baseVersion: detail.sheet.version,
          recommendForAuction: next,
        })
      ).toMatchObject({ ok: true, changed: true, progress: "complete" });
    };
    await flip(w.judge, w.code, true);
    await flip(w.otherJudge, w.otherCode, false);
    await flip(w.judge, w.otherCode, false);

    const afterFlip = await staff.getRoundRankings(input);
    if (!afterFlip.ok) throw new Error(afterFlip.error);
    expect(mathProjection(afterFlip.ranked)).toEqual(
      mathProjection(beforeFlip.ranked)
    );
    expect(
      afterFlip.ranked.map((r) => ({
        entryId: r.entryId,
        auctionRecommendations: r.auctionRecommendations,
      }))
    ).toEqual([
      { entryId: w.entryId, auctionRecommendations: 1 },
      { entryId: w.otherEntryId, auctionRecommendations: 0 },
    ]);

    // Exact shared tie: identical scores on both entries, but Entry 1 has 1/1 recommended and Entry 2 has 0/2.
    // recommendForAuction must NEVER break a shared rank.
    expect(
      await scoreAll(
        h,
        w.otherJudge,
        w.roundId,
        w.otherCode,
        [9, 6, 6, 6],
        false
      )
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await scoreAll(h, w.judge, w.roundId, w.otherCode, [9, 6, 6, 6], false)
    ).toMatchObject({ ok: true, progress: "complete" });

    const shared = await staff.getRoundRankings(input);
    if (!shared.ok) throw new Error(shared.error);
    expect(shared.ranked).toHaveLength(2);
    expect(shared.ranked[0]!.rank).toBe(1);
    expect(shared.ranked[1]!.rank).toBe(1);
    expect(shared.ranked[1]!.decidedBy).toBe("shared");
    expect(shared.ranked[0]!.scoreNumerator).toBe("69");
    expect(shared.ranked[1]!.scoreNumerator).toBe("69");
    expect(
      Object.fromEntries(
        shared.ranked.map((r) => [r.entryId, r.auctionRecommendations])
      )
    ).toEqual({
      [w.entryId]: 1,
      [w.otherEntryId]: 0,
    });
  });
});
