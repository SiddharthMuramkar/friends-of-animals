import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPgWorld, type PgWorld } from "@/test/pg";
import { entry, registration, roundResult, scoreSheet } from "../../db/schema";
import { SEED_SCORING_COMPETITION } from "../../seed/competitions";
import { latestDocument } from "../consent/repository";
import { isolatedScoringEntry } from "./blind-testing";

let world: PgWorld;

beforeAll(async () => {
  world = createPgWorld();
  await world.seed.preview();
}, 30_000);

afterAll(async () => {
  await world.close();
});

async function setupOpenRound(entryCount: number) {
  const comp = SEED_SCORING_COMPETITION.id;
  const manager = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(manager, {
    role: "competition_manager",
    scope: { type: "competition", id: comp },
  });
  await world.seed.authenticator(manager);
  const staff = world.as(await world.signedIn(manager, { secondFactor: true }));

  const created = await staff.createJudgingRound({
    competitionId: comp,
    name: `Auction edge cases ${randomUUID()}`,
    judgesPhysical: false,
  });
  if (!created.ok) throw new Error(created.error);
  const roundId = created.roundId;

  const works = [];
  for (let i = 0; i < entryCount; i += 1) {
    works.push(await isolatedScoringEntry(world));
  }
  expect(
    await staff.admitToPool({
      roundId,
      entryIds: works.map((w) => w.id),
    })
  ).toMatchObject({ ok: true, admitted: entryCount });

  const conduct = await latestDocument(world.db, "judge_conduct");
  const confidentiality = await latestDocument(
    world.db,
    "judge_confidentiality"
  );

  const onboardJudge = async (entryIds: string[]) => {
    const judge = await world.seed.member({ email: world.uniqueEmail() });
    await world.seed.grant(judge, {
      role: "judge",
      scope: { type: "round", id: roundId },
    });
    const app = world.as(await world.signedIn(judge));
    expect(
      await app.acceptJudgeTerms({
        roundId,
        conductDocumentId: conduct!.id,
        confidentialityDocumentId: confidentiality!.id,
      })
    ).toMatchObject({ ok: true });
    expect(
      await app.declareConflicts({ roundId, declaration: { none: true } })
    ).toMatchObject({ ok: true });
    expect(
      await staff.assignEntries({
        roundId,
        judgeUserId: judge.id,
        entryIds,
      })
    ).toMatchObject({ ok: true, assigned: entryIds.length });
    return { judge, app };
  };

  return { comp, staff, roundId, works, onboardJudge };
}

it("enforces Postgres CHECK constraints on score_sheet_recommend_version and round_result_auction_recommendations", async () => {
  const { staff, roundId, works, onboardJudge } = await setupOpenRound(1);
  const work = works[0]!;
  const { app: judgeApp } = await onboardJudge([work.id]);
  expect(await staff.openJudgingRound({ roundId })).toMatchObject({ ok: true });

  const detail = await judgeApp.getBlindEntry({
    roundId,
    entryCode: work.code,
  });
  if (!detail.ok) throw new Error(detail.error);
  expect(
    await judgeApp.saveScoreSheet({
      roundId,
      entryCode: work.code,
      baseVersion: 0,
      scores: Object.fromEntries(detail.criteria.map((c) => [c.id, 8])),
      recommendForAuction: true,
    })
  ).toMatchObject({ ok: true, progress: "complete" });

  // score_sheet_recommend_version CHECK: must stay within [0, version].
  await expect(
    world.db
      .update(scoreSheet)
      .set({ recommendForAuctionVersion: 2 })
      .where(eq(scoreSheet.roundId, roundId))
  ).rejects.toThrow();
  await expect(
    world.db
      .update(scoreSheet)
      .set({ recommendForAuctionVersion: -1 })
      .where(eq(scoreSheet.roundId, roundId))
  ).rejects.toThrow();

  const [workMeta] = await world.db
    .select({
      discipline: entry.discipline,
      categoryId: registration.ageGroupId,
    })
    .from(entry)
    .innerJoin(registration, eq(registration.id, entry.registrationId))
    .where(eq(entry.id, work.id));
  if (!workMeta) throw new Error("Missing work metadata");

  // round_result_auction_recommendations CHECK: must stay within [0, sheets_counted].
  await expect(
    world.db.insert(roundResult).values({
      roundId,
      entryId: work.id,
      code: work.code,
      discipline: workMeta.discipline,
      categoryId: workMeta.categoryId,
      rank: 1,
      scoreNumerator: "80",
      scoreDenominator: "1",
      sheetsCounted: 1,
      auctionRecommendations: 2,
      decidedBy: null,
      outcome: "none",
      awardPosition: null,
      suitableForAuction: false,
    })
  ).rejects.toThrow();
  await expect(
    world.db.insert(roundResult).values({
      roundId,
      entryId: work.id,
      code: work.code,
      discipline: workMeta.discipline,
      categoryId: workMeta.categoryId,
      rank: 1,
      scoreNumerator: "80",
      scoreDenominator: "1",
      sheetsCounted: 1,
      auctionRecommendations: -1,
      decidedBy: null,
      outcome: "none",
      awardPosition: null,
      suitableForAuction: false,
    })
  ).rejects.toThrow();
}, 15_000);

