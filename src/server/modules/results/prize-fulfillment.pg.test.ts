import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPgWorld, type PgWorld } from "@/test/pg";
import {
  auditLog,
  competitionAgeGroup,
  competitionAwardScheme,
  entry,
  judgingRound,
  participantProfile,
  registration,
  resultAward,
  resultRelease,
  roundEntry,
  roundResult,
  user,
} from "../../db/schema";
import { TIE_BREAK_RULE } from "../judging/domain/ranking";
import { snapshotHash } from "./releases";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function randomCrockford(length: number) {
  return Array.from(
    { length },
    () => CROCKFORD[Math.floor(Math.random() * CROCKFORD.length)]
  ).join("");
}

function freshCode() {
  const letters = Array.from({ length: 3 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26))
  ).join("");
  return `PZ${letters}27`;
}

let world: PgWorld;

beforeAll(() => {
  world = createPgWorld();
});

afterAll(async () => {
  await world.close();
});

const worker = { kind: "system", process: "worker" } as const;

async function createPublishedPrizeRelease() {
  const code = freshCode();
  const now = world.clock.now();
  const c = await world.seed.competition({
    status: "foa_judging",
    code,
    name: `PG prize ${randomUUID()}`,
  });

  const [ageGroup] = await world.db
    .select({ id: competitionAgeGroup.id })
    .from(competitionAgeGroup)
    .where(eq(competitionAgeGroup.competitionId, c.id))
    .limit(1);
  if (!ageGroup) throw Error("Expected seeded competition age group");
  const ageGroupId = ageGroup.id;

  const makeActor = async () => {
    const member = await world.seed.member({ email: world.uniqueEmail() });
    await world.seed.grant(member, {
      role: "competition_manager",
      scope: { type: "competition", id: c.id },
    });
    await world.seed.authenticator(member);
    const signed = await world.signedIn(member, { secondFactor: true });
    return { member, signed, api: world.as(signed) };
  };

  const manager = await makeActor();
  const reviewer = await makeActor();

  const makeEntry = async (rank: 1 | 2) => {
    const participant = await world.seed.member({ email: world.uniqueEmail() });
    const profileId = randomUUID();
    const registrationId = randomUUID();
    const entryId = randomUUID();
    const suffix = randomCrockford(6);
    await world.db.insert(participantProfile).values({
      id: profileId,
      ownerKind: "self",
      ownerUserId: participant.id,
      participantCode: `FOA-P-27${randomCrockford(6)}`,
      fullName: `Synthetic winner ${rank}`,
      dobCiphertext: world.deps.cipher.encrypt("student.dob", "2015-05-10"),
      identityHash: `pg-prize-${randomUUID()}`,
      createdBy: participant.id,
      createdAt: now,
      updatedAt: now,
    });
    await world.db.insert(registration).values({
      id: registrationId,
      competitionId: c.id,
      participantProfileId: profileId,
      ageGroupId,
      route: "individual",
      status: "confirmed",
      registrationNumber: `${code}-R-${suffix}`,
      createdAt: now,
      updatedAt: now,
    });
    const entryCode = `${code}-E-${suffix}`;
    await world.db.insert(entry).values({
      id: entryId,
      code: entryCode,
      competitionId: c.id,
      registrationId,
      participantProfileId: profileId,
      discipline: "drawing",
      title: `Entry ${rank}`,
      description: `Description ${rank}`,
      status: "submitted",
      submittedAt: now,
      createdByUserId: participant.id,
      createdAt: now,
      updatedAt: now,
    });
    return { entryId, entryCode };
  };

  const winner = await makeEntry(1);
  const runnerUp = await makeEntry(2);

  await world.db
    .insert(competitionAwardScheme)
    .values({
      competitionId: c.id,
      round: "foa_final",
      scheme: "ranked_123",
      prizes: { first: "Gold-coloured FOA trophy" },
      updatedByUserId: manager.member.id,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        competitionAwardScheme.competitionId,
        competitionAwardScheme.round,
      ],
      set: {
        scheme: "ranked_123",
        prizes: { first: "Gold-coloured FOA trophy" },
        updatedByUserId: manager.member.id,
        updatedAt: now,
      },
    });

  const roundId = randomUUID();
  await world.db.insert(judgingRound).values({
    id: roundId,
    competitionId: c.id,
    name: "Final",
    nameKey: "final",
    status: "open",
    openedAt: now,
    tieBreakRule: TIE_BREAK_RULE,
    createdAt: now,
    updatedAt: now,
  });

  await world.db.insert(roundEntry).values([
    { roundId, entryId: winner.entryId, admittedAt: now },
    { roundId, entryId: runnerUp.entryId, admittedAt: now },
  ]);

  await world.db.insert(roundResult).values([
    {
      roundId,
      entryId: winner.entryId,
      code: winner.entryCode,
      discipline: "drawing",
      categoryId: ageGroupId,
      rank: 1,
      scoreNumerator: "9",
      scoreDenominator: "1",
      sheetsCounted: 2,
      outcome: "winner",
      awardPosition: 1,
      suitableForAuction: false,
    },
    {
      roundId,
      entryId: runnerUp.entryId,
      code: runnerUp.entryCode,
      discipline: "drawing",
      categoryId: ageGroupId,
      rank: 2,
      scoreNumerator: "7",
      scoreDenominator: "1",
      sheetsCounted: 2,
      outcome: "runner_up",
      awardPosition: 2,
      suitableForAuction: false,
    },
  ]);

  await world.db
    .update(judgingRound)
    .set({ status: "locked", lockedAt: now, updatedAt: now })
    .where(eq(judgingRound.id, roundId));

  const publishAt = new Date(now.getTime() + 60_000);
  const prepared = await manager.api.prepareResultsRelease({
    competitionId: c.id,
    sourceRoundId: roundId,
    publishAt: publishAt.toISOString(),
    deliveryNote: "FOA coordinates prize dispatch with winners.",
  });
  if (!prepared.ok) throw Error(prepared.error);
  const releaseId = prepared.releaseId;

  expect(
    await reviewer.api.approveResultsRelease({
      competitionId: c.id,
      releaseId,
    })
  ).toMatchObject({ ok: true });

  world.clock.set(publishAt);
  expect(
    await world.as(worker).publishResultsRelease({
      competitionId: c.id,
      releaseId,
    })
  ).toEqual({ ok: true, outcome: "published" });

  return { competition: c, releaseId, winner, runnerUp, manager, reviewer };
}

