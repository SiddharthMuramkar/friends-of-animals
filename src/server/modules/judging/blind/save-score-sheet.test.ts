import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createHarness } from "@/test/harness";
import { auditLog, scoreSheet, criterionScore } from "../../../db/schema";
import { scoringWorld, withdrawJudgedEntry } from "../blind-testing";
import { signedInWith } from "../testing";

describe("saveScoreSheet", () => {
  it("hides an assigned entry, refuses its stale score form and excludes it from ranking after withdrawal", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const judge = h.as(w.judge);
    const manager = h.as(w.manager);
    const input = { roundId: w.roundId, entryCode: w.code };
    const detail = await judge.getBlindEntry(input);
    if (!detail.ok) throw new Error(detail.error);
    const scores = Object.fromEntries(detail.criteria.map(({ id }) => [id, 8]));
    expect(
      await judge.saveScoreSheet({ ...input, baseVersion: 0, scores })
    ).toMatchObject({ ok: true });
    await withdrawJudgedEntry(h, w.entryId);

    expect(await judge.listMyAssignments({ roundId: w.roundId })).toMatchObject(
      { ok: true, entries: [] }
    );
    expect(await judge.getBlindEntry(input)).toEqual({
      ok: false,
      error: "entry_not_found",
    });
    expect(
      await judge.saveScoreSheet({ ...input, baseVersion: 1, scores })
    ).toEqual({ ok: false, error: "entry_not_found" });
    expect(
      await manager.admitToPool({ roundId: w.roundId, entryIds: [w.entryId] })
    ).toMatchObject({
      ok: true,
      admitted: 0,
      refused: [{ entryId: w.entryId, reason: "participation_withdrawn" }],
    });
    expect(
      await manager.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.judgeUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({
      ok: true,
      assigned: 0,
      refused: [{ entryId: w.entryId, reason: "participation_withdrawn" }],
    });
    expect(
      await manager.getRoundRankings({ roundId: w.roundId })
    ).toMatchObject({
      ok: true,
      ranked: [],
      unscored: [{ entryId: w.otherEntryId }],
      assignedCount: 1,
    });
    expect(
      await h.db.select({ version: scoreSheet.version }).from(scoreSheet)
    ).toEqual([{ version: 1 }]);
  });

  it("persists partial and complete sheets, rejects bad scores atomically, and audits only completion and later changes", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const as = h.as(w.judge);
    const input = { roundId: w.roundId, entryCode: w.code };
    const detail = await as.getBlindEntry(input);
    if (!detail.ok) throw new Error(detail.error);
    const [first, second, ...remaining] = detail.criteria;
    if (!first || !second) throw new Error("Fixture needs two criteria");
    for (const [value, code] of [
      [11, "out_of_range"],
      [-1, "out_of_range"],
      [7.5, "not_an_integer"],
    ] as const) {
      expect(
        await as.saveScoreSheet({
          ...input,
          baseVersion: 0,
          scores: { [first.id]: value },
          comment: "Should not save",
        })
      ).toMatchObject({
        ok: false,
        problems: [{ code, criterionId: first.id }],
      });
    }
    expect(
      await as.saveScoreSheet({
        ...input,
        baseVersion: 0,
        scores: { unknown: 7 },
      })
    ).toMatchObject({
      ok: false,
      problems: [{ code: "unknown_criterion", criterionId: "unknown" }],
    });
    expect(await as.getBlindEntry(input)).toMatchObject({
      ok: true,
      sheet: { version: 0, scores: {}, comment: { text: "" } },
    });
    const partial = await as.saveScoreSheet({
      ...input,
      baseVersion: 0,
      scores: { [first.id]: 7 },
      comment: "Thoughtful composition",
    });
    expect(partial).toMatchObject({
      ok: true,
      progress: "in_progress",
      sheet: {
        version: 1,
        scores: { [first.id]: { value: 7 } },
        comment: { text: "Thoughtful composition" },
      },
    });
    h.clock.advance({ minutes: 30 });
    expect(await h.as(w.judge).getBlindEntry(input)).toMatchObject({
      ok: true,
      progress: "in_progress",
      sheet: {
        version: 1,
        scores: { [first.id]: { value: 7 } },
        comment: { text: "Thoughtful composition" },
      },
    });
    expect(await as.listMyAssignments({ roundId: w.roundId })).toMatchObject({
      ok: true,
      entries: [{ progress: "in_progress" }],
    });
    const [row] = await h.db.select().from(scoreSheet);
    expect(row?.complete).toBe(false);
    const audit = () =>
      h.db.select().from(auditLog).where(eq(auditLog.entityId, row!.id));
    expect(await audit()).toEqual([]);
    // Stale version 0 changes a different field: both survive.
    expect(
      await as.saveScoreSheet({
        ...input,
        baseVersion: 0,
        scores: { [second.id]: 8 },
      })
    ).toMatchObject({
      ok: true,
      sheet: {
        version: 2,
        scores: { [first.id]: { value: 7 }, [second.id]: { value: 8 } },
      },
      conflicts: [],
    });
    // A stale same-field write is reported, not silently applied.
    expect(
      await as.saveScoreSheet({
        ...input,
        baseVersion: 0,
        scores: { [first.id]: 5 },
        comment: "Other window",
      })
    ).toMatchObject({
      ok: true,
      sheet: { version: 2 },
      conflicts: [
        { field: "score", criterionId: first.id, current: 7 },
        { field: "comment", current: "Thoughtful composition" },
      ],
    });
    expect(
      await as.saveScoreSheet({
        ...input,
        baseVersion: 2,
        scores: Object.fromEntries(remaining.map((c) => [c.id, 6])),
      })
    ).toMatchObject({ ok: true, progress: "complete", sheet: { version: 3 } });
    expect(await as.listMyAssignments({ roundId: w.roundId })).toMatchObject({
      ok: true,
      entries: [{ progress: "complete" }],
    });
    expect(await h.db.select().from(scoreSheet)).toMatchObject([
      { complete: true, completedAt: h.clock.now() },
    ]);
    expect((await audit()).map((a) => a.action)).toEqual([
      "score_sheet.completed",
    ]);
    expect(
      await as.saveScoreSheet({
        ...input,
        baseVersion: 3,
        scores: { [first.id]: null },
      })
    ).toMatchObject({
      ok: true,
      progress: "in_progress",
      sheet: { version: 4 },
    });
    expect((await audit()).map((a) => a.action)).toEqual([
      "score_sheet.completed",
      "score_sheet.changed",
    ]);
    expect(await h.db.select().from(scoreSheet)).toMatchObject([
      { complete: false, completedAt: h.clock.now() },
    ]);
    expect(
      await as.saveScoreSheet({
        ...input,
        baseVersion: 3,
        scores: { [first.id]: 9 },
      })
    ).toMatchObject({
      ok: true,
      conflicts: [{ field: "score", criterionId: first.id, current: null }],
    });
    // Unassigning a now-conflicted judge removes all scores. No stale score
    // can enter the next round's rankings; completion audit remains.
    expect(
      await h.as(w.manager).flagConflict({
        roundId: w.roundId,
        judgeUserId: w.judgeUser.id,
        entryId: w.entryId,
      })
    ).toMatchObject({ ok: true });
    expect(await h.db.select().from(scoreSheet)).toEqual([]);
    expect(await h.db.select().from(criterionScore)).toEqual([]);
    expect(await as.getBlindEntry(input)).toEqual({
      ok: false,
      error: "entry_not_found",
    });
    expect((await audit()).map((a) => a.action)).toEqual([
      "score_sheet.completed",
      "score_sheet.changed",
    ]);
  });

  it("requires assignment, current terms and current conflict-free role; locked rounds are read-only", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const judge = h.as(w.judge);
    const input = { roundId: w.roundId, entryCode: w.code };
    const detail = await judge.getBlindEntry(input);
    if (!detail.ok) throw new Error(detail.error);
    const save = {
      ...input,
      baseVersion: 0,
      scores: { [detail.criteria[0]!.id]: 5 },
    };
    for (const actor of [w.otherJudge, w.manager, w.outsider, h.visitor()])
      expect(await h.as(actor).saveScoreSheet(save)).toEqual({
        ok: false,
        error: "entry_not_found",
      });
    expect(await h.as(w.newJudge).saveScoreSheet(save)).toEqual({
      ok: false,
      error: "not_onboarded",
    });
    expect(
      await judge.saveScoreSheet({ ...save, entryCode: w.otherCode })
    ).toEqual({ ok: false, error: "entry_not_found" });
    expect(await judge.saveScoreSheet(save)).toMatchObject({ ok: true });
    const admin = h.as(
      await signedInWith(h, { role: "staff_admin", scope: { type: "global" } })
    );
    expect(
      await admin.lockJudgingRound({
        roundId: w.roundId,
        overrideReason: "Scoring test override",
      })
    ).toMatchObject({ ok: true });
    expect(await judge.getBlindEntry(input)).toMatchObject({
      ok: true,
      round: { status: "locked" },
      sheet: { version: 1 },
    });
    expect(
      await judge.saveScoreSheet({ ...save, baseVersion: 1, comment: "Locked" })
    ).toEqual({ ok: false, error: "round_locked" });
    expect(
      await judge.saveScoreSheet({ ...save, entryCode: w.otherCode })
    ).toEqual({ ok: false, error: "entry_not_found" });
  });

  it("persists recommendForAuction across draft, complete, conflict, lock, and blind-isolation boundaries", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const judge = h.as(w.judge);
    const otherJudge = h.as(w.otherJudge);
    const manager = h.as(w.manager);
    const input = { roundId: w.roundId, entryCode: w.code };

    // Assign a second judge to the same entry to verify blind isolation.
    expect(
      await manager.assignEntries({
        roundId: w.roundId,
        judgeUserId: w.otherJudgeUser.id,
        entryIds: [w.entryId],
      })
    ).toMatchObject({ ok: true, assigned: 1 });

    // Defaults to false on a new sheet.
    const initial = await judge.getBlindEntry(input);
    if (!initial.ok) throw new Error(initial.error);
    expect(initial.sheet.recommendForAuction).toEqual({
      value: false,
      changedAtVersion: 0,
    });

    // Draft save with only recommendForAuction marks progress as in_progress.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 0,
        recommendForAuction: true,
      })
    ).toMatchObject({
      ok: true,
      changed: true,
      progress: "in_progress",
      sheet: {
        version: 1,
        recommendForAuction: { value: true, changedAtVersion: 1 },
      },
    });
    expect(await judge.listMyAssignments({ roundId: w.roundId })).toMatchObject(
      { ok: true, entries: [{ entryCode: w.code, progress: "in_progress" }] }
    );
    expect(await judge.getBlindEntry(input)).toMatchObject({
      ok: true,
      progress: "in_progress",
      sheet: {
        version: 1,
        recommendForAuction: { value: true, changedAtVersion: 1 },
      },
    });

    // Blind isolation: the second judge never sees the first judge's flag.
    const secondView = await otherJudge.getBlindEntry(input);
    if (!secondView.ok) throw new Error(secondView.error);
    expect(secondView.sheet.recommendForAuction).toEqual({
      value: false,
      changedAtVersion: 0,
    });
    expect(secondView.progress).toBe("not_started");
    expect(JSON.stringify(secondView)).not.toContain("auctionRecommendations");

    // Stale write attempting to flip recommendForAuction reports a conflict.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 0,
        recommendForAuction: false,
      })
    ).toMatchObject({
      ok: true,
      changed: false,
      conflicts: [{ field: "recommendForAuction", current: true }],
      sheet: { version: 1, recommendForAuction: { value: true } },
    });

    // Completing all criteria records recommendForAuction in the audit log.
    const scores = Object.fromEntries(initial.criteria.map((c) => [c.id, 8]));
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 1,
        scores,
      })
    ).toMatchObject({
      ok: true,
      progress: "complete",
      sheet: {
        version: 2,
        recommendForAuction: { value: true, changedAtVersion: 1 },
      },
    });

    const [sheetRow] = await h.db
      .select()
      .from(scoreSheet)
      .where(eq(scoreSheet.judgeUserId, w.judgeUser.id));
    expect(sheetRow).toMatchObject({
      complete: true,
      recommendForAuction: true,
      recommendForAuctionVersion: 1,
    });

    // Toggling recommendForAuction after completion records a change audit.
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 2,
        recommendForAuction: false,
      })
    ).toMatchObject({
      ok: true,
      progress: "complete",
      sheet: {
        version: 3,
        recommendForAuction: { value: false, changedAtVersion: 3 },
      },
    });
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

    const audits = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, sheetRow!.id));
    expect(audits).toMatchObject([
      {
        action: "score_sheet.completed",
        after: { recommendForAuction: true },
      },
      {
        action: "score_sheet.changed",
        before: { recommendForAuction: true },
        after: { recommendForAuction: false },
      },
      {
        action: "score_sheet.changed",
        before: { recommendForAuction: false },
        after: { recommendForAuction: true },
      },
    ]);

    // Lock the round and confirm recommendForAuction is readable but immutable.
    const admin = h.as(
      await signedInWith(h, { role: "staff_admin", scope: { type: "global" } })
    );
    expect(
      await admin.lockJudgingRound({
        roundId: w.roundId,
        overrideReason: "Lock after auction flag test",
      })
    ).toMatchObject({ ok: true });

    expect(await judge.getBlindEntry(input)).toMatchObject({
      ok: true,
      round: { status: "locked" },
      sheet: {
        version: 4,
        recommendForAuction: { value: true, changedAtVersion: 4 },
      },
    });
    expect(
      await judge.saveScoreSheet({
        ...input,
        baseVersion: 4,
        recommendForAuction: false,
      })
    ).toEqual({ ok: false, error: "round_locked" });
    await expect(
      h.db
        .update(scoreSheet)
        .set({ recommendForAuction: false })
        .where(eq(scoreSheet.id, sheetRow!.id))
    ).rejects.toThrow();
  });
});
