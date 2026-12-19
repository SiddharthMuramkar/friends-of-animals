import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/server/actor";
import { createHarness, type Harness } from "@/test/harness";
import {
  auditLog,
  competitionAwardScheme,
  entry,
  resultAward,
  resultRelease,
} from "../../db/schema";
import { scoringWorld } from "../judging/blind-testing";
import { managerOf, signedInWith } from "../judging/testing";
import { collectSubjectData } from "../privacy/requests/subject-data/collect";
import { publishedResults } from "./read-published";
import { snapshotHash } from "./releases";

const worker = { kind: "system", process: "worker" } as const;

function userIdOf(actor: Actor): string {
  if (actor.kind !== "user") throw new Error("Expected signed-in user actor");
  return actor.userId;
}

async function publishedPrizeWorld(h: Harness) {
  const w = await scoringWorld(h);
  const comp = w.school.competition;
  for (const [actor, entryCode, score] of [
    [w.judge, w.code, 9],
    [w.otherJudge, w.otherCode, 6],
  ] as const) {
    const detail = await h
      .as(actor)
      .getBlindEntry({ roundId: w.roundId, entryCode });
    if (!detail.ok) throw Error(detail.error);
    expect(
      await h.as(actor).saveScoreSheet({
        roundId: w.roundId,
        entryCode,
        baseVersion: detail.sheet.version,
        scores: Object.fromEntries(detail.criteria.map((c) => [c.id, score])),
      })
    ).toMatchObject({ ok: true, progress: "complete" });
  }
  h.clock.advance({ days: 20 });
  await h.drain();

  const managerActor = await signedInWith(h, managerOf(comp.id));
  const managerUserId = userIdOf(managerActor);
  const manager = h.as(managerActor);
  const reviewerActor = await signedInWith(h, managerOf(comp.id));
  const reviewer = h.as(reviewerActor);

  // Give first place a prize and leave second place without one.
  await h.db
    .insert(competitionAwardScheme)
    .values({
      competitionId: comp.id,
      round: "foa_final",
      scheme: "ranked_123",
      prizes: { first: "Gold-coloured FOA trophy" },
      updatedByUserId: managerUserId,
      updatedAt: h.clock.now(),
    })
    .onConflictDoUpdate({
      target: [
        competitionAwardScheme.competitionId,
        competitionAwardScheme.round,
      ],
      set: {
        scheme: "ranked_123",
        prizes: { first: "Gold-coloured FOA trophy" },
        updatedByUserId: managerUserId,
        updatedAt: h.clock.now(),
      },
    });

  expect(await manager.lockJudgingRound({ roundId: w.roundId })).toMatchObject({
    ok: true,
    rankedCount: 2,
  });

  const publishAt = new Date(
    h.clock.now().getTime() + 10 * 60_000
  ).toISOString();
  const prepared = await manager.prepareResultsRelease({
    competitionId: comp.id,
    sourceRoundId: w.roundId,
    publishAt,
    deliveryNote: "FOA will send prizes directly to each winner.",
  });
  if (!prepared.ok) throw Error(prepared.error);

  return {
    w,
    comp,
    managerActor,
    managerUserId,
    manager,
    reviewerActor,
    reviewer,
    releaseId: prepared.releaseId,
    publishAt,
  };
}