it("serializes lockJudgingRound against a concurrent recommendForAuction toggle on a complete sheet without split-brain", async () => {
  const { staff, roundId, works, onboardJudge } = await setupOpenRound(1);
  const work = works[0]!;
  const { app: judgeApp } = await onboardJudge([work.id]);
  expect(await staff.openJudgingRound({ roundId })).toMatchObject({ ok: true });

  const detail = await judgeApp.getBlindEntry({
    roundId,
    entryCode: work.code,
  });
  if (!detail.ok) throw new Error(detail.error);
  expect(
    await judgeApp.saveScoreSheet({
      roundId,
      entryCode: work.code,
      baseVersion: 0,
      scores: Object.fromEntries(detail.criteria.map((c) => [c.id, 9])),
      recommendForAuction: false,
    })
  ).toMatchObject({ ok: true, progress: "complete" });

  // Race a recommendForAuction toggle against locking the round on real Postgres.
  const race = await world.sql.begin(async (blocker) => {
    await blocker`select 1 from judging_round where id = ${roundId} for update`;
    const toggle = judgeApp.saveScoreSheet({
      roundId,
      entryCode: work.code,
      baseVersion: 1,
      recommendForAuction: true,
    });
    toggle.catch(() => {});
    const lock = staff.lockJudgingRound({ roundId });
    lock.catch(() => {});
    await world.waitForLockWaiters(2);
    return { toggle, lock };
  });

  const [toggleResult, lockResult] = await Promise.all([
    race.toggle,
    race.lock,
  ]);
  expect(lockResult).toMatchObject({
    ok: true,
    mode: "complete",
    rankedCount: 1,
  });

  const [persistedSheet] = await world.db
    .select({ recommendForAuction: scoreSheet.recommendForAuction })
    .from(scoreSheet)
    .where(eq(scoreSheet.roundId, roundId));
  const [persistedResult] = await world.db
    .select({
      sheetsCounted: roundResult.sheetsCounted,
      auctionRecommendations: roundResult.auctionRecommendations,
    })
    .from(roundResult)
    .where(eq(roundResult.roundId, roundId));

  expect(persistedResult?.sheetsCounted).toBe(1);
  if (toggleResult.ok) {
    // Toggle won before lock: both score_sheet and locked round_result agree on 1/1.
    expect(persistedSheet?.recommendForAuction).toBe(true);
    expect(persistedResult?.auctionRecommendations).toBe(1);
  } else {
    // Lock won before toggle: toggle rejected as round_locked and both agree on 0/1.
    expect(toggleResult).toEqual({ ok: false, error: "round_locked" });
    expect(persistedSheet?.recommendForAuction).toBe(false);
    expect(persistedResult?.auctionRecommendations).toBe(0);
  }
}, 15_000);

it("merges concurrent comment + recommendForAuction saves and keeps duplicate concurrent recommendForAuction=true saves idempotent", async () => {
  const { staff, roundId, works, onboardJudge } = await setupOpenRound(2);
  const [workA, workB] = works;
  const { app: judgeApp } = await onboardJudge([workA!.id, workB!.id]);
  expect(await staff.openJudgingRound({ roundId })).toMatchObject({ ok: true });

  // Disjoint comment + recommendForAuction concurrent race on workA.
  const disjointRace = await world.sql.begin(async (blocker) => {
    await blocker`select 1 from judging_round where id = ${roundId} for update`;
    const flagSave = judgeApp.saveScoreSheet({
      roundId,
      entryCode: workA!.code,
      baseVersion: 0,
      recommendForAuction: true,
    });
    flagSave.catch(() => {});
    const commentSave = judgeApp.saveScoreSheet({
      roundId,
      entryCode: workA!.code,
      baseVersion: 0,
      comment: "Striking composition",
    });
    commentSave.catch(() => {});
    await world.waitForLockWaiters(2);
    return { flagSave, commentSave };
  });
  expect(
    await Promise.all([disjointRace.flagSave, disjointRace.commentSave])
  ).toMatchObject([
    { ok: true, changed: true, conflicts: [] },
    { ok: true, changed: true, conflicts: [] },
  ]);
  expect(
    await judgeApp.getBlindEntry({ roundId, entryCode: workA!.code })
  ).toMatchObject({
    ok: true,
    sheet: {
      version: 2,
      comment: { text: "Striking composition" },
      recommendForAuction: { value: true },
    },
  });

  // Duplicate concurrent recommendForAuction=true saves on workB: exactly one changes, version stays 1.
  const duplicateRace = await world.sql.begin(async (blocker) => {
    await blocker`select 1 from judging_round where id = ${roundId} for update`;
    const first = judgeApp.saveScoreSheet({
      roundId,
      entryCode: workB!.code,
      baseVersion: 0,
      recommendForAuction: true,
    });
    first.catch(() => {});
    const second = judgeApp.saveScoreSheet({
      roundId,
      entryCode: workB!.code,
      baseVersion: 0,
      recommendForAuction: true,
    });
    second.catch(() => {});
    await world.waitForLockWaiters(2);
    return { first, second };
  });
  const [r1, r2] = await Promise.all([
    duplicateRace.first,
    duplicateRace.second,
  ]);
  expect([r1, r2]).toMatchObject([
    { ok: true, conflicts: [] },
    { ok: true, conflicts: [] },
  ]);
  expect(
    [r1.ok && r1.changed, r2.ok && r2.changed].filter(Boolean)
  ).toHaveLength(1);
  expect(
    await judgeApp.getBlindEntry({ roundId, entryCode: workB!.code })
  ).toMatchObject({
    ok: true,
    sheet: {
      version: 1,
      recommendForAuction: { value: true, changedAtVersion: 1 },
    },
  });
}, 15_000);