describe("prize fulfillment tracking on real Postgres", () => {
  it("enforces DB freeze trigger, CHECK constraints, audited updates, snapshotHash stability and staff erasure set_null", async () => {
    const { competition, releaseId, winner, runnerUp, manager } =
      await createPublishedPrizeRelease();

    // Freeze trigger still forbids tampering with frozen recognition snapshot columns.
    await expect(
      world.db
        .update(resultAward)
        .set({ prize: "Tampered prize" })
        .where(
          and(
            eq(resultAward.releaseId, releaseId),
            eq(resultAward.entryId, winner.entryId)
          )
        )
    ).rejects.toMatchObject({
      cause: { message: expect.stringMatching(/Release awards are immutable/) },
    });

    // DB CHECK constraint enforces valid dispatch/delivery timestamp pairing.
    await expect(
      world.db
        .update(resultAward)
        .set({ prizeStatus: "dispatched", prizeDispatchedAt: null })
        .where(
          and(
            eq(resultAward.releaseId, releaseId),
            eq(resultAward.entryId, winner.entryId)
          )
        )
    ).rejects.toMatchObject({
      cause: {
        constraint_name: "result_award_prize_times",
      },
    });

    // DB CHECK constraint enforces text bounds.
    await expect(
      world.db
        .update(resultAward)
        .set({ prizeTrackingReference: "R".repeat(201) })
        .where(
          and(
            eq(resultAward.releaseId, releaseId),
            eq(resultAward.entryId, winner.entryId)
          )
        )
    ).rejects.toMatchObject({
      cause: {
        constraint_name: "result_award_prize_text_bounds",
      },
    });

    // Audited update through use case: pending -> dispatched -> delivered.
    world.clock.advance({ hours: 1 });
    const dispatchedAt = world.clock.now();
    const secretRef = "DTDC-PG-551199";
    const secretNote = "Dispatched via priority parcel from Pune desk";
    expect(
      await manager.api.updateAwardPrizeFulfillment({
        competitionId: competition.id,
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "dispatched",
        trackingReference: secretRef,
        fulfillmentNote: secretNote,
      })
    ).toEqual({
      ok: true,
      award: {
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "dispatched",
        prizeTrackingReference: secretRef,
        prizeFulfillmentNote: secretNote,
        prizeDispatchedAt: dispatchedAt,
        prizeDeliveredAt: null,
        prizeUpdatedByUserId: manager.member.id,
      },
    });

    world.clock.advance({ days: 2 });
    const deliveredAt = world.clock.now();
    expect(
      await manager.api.updateAwardPrizeFulfillment({
        competitionId: competition.id,
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "delivered",
      })
    ).toEqual({
      ok: true,
      award: {
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "delivered",
        prizeTrackingReference: secretRef,
        prizeFulfillmentNote: secretNote,
        prizeDispatchedAt: dispatchedAt,
        prizeDeliveredAt: deliveredAt,
        prizeUpdatedByUserId: manager.member.id,
      },
    });

    // Summary and filter read back cleanly.
    expect(
      await manager.api.getResultsRelease({
        competitionId: competition.id,
        prizeStatus: "delivered",
      })
    ).toMatchObject({
      ok: true,
      totalAwards: 2,
      prizeSummary: {
        total: 2,
        pending: 0,
        dispatched: 0,
        delivered: 1,
        not_applicable: 1,
      },
      awards: [{ entryId: winner.entryId, prizeStatus: "delivered" }],
    });

    expect(
      await manager.api.getResultsRelease({
        competitionId: competition.id,
        prizeStatus: "not_applicable",
      })
    ).toMatchObject({
      ok: true,
      totalAwards: 2,
      awards: [{ entryId: runnerUp.entryId, prizeStatus: "not_applicable" }],
    });

    // snapshotHash remains unchanged after fulfillment updates.
    const [release] = await world.db
      .select()
      .from(resultRelease)
      .where(eq(resultRelease.id, releaseId));
    const lines = await world.db
      .select()
      .from(resultAward)
      .where(eq(resultAward.releaseId, releaseId));
    expect(snapshotHash(release!, lines)).toBe(release!.contentHash);

    // Audit log omits raw tracking reference and fulfillment note.
    const audits = await world.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "result_award"),
          eq(auditLog.entityId, `${releaseId}:${winner.entryId}`),
          eq(auditLog.action, "result_award.prize_fulfillment_updated")
        )
      )
      .orderBy(asc(auditLog.occurredAt));
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain(secretRef);
    expect(JSON.stringify(audits)).not.toContain(secretNote);

    // Staff erasure ON DELETE SET NULL on prize_updated_by_user_id works
    // cleanly without failing the freeze trigger.
    const transientStaff = await world.seed.member({
      email: world.uniqueEmail(),
    });
    await world.seed.grant(transientStaff, {
      role: "staff_admin",
      scope: { type: "global" },
    });
    await world.seed.authenticator(transientStaff);
    const transientApi = world.as(
      await world.signedIn(transientStaff, { secondFactor: true })
    );
    expect(
      await transientApi.updateAwardPrizeFulfillment({
        competitionId: competition.id,
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "delivered",
      })
    ).toMatchObject({
      ok: true,
      award: { prizeUpdatedByUserId: transientStaff.id },
    });

    await world.db.delete(user).where(eq(user.id, transientStaff.id));
    const [afterDelete] = await world.db
      .select({ prizeUpdatedByUserId: resultAward.prizeUpdatedByUserId })
      .from(resultAward)
      .where(
        and(
          eq(resultAward.releaseId, releaseId),
          eq(resultAward.entryId, winner.entryId)
        )
      );
    expect(afterDelete?.prizeUpdatedByUserId).toBeNull();
  });

  it("serializes concurrent prize fulfillment updates on the same award row", async () => {
    const { competition, releaseId, winner, manager, reviewer } =
      await createPublishedPrizeRelease();

    const calls = await world.sql.begin(async (blocker) => {
      await blocker`select 1 from result_award where release_id = ${releaseId} and entry_id = ${winner.entryId} for update`;
      const first = manager.api.updateAwardPrizeFulfillment({
        competitionId: competition.id,
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "dispatched",
        trackingReference: "CONCURRENT-REF-1",
      });
      first.catch(() => {});
      await world.waitForLockWaiters(1);
      const second = reviewer.api.updateAwardPrizeFulfillment({
        competitionId: competition.id,
        releaseId,
        entryId: winner.entryId,
        prizeStatus: "delivered",
        fulfillmentNote: "Confirmed receipt",
      });
      second.catch(() => {});
      await world.waitForLockWaiters(2);
      return { first, second };
    });

    const [r1, r2] = await Promise.all([calls.first, calls.second]);
    expect(r1).toMatchObject({ ok: true });
    expect(r2).toMatchObject({ ok: true });

    const audits = await world.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "result_award"),
          eq(auditLog.entityId, `${releaseId}:${winner.entryId}`),
          eq(auditLog.action, "result_award.prize_fulfillment_updated")
        )
      );
    expect(audits).toHaveLength(2);
    const first = audits.find(
      (row) =>
        (row.before as { prizeStatus?: string } | null)?.prizeStatus ===
        "pending"
    );
    const second = audits.find((row) => row.id !== first?.id);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first!.after).toEqual(second!.before);
    // Neither concurrent write lost the other's tracking reference or note.
    expect(second!.after).toMatchObject({
      hasTrackingReference: true,
      hasNote: true,
    });
  });
});
