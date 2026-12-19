import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createHarness } from "@/test/harness";
import { auditLog, scoreSheet } from "../../../db/schema";
import { identifiableWork, scoringWorld } from "../blind-testing";
import { signedInWith } from "../testing";

describe("recommendForAuction blind scoring edge cases", () => {
  it("tracks draft true -> false toggle, completion, criterion clear, audit trail, and lock immutability", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const judge = h.as(w.judge);
    const otherJudge = h.as(w.otherJudge);
    const manager = h.as(w.manager);
    const input = { roundId: w.roundId, entryCode: w.code };

    // Starts not_started with default false at version 0.
    const initial = await judge.getBlindEntry(input);
    if (!initial.ok) throw new Error(initial.error);
    expect(initial.progress).toBe("not_started");
    expect(initial.sheet.version).toBe(0);
    expect(initial.sheet.recommendForAuction).toEqual({
      value: false,
      changedAtVersion: 0,
    });

    // Draft save toggling recommendForAuction -> true moves progress to in_progress without auditing.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toMatchObject({
      ok: true,
      changed: true,
      conflicts: [],
      progress: "in_progress",
      sheet: {
        version: 1,
        recommendForAuction: { value: true, changedAtVersion: 1 },
      },
    });
    expect(await judge.listMyAssignments({ roundId: w.roundId })).toMatchObject(
      {
        ok: true,
        entries: [{ entryCode: w.code, progress: "in_progress" }],
      }
    );

    const [draftRow] = await h.db
      .select()
      .from(scoreSheet)
      .where(eq(scoreSheet.judgeUserId, w.judgeUser.id));
    expect(draftRow).toMatchObject({
      complete: false,
      completedAt: null,
      recommendForAuction: true,
      recommendForAuctionVersion: 1,
    });
    expect(
      await h.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, draftRow!.id))
    ).toEqual([]);

    // Toggling back to false in draft returns progress to not_started and bumps changedAtVersion.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 1,
        recommendForAuction: false,
      })
    ).toMatchObject({
      ok: true,
      changed: true,
      conflicts: [],
      progress: "not_started",
      sheet: {
        version: 2,
        recommendForAuction: { value: false, changedAtVersion: 2 },
      },
    });
    expect(await judge.listMyAssignments({ roundId: w.roundId })).toMatchObject(
      {
        ok: true,
        entries: [{ entryCode: w.code, progress: "not_started" }],
      }
    );
    expect(
      await h.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, draftRow!.id))
    ).toEqual([]);

    // Stale windows from version 0 or version 1 cannot silently re-enable recommendForAuction.
    for (const staleBase of [0, 1]) {
      expect(
        await judge.saveScoreSheet({
          ...input,
          baseVersion: staleBase,
          recommendForAuction: true,
        })
      ).toMatchObject({
        ok: true,
        changed: false,
        conflicts: [{ field: "recommendForAuction", current: false }],
        progress: "not_started",
        sheet: {
          version: 2,
          recommendForAuction: { value: false, changedAtVersion: 2 },
        },
      });
    }

    // Completing all criteria without sending recommendForAuction preserves false and writes completed audit.
    const allScores = Object.fromEntries(
      initial.criteria.map((c) => [c.id, 8])
    );
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 2,
        scores: allScores,
      })
    ).toMatchObject({
      ok: true,
      changed: true,
      conflicts: [],
      progress: "complete",
      sheet: {
        version: 3,
        recommendForAuction: { value: false, changedAtVersion: 2 },
      },
    });

    // Enable recommendForAuction after completion, clear one criterion (sheet becomes incomplete), then re-complete.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 3,
        recommendForAuction: true,
      })
    ).toMatchObject({
      ok: true,
      progress: "complete",
      sheet: {
        version: 4,
        recommendForAuction: { value: true, changedAtVersion: 4 },
      },
    });

    const firstCriterionId = initial.criteria[0]!.id;
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 4,
        scores: { [firstCriterionId]: null },
      })
    ).toMatchObject({
      ok: true,
      progress: "in_progress",
      sheet: {
        version: 5,
        recommendForAuction: { value: true, changedAtVersion: 4 },
      },
    });
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 5,
        scores: { [firstCriterionId]: 8 },
      })
    ).toMatchObject({
      ok: true,
      progress: "complete",
      sheet: {
        version: 6,
        recommendForAuction: { value: true, changedAtVersion: 4 },
      },
    });

    // Toggle back to false before locking so final locked state is false.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 6,
        recommendForAuction: false,
      })
    ).toMatchObject({
      ok: true,
      progress: "complete",
      sheet: {
        version: 7,
        recommendForAuction: { value: false, changedAtVersion: 7 },
      },
    });

    const audits = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, draftRow!.id));
    expect(audits).toMatchObject([
      {
        action: "score_sheet.completed",
        before: { complete: false, recommendForAuction: false },
        after: { complete: true, recommendForAuction: false },
      },
      {
        action: "score_sheet.changed",
        before: { complete: true, recommendForAuction: false },
        after: { complete: true, recommendForAuction: true },
      },
      {
        action: "score_sheet.changed",
        before: { complete: true, recommendForAuction: true },
        after: { complete: false, recommendForAuction: true },
      },
      {
        action: "score_sheet.changed",
        before: { complete: false, recommendForAuction: true },
        after: { complete: true, recommendForAuction: true },
      },
      {
        action: "score_sheet.changed",
        before: { complete: true, recommendForAuction: true },
        after: { complete: true, recommendForAuction: false },
      },
    ]);

    // Complete the other judge's entry and lock the round cleanly.
    const otherDetail = await otherJudge.getBlindEntry({
      roundId: w.roundId,
      entryCode: w.otherCode,
    });
    if (!otherDetail.ok) throw new Error(otherDetail.error);
    expect(
      await otherJudge.saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.otherCode,
        baseVersion: 0,
        scores: Object.fromEntries(otherDetail.criteria.map((c) => [c.id, 7])),
      })
    ).toMatchObject({ ok: true, progress: "complete" });
    expect(
      await manager.lockJudgingRound({ roundId: w.roundId })
    ).toMatchObject({ ok: true, mode: "complete", rankedCount: 2 });

    // After lock, both mutating and no-op recommendForAuction saves are rejected.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 7,
        recommendForAuction: true,
      })
    ).toEqual({ ok: false, error: "round_locked" });
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 7,
        recommendForAuction: false,
      })
    ).toEqual({ ok: false, error: "round_locked" });

    // Sheet remains readable after lock with exact final state.
    expect(await judge.getBlindEntry(input)).toMatchObject({
      ok: true,
      round: { status: "locked" },
      progress: "complete",
      sheet: {
        version: 7,
        recommendForAuction: { value: false, changedAtVersion: 7 },
      },
    });
  });

  it("refuses recommendForAuction saves from unauthorized actors and in draft or cancelled rounds", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const manager = h.as(w.manager);
    const input = { roundId: w.roundId, entryCode: w.code };

    expect(
      await h.as(w.newJudge).saveScoreSheet({
        ...input,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toEqual({ ok: false, error: "not_onboarded" });

    for (const actor of [w.outsider, w.manager, w.otherJudge, h.visitor()]) {
      expect(
        await h.as(actor).saveScoreSheet({
          ...input,
          baseVersion: 0,
          recommendForAuction: true,
        })
      ).toEqual({ ok: false, error: "entry_not_found" });
    }

    // Create a separate draft round, assign a judge, and verify saves fail while draft and after cancellation.
    const created = await manager.createJudgingRound({
      competitionId: w.school.competition.id,
      name: "Unopened auction round",
      judgesPhysical: false,
    });
    if (!created.ok) throw new Error(created.error);
    const draftRoundId = created.roundId;
    expect(
      await manager.admitToPool({
        roundId: draftRoundId,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, admitted: 1 });

    const draftJudgeActor = await signedInWith(h, {
      role: "judge",
      scope: { type: "round", id: draftRoundId },
    });
    expect(
      await h.as(draftJudgeActor).saveScoreSheet({
        roundId: draftRoundId,
        entryCode: w.code,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toEqual({ ok: false, error: "entry_not_found" });

    expect(
      await manager.cancelJudgingRound({
        roundId: draftRoundId,
        reason: "Testing cancellation refusal",
      })
    ).toMatchObject({ ok: true });

    expect(
      await h.as(draftJudgeActor).saveScoreSheet({
        roundId: draftRoundId,
        entryCode: w.code,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toEqual({ ok: false, error: "entry_not_found" });
  });

  it("keeps Judge A's recommendForAuction and entrant PII completely hidden from Judge B across open and locked rounds", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const privateValues = await identifiableWork(h, w);
    const manager = h.as(w.manager);
    const judgeA = h.as(w.judge);
    const judgeB = h.as(w.otherJudge);
    const input = { roundId: w.roundId, entryCode: w.code };

    // Assign Judge B to the same entry as Judge A.
    expect(
      await manager.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.otherJudgeUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    // Judge A marks recommendForAuction: true, adds a distinctive comment, and completes all scores.
    const detailA = await judgeA.getBlindEntry(input);
    if (!detailA.ok) throw new Error(detailA.error);
    const privateJudgeComment = "Judge A exclusive auction recommendation note";
    expect(
      await judgeA.saveScoreSheet({
        ...input,
        baseVersion: 0,
        scores: Object.fromEntries(detailA.criteria.map((c) => [c.id, 9])),
        comment: privateJudgeComment,
        recommendForAuction: true,
      })
    ).toMatchObject({ ok: true, progress: "complete" });

    const assertBlindBoundary = (
      payload: unknown,
      forbiddenStrings: readonly string[]
    ) => {
      const serialized = JSON.stringify(payload);
      for (const secret of forbiddenStrings.filter(Boolean)) {
        expect(serialized).not.toContain(secret);
      }
      expect(serialized).not.toContain("auctionRecommendations");
      expect(serialized).not.toContain("suitableForAuction");
    };

    // Open round: Judge B's blind queue and score sheet never leak Judge A's flag, comment, user id, or entrant PII.
    const queueBOpen = await judgeB.listMyAssignments({ roundId: w.roundId });
    expect(queueBOpen).toMatchObject({
      ok: true,
      entries: expect.arrayContaining([
        expect.objectContaining({
          entryCode: w.code,
          progress: "not_started",
        }),
      ]),
    });
    assertBlindBoundary(queueBOpen, [
      ...privateValues,
      w.judgeUser.id,
      privateJudgeComment,
      "recommendForAuction",
    ]);

    const detailBOpen = await judgeB.getBlindEntry(input);
    if (!detailBOpen.ok) throw new Error(detailBOpen.error);
    expect(detailBOpen.progress).toBe("not_started");
    expect(detailBOpen.sheet.recommendForAuction).toEqual({
      value: false,
      changedAtVersion: 0,
    });
    assertBlindBoundary(detailBOpen, [
      ...privateValues,
      w.judgeUser.id,
      privateJudgeComment,
    ]);

    // Judge B completes both entries without recommending for auction.
    expect(
      await judgeB.saveScoreSheet({
        ...input,
        baseVersion: 0,
        scores: Object.fromEntries(detailBOpen.criteria.map((c) => [c.id, 8])),
        recommendForAuction: false,
      })
    ).toMatchObject({ ok: true, progress: "complete" });

    const otherB = await judgeB.getBlindEntry({
      roundId: w.roundId,
      entryCode: w.otherCode,
    });
    if (!otherB.ok) throw new Error(otherB.error);
    expect(
      await judgeB.saveScoreSheet({
        roundId: w.roundId,
        entryCode: w.otherCode,
        baseVersion: 0,
        scores: Object.fromEntries(otherB.criteria.map((c) => [c.id, 6])),
        recommendForAuction: false,
      })
    ).toMatchObject({ ok: true, progress: "complete" });

    // Lock the round and let staff tag suitableForAuction: true on the entry.
    expect(
      await manager.lockJudgingRound({ roundId: w.roundId })
    ).toMatchObject({ ok: true, mode: "complete" });
    expect(
      await manager.tagRoundOutcomes({
        roundId: w.roundId,
        tags: [
          {
            entryId: w.entryId,
            outcome: "winner",
            awardPosition: 1,
            suitableForAuction: true,
          },
        ],
      })
    ).toEqual({ ok: true, changed: 1 });

    // Locked round: Judge B still sees only their own false flag, never Judge A's flag, staff's tag, or PII.
    const detailBLocked = await judgeB.getBlindEntry(input);
    if (!detailBLocked.ok) throw new Error(detailBLocked.error);
    expect(detailBLocked.round.status).toBe("locked");
    expect(detailBLocked.sheet.recommendForAuction).toEqual({
      value: false,
      changedAtVersion: 0,
    });
    assertBlindBoundary(detailBLocked, [
      ...privateValues,
      w.judgeUser.id,
      privateJudgeComment,
    ]);

    // Judge A also never receives aggregate counts, staff auction tags, Judge B's id, or entrant PII.
    const detailALocked = await judgeA.getBlindEntry(input);
    if (!detailALocked.ok) throw new Error(detailALocked.error);
    expect(detailALocked.sheet.recommendForAuction).toEqual({
      value: true,
      changedAtVersion: 1,
    });
    assertBlindBoundary(detailALocked, [...privateValues, w.otherJudgeUser.id]);
  });
});
