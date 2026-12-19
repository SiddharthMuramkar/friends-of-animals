import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPgWorld, type PgWorld } from "@/test/pg";
import { scoreSheet } from "../../../db/schema";
import { uuidv7 } from "../../../ids";
import { SEED_SCORING_COMPETITION } from "../../../seed/competitions";
import { latestDocument } from "../../consent/repository";
import { isolatedScoringEntry } from "../blind-testing";
let world: PgWorld;
beforeAll(async () => {
  world = createPgWorld();
  await world.seed.preview();
}, 30_000);
afterAll(async () => {
  await world.close();
});

it("serializes concurrent saves without losing disjoint fields or silently overwriting a same-field edit", async () => {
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
    name: `Concurrent scoring ${randomUUID()}`,
    judgesPhysical: false,
  });
  if (!created.ok) throw new Error(created.error);
  const roundId = created.roundId;
  const work = await isolatedScoringEntry(world);
  const entryCode = work.code;
  expect(
    await staff.admitToPool({ roundId, entryIds: [work.id] })
  ).toMatchObject({ ok: true, admitted: 1 });
  const judge = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(judge, {
    role: "judge",
    scope: { type: "round", id: roundId },
  });
  const judgeApp = world.as(await world.signedIn(judge));
  const conduct = await latestDocument(world.db, "judge_conduct"),
    confidentiality = await latestDocument(world.db, "judge_confidentiality");
  expect(
    await judgeApp.acceptJudgeTerms({
      roundId,
      conductDocumentId: conduct!.id,
      confidentialityDocumentId: confidentiality!.id,
    })
  ).toMatchObject({ ok: true });
  expect(
    await judgeApp.declareConflicts({ roundId, declaration: { none: true } })
  ).toMatchObject({ ok: true });
  expect(
    await staff.assignEntries({
      roundId,
      judgeUserId: judge.id,
      entryIds: [work.id],
    })
  ).toMatchObject({ ok: true, assigned: 1 });
  expect(await staff.openJudgingRound({ roundId })).toMatchObject({ ok: true });
  const input = { roundId, entryCode };
  const detail = await judgeApp.getBlindEntry(input);
  if (!detail.ok) throw new Error(detail.error);
  const [first, second] = detail.criteria;
  if (!first || !second) throw new Error("Need two criteria");
  const races = await world.sql.begin(async (blocker) => {
    await blocker`select 1 from judging_round where id = ${roundId} for update`;
    const a = judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 0,
      scores: { [first.id]: 7 },
    });
    a.catch(() => {});
    const b = judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 0,
      scores: { [second.id]: 8 },
    });
    b.catch(() => {});
    await world.waitForLockWaiters(2);
    return { a, b };
  });
  expect(await Promise.all([races.a, races.b])).toMatchObject([
    { ok: true, conflicts: [] },
    { ok: true, conflicts: [] },
  ]);
  expect(await judgeApp.getBlindEntry(input)).toMatchObject({
    ok: true,
    sheet: {
      version: 2,
      scores: { [first.id]: { value: 7 }, [second.id]: { value: 8 } },
    },
  });
  expect(
    await world.db
      .select()
      .from(scoreSheet)
      .where(eq(scoreSheet.roundId, roundId))
  ).toHaveLength(1);
  const collisions = await Promise.all([
    judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 2,
      scores: { [first.id]: 5 },
    }),
    judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 2,
      scores: { [first.id]: 6 },
    }),
  ]);
  expect(collisions.every((r) => r.ok)).toBe(true);
  expect(collisions.flatMap((r) => (r.ok ? r.conflicts : []))).toHaveLength(1);

  const document = await latestDocument(world.db, "participation");
  if (!document) throw new Error("Missing participation document");
  world.clock.advance({ seconds: 1 });
  const now = world.clock.now();
  const { save } = await world.sql.begin(async (blocker) => {
    // Make the new choice while holding the same registration lock as a
    // withdrawal. The judge still sees the earlier state on their connection
    // until the withdrawal commits.
    await blocker`select 1 from registration where id = ${work.registrationId} for update`;
    await blocker`
      insert into consent_event (
        id, subject_type, subject_id, competition_id, purpose, document_id,
        action, method, occurred_at
      ) values (
        ${uuidv7(now)}, 'participant_profile', ${work.profileId}, ${comp},
        'participation', ${document.id}, 'withdrawn', 'staff_recorded', ${now}
      )
    `;
    const save = judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 3,
      scores: { [first.id]: 9 },
    });
    save.catch(() => {});
    await world.waitForLockWaiters(1);
    return { save };
  });
  expect(await save).toEqual({ ok: false, error: "entry_not_found" });
  expect(
    await world.db
      .select({ version: scoreSheet.version })
      .from(scoreSheet)
      .where(eq(scoreSheet.roundId, roundId))
  ).toEqual([{ version: 3 }]);
}, 15_000);