describe("prize fulfillment tracking", () => {
  it("sets initial status from prize presence, guards unpublished releases and enforces authorization", async () => {
    const h = await createHarness();
    const { w, comp, manager, reviewer, releaseId, publishAt } =
      await publishedPrizeWorld(h);

    const beforePublish = await manager.getResultsRelease({
      competitionId: comp.id,
    });
    expect(beforePublish).toMatchObject({
      ok: true,
      totalAwards: 2,
      prizeSummary: {
        total: 2,
        pending: 1,
        dispatched: 0,
        delivered: 0,
        not_applicable: 1,
      },
      awards: [
        {
          entryId: w.entryId,
          entryCode: w.code,
          prize: "Gold-coloured FOA trophy",
          prizeStatus: "pending",
          prizeTrackingReference: null,
          prizeFulfillmentNote: null,
          prizeDispatchedAt: null,
          prizeDeliveredAt: null,
        },
        {
          entryId: w.otherEntryId,
          entryCode: w.otherCode,
          prize: null,
          prizeStatus: "not_applicable",
        },
      ],
    });

    // Filtering works while preserving summary counts over all awards.
    const onlyPending = await manager.getResultsRelease({
      competitionId: comp.id,
      prizeStatus: "pending",
    });
    expect(onlyPending).toMatchObject({
      ok: true,
      totalAwards: 2,
      prizeSummary: {
        total: 2,
        pending: 1,
        dispatched: 0,
        delivered: 0,
        not_applicable: 1,
      },
      awards: [{ entryId: w.entryId, prizeStatus: "pending" }],
    });

    const updateInput = {
      competitionId: comp.id,
      releaseId,
      entryId: w.entryId,
      prizeStatus: "dispatched" as const,
      trackingReference: "BLUEDART-001",
    };

    // Unprivileged actors and wrong-competition managers are refused.
    const visitor = h.as(h.visitor());
    const member = h.as(await h.signIn(await h.seed.member()));
    const otherManager = h.as(
      await signedInWith(h, managerOf("01938a00-0000-7000-8000-000000000009"))
    );
    await expect(
      visitor.updateAwardPrizeFulfillment(updateInput)
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      member.updateAwardPrizeFulfillment(updateInput)
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      otherManager.updateAwardPrizeFulfillment(updateInput)
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      h.as(worker).updateAwardPrizeFulfillment(updateInput)
    ).rejects.toMatchObject({ code: "forbidden" });

    // Refused while pending_approval or approved.
    expect(await manager.updateAwardPrizeFulfillment(updateInput)).toEqual({
      ok: false,
      error: "release_not_published",
    });
    expect(
      await reviewer.approveResultsRelease({
        competitionId: comp.id,
        releaseId,
      })
    ).toMatchObject({ ok: true });
    expect(await manager.updateAwardPrizeFulfillment(updateInput)).toEqual({
      ok: false,
      error: "release_not_published",
    });

    // Publish and confirm staff_admin & super_admin can also update.
    h.clock.set(new Date(publishAt));
    await h.drain();
    const staffAdminActor = await signedInWith(h, {
      role: "staff_admin",
      scope: { type: "global" },
    });
    const superAdminActor = await signedInWith(h, {
      role: "super_admin",
      scope: { type: "global" },
    });
    expect(
      await h.as(staffAdminActor).updateAwardPrizeFulfillment(updateInput)
    ).toMatchObject({
      ok: true,
      award: {
        prizeStatus: "dispatched",
        prizeTrackingReference: "BLUEDART-001",
        prizeUpdatedByUserId: userIdOf(staffAdminActor),
      },
    });
    expect(
      await h.as(superAdminActor).updateAwardPrizeFulfillment({
        competitionId: comp.id,
        releaseId,
        entryId: w.entryId,
        prizeStatus: "delivered",
      })
    ).toMatchObject({
      ok: true,
      award: {
        prizeStatus: "delivered",
        prizeTrackingReference: "BLUEDART-001",
        prizeUpdatedByUserId: userIdOf(superAdminActor),
      },
    });
  });

  it("tracks transitions, timestamps, validation, audited privacy-safe logs, snapshotHash stability and public isolation", async () => {
    const h = await createHarness();
    const { w, comp, managerUserId, manager, reviewer, releaseId, publishAt } =
      await publishedPrizeWorld(h);

    expect(
      await reviewer.approveResultsRelease({
        competitionId: comp.id,
        releaseId,
      })
    ).toMatchObject({ ok: true });
    h.clock.set(new Date(publishAt));
    await h.drain();

    // Validation errors
    expect(
      await manager.updateAwardPrizeFulfillment({
        competitionId: comp.id,
        releaseId,
        entryId: w.entryId,
        prizeStatus: "dispatched",
        trackingReference: "x".repeat(201),
      })
    ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(
      await manager.updateAwardPrizeFulfillment({
        competitionId: comp.id,
        releaseId,
        entryId: w.entryId,
        prizeStatus: "dispatched",
        trackingReference: "BAD\nREF",
      })
    ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(
      await manager.updateAwardPrizeFulfillment({
        competitionId: comp.id,
        releaseId,
        entryId: w.entryId,
        prizeStatus: "dispatched",
        fulfillmentNote: "n".repeat(501),
      })
    ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(
      await manager.updateAwardPrizeFulfillment({
        competitionId: comp.id,
        releaseId,
        entryId: w.entryId,
        prizeStatus: "dispatched",
        fulfillmentNote: "Bad\u0000note",
      })
    ).toMatchObject({ ok: false, error: "invalid_input" });

    // Unknown entry returns not_found
    expect(
      await manager.updateAwardPrizeFulfillment({
        competitionId: comp.id,
        releaseId,
        entryId: "01938a00-0000-7000-8000-000000009999",
        prizeStatus: "dispatched",
      })
    ).toEqual({ ok: false, error: "not_found" });

    // 1) pending -> dispatched
    h.clock.advance({ hours: 2 });
    const dispatchedAt = h.clock.now();
    const secretRef = "SPEEDPOST-IN-778899";
    const secretNote = "Handed to courier desk, call guardian on arrival";
    const step1 = await manager.updateAwardPrizeFulfillment({
      competitionId: comp.id,
      releaseId,
      entryId: w.entryId,
      prizeStatus: "dispatched",
      trackingReference: `  ${secretRef}  `,
      fulfillmentNote: `  ${secretNote}  `,
    });
    expect(step1).toEqual({
      ok: true,
      award: {
        releaseId,
        entryId: w.entryId,
        prizeStatus: "dispatched",
        prizeTrackingReference: secretRef,
        prizeFulfillmentNote: secretNote,
        prizeDispatchedAt: dispatchedAt,
        prizeDeliveredAt: null,
        prizeUpdatedByUserId: managerUserId,
      },
    });

    // 2) dispatched -> delivered at later instant preserves dispatchedAt and tracking ref when omitted
    h.clock.advance({ days: 3 });
    const deliveredAt = h.clock.now();
    const step2 = await manager.updateAwardPrizeFulfillment({
      competitionId: comp.id,
      releaseId,
      entryId: w.entryId,
      prizeStatus: "delivered",
    });
    expect(step2).toEqual({
      ok: true,
      award: {
        releaseId,
        entryId: w.entryId,
        prizeStatus: "delivered",
        prizeTrackingReference: secretRef,
        prizeFulfillmentNote: secretNote,
        prizeDispatchedAt: dispatchedAt,
        prizeDeliveredAt: deliveredAt,
        prizeUpdatedByUserId: managerUserId,
      },
    });

    // Verify summary and filtering after delivery
    expect(
      await manager.getResultsRelease({
        competitionId: comp.id,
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
      awards: [
        {
          entryId: w.entryId,
          prizeStatus: "delivered",
          prizeTrackingReference: secretRef,
          prizeFulfillmentNote: secretNote,
          prizeDispatchedAt: dispatchedAt,
          prizeDeliveredAt: deliveredAt,
        },
      ],
    });

    // snapshotHash() remains identical to release.contentHash after fulfillment updates!
    const [releaseRow] = await h.db
      .select()
      .from(resultRelease)
      .where(eq(resultRelease.id, releaseId));
    const awardLines = await h.db
      .select()
      .from(resultAward)
      .where(eq(resultAward.releaseId, releaseId));
    expect(snapshotHash(releaseRow!, awardLines)).toBe(releaseRow!.contentHash);

    // Audit log records metadata without raw tracking ref or free-text note.
    const audits = await h.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "result_award"),
          eq(auditLog.entityId, `${releaseId}:${w.entryId}`),
          eq(auditLog.action, "result_award.prize_fulfillment_updated")
        )
      )
      .orderBy(asc(auditLog.occurredAt));
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "result_award.prize_fulfillment_updated",
      before: {
        prizeStatus: "pending",
        prizeDispatchedAt: null,
        prizeDeliveredAt: null,
        hasTrackingReference: false,
        hasNote: false,
      },
      after: {
        prizeStatus: "dispatched",
        prizeDispatchedAt: dispatchedAt.toISOString(),
        prizeDeliveredAt: null,
        hasTrackingReference: true,
        hasNote: true,
      },
    });
    expect(audits[1]).toMatchObject({
      before: {
        prizeStatus: "dispatched",
        prizeDispatchedAt: dispatchedAt.toISOString(),
        prizeDeliveredAt: null,
        hasTrackingReference: true,
        hasNote: true,
      },
      after: {
        prizeStatus: "delivered",
        prizeDispatchedAt: dispatchedAt.toISOString(),
        prizeDeliveredAt: deliveredAt.toISOString(),
        hasTrackingReference: true,
        hasNote: true,
      },
    });
    const auditJson = JSON.stringify(audits);
    expect(auditJson).not.toContain(secretRef);
    expect(auditJson).not.toContain(secretNote);

    // Public results and published projection never expose courier/shipping notes.
    const publicView = await h
      .as(h.visitor())
      .getPublicResults({ slug: comp.slug });
    expect(JSON.stringify(publicView)).not.toContain(secretRef);
    expect(JSON.stringify(publicView)).not.toContain(secretNote);
    expect(JSON.stringify(publicView)).not.toContain("prizeStatus");

    const publishedProjection = await publishedResults(h.db, comp.id);
    expect(JSON.stringify(publishedProjection)).not.toContain(secretRef);
    expect(JSON.stringify(publishedProjection)).not.toContain(secretNote);

    // Subject data export withholds staff actor id (prize_updated_by_user_id).
    const [subject] = await h.db
      .select({ profileId: entry.participantProfileId })
      .from(entry)
      .where(eq(entry.id, w.entryId));
    const subjectExport = await collectSubjectData(h.deps, {
      subject: { kind: "participant_profile", id: subject!.profileId },
      scope: { userIds: [], profileIds: [subject!.profileId] },
      reference: "TEST-PRIZE-EXPORT",
      generatedAt: h.clock.now(),
    });
    expect(subjectExport.document.sections.result_award).toHaveLength(1);
    expect(subjectExport.document.sections.result_award![0]).not.toHaveProperty(
      "prize_updated_by_user_id"
    );

    // 3) Resetting to pending clears timestamps, and empty strings clear ref & note.
    const step3 = await manager.updateAwardPrizeFulfillment({
      competitionId: comp.id,
      releaseId,
      entryId: w.entryId,
      prizeStatus: "pending",
      trackingReference: "",
      fulfillmentNote: null,
    });
    expect(step3).toEqual({
      ok: true,
      award: {
        releaseId,
        entryId: w.entryId,
        prizeStatus: "pending",
        prizeTrackingReference: null,
        prizeFulfillmentNote: null,
        prizeDispatchedAt: null,
        prizeDeliveredAt: null,
        prizeUpdatedByUserId: managerUserId,
      },
    });
  });
});