it("aggregates mixed 2/3 and 0/2 panels while excluding an incomplete recommendForAuction draft across open and override-locked rounds", async () => {
  const { staff, roundId, works, onboardJudge } = await setupOpenRound(2);
  const [work1, work2] = works;
  const j1 = await onboardJudge([work1!.id, work2!.id]);
  const j2 = await onboardJudge([work1!.id, work2!.id]);
  const j3 = await onboardJudge([work1!.id, work2!.id]);
  expect(await staff.openJudgingRound({ roundId })).toMatchObject({ ok: true });

  const completeSheet = async (
    app: typeof j1.app,
    entryCode: string,
    scoreValue: number,
    recommendForAuction: boolean
  ) => {
    const detail = await app.getBlindEntry({ roundId, entryCode });
    if (!detail.ok) throw new Error(detail.error);
    expect(
      await app.saveScoreSheet({
        roundId,
        entryCode,
        baseVersion: detail.sheet.version,
        scores: Object.fromEntries(
          detail.criteria.map((c) => [c.id, scoreValue])
        ),
        recommendForAuction,
      })
    ).toMatchObject({ ok: true, progress: "complete" });
  };

  // Entry 1: 3 complete sheets, 2 recommended (score 80).
  await completeSheet(j1.app, work1!.code, 8, true);
  await completeSheet(j2.app, work1!.code, 8, true);
  await completeSheet(j3.app, work1!.code, 8, false);

  // Entry 2: 2 complete sheets (0 recommended, higher score 90) + 1 incomplete draft recommending auction.
  await completeSheet(j1.app, work2!.code, 9, false);
  await completeSheet(j2.app, work2!.code, 9, false);
  expect(
    await j3.app.saveScoreSheet({
      roundId,
      entryCode: work2!.code,
      baseVersion: 0,
      recommendForAuction: true,
    })
  ).toMatchObject({ ok: true, progress: "in_progress" });

  // Open rankings: Entry 2 ranks #1 with 0/2 (incomplete draft NOT counted), Entry 1 ranks #2 with 2/3.
  expect(await staff.getRoundRankings({ roundId })).toMatchObject({
    ok: true,
    ranked: [
      {
        entryId: work2!.id,
        rank: 1,
        scoreNumerator: "90",
        scoreDenominator: "1",
        sheetsCounted: 2,
        auctionRecommendations: 0,
      },
      {
        entryId: work1!.id,
        rank: 2,
        scoreNumerator: "80",
        scoreDenominator: "1",
        sheetsCounted: 3,
        auctionRecommendations: 2,
      },
    ],
  });

  // Override-lock via staff_admin freezes 0/2 and 2/3 cleanly in Postgres.
  const adminUser = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(adminUser, {
    role: "staff_admin",
    scope: { type: "global" },
  });
  await world.seed.authenticator(adminUser);
  const adminApp = world.as(
    await world.signedIn(adminUser, { secondFactor: true })
  );
  expect(
    await adminApp.lockJudgingRound({
      roundId,
      overrideReason: "Exclude incomplete draft sheet on work2",
    })
  ).toMatchObject({ ok: true, mode: "override", rankedCount: 2 });

  expect(await staff.getRoundRankings({ roundId })).toMatchObject({
    ok: true,
    round: { status: "locked" },
    ranked: [
      {
        entryId: work2!.id,
        rank: 1,
        sheetsCounted: 2,
        auctionRecommendations: 0,
      },
      {
        entryId: work1!.id,
        rank: 2,
        sheetsCounted: 3,
        auctionRecommendations: 2,
      },
    ],
  });

  // Locked round rejects post-lock recommendForAuction mutation on the incomplete draft too.
  expect(
    await j3.app.saveScoreSheet({
      roundId,
      entryCode: work2!.code,
      baseVersion: 1,
      recommendForAuction: false,
    })
  ).toEqual({ ok: false, error: "round_locked" });
}, 15_000);