it("serializes concurrent recommendForAuction saves alongside disjoint score edits and detects same-field collisions", async () => {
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
    name: `Concurrent auction flag ${randomUUID()}`,
    judgesPhysical: false,
  });
  if (!created.ok) throw new Error(created.error);
  const roundId = created.roundId;
  const work = await isolatedScoringEntry(world);
  const entryCode = work.code;
  expect(
    await staff.admitToPool({ roundId, entryIds: [work.id] })
  ).toMatchObject({ ok: true, admitted: 1 });
  const judge = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(judge, {
    role: "judge",
    scope: { type: "round", id: roundId },
  });
  const judgeApp = world.as(await world.signedIn(judge));
  const conduct = await latestDocument(world.db, "judge_conduct"),
    confidentiality = await latestDocument(world.db, "judge_confidentiality");
  expect(
    await judgeApp.acceptJudgeTerms({
      roundId,
      conductDocumentId: conduct!.id,
      confidentialityDocumentId: confidentiality!.id,
    })
  ).toMatchObject({ ok: true });
  expect(
    await judgeApp.declareConflicts({ roundId, declaration: { none: true } })
  ).toMatchObject({ ok: true });
  expect(
    await staff.assignEntries({
      roundId,
      judgeUserId: judge.id,
      entryIds: [work.id],
    })
  ).toMatchObject({ ok: true, assigned: 1 });
  expect(await staff.openJudgingRound({ roundId })).toMatchObject({ ok: true });

  const input = { roundId, entryCode };
  const detail = await judgeApp.getBlindEntry(input);
  if (!detail.ok) throw new Error(detail.error);
  const [first] = detail.criteria;
  if (!first) throw new Error("Need a criterion");

  // Disjoint concurrent saves: score + recommendForAuction from version 0 both land cleanly.
  const races = await world.sql.begin(async (blocker) => {
    await blocker`select 1 from judging_round where id = ${roundId} for update`;
    const a = judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 0,
      scores: { [first.id]: 9 },
    });
    a.catch(() => {});
    const b = judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 0,
      recommendForAuction: true,
    });
    b.catch(() => {});
    await world.waitForLockWaiters(2);
    return { a, b };
  });
  expect(await Promise.all([races.a, races.b])).toMatchObject([
    { ok: true, conflicts: [] },
    { ok: true, conflicts: [] },
  ]);
  expect(await judgeApp.getBlindEntry(input)).toMatchObject({
    ok: true,
    sheet: {
      version: 2,
      scores: { [first.id]: { value: 9 } },
      recommendForAuction: { value: true },
    },
  });

  // Flip back to false, then race a stale version-0 write against it -> conflict reported.
  expect(
    await judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 2,
      recommendForAuction: false,
    })
  ).toMatchObject({
    ok: true,
    conflicts: [],
    sheet: { version: 3, recommendForAuction: { value: false } },
  });
  expect(
    await judgeApp.saveScoreSheet({
      ...input,
      baseVersion: 0,
      recommendForAuction: true,
    })
  ).toMatchObject({
    ok: true,
    changed: false,
    conflicts: [{ field: "recommendForAuction", current: false }],
    sheet: { version: 3, recommendForAuction: { value: false } },
  });
}, 15_000);
