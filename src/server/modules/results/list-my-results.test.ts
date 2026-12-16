import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createHarness } from "@/test/harness";
import {
  certificate,
  entry,
  guardian,
  guardianLink,
  registration,
} from "../../db/schema";
import { uuidv7 } from "../../ids";
import { SEED_SCORING_COMPETITION } from "../../seed/competitions";
import { SEED_GUARDIANS } from "../../seed/guardians";
import { SEED_RESULTS } from "../../seed/results";
import { GUARDIAN_PURPOSE } from "../guardians/guardian-record";
import { scoringWorld, withdrawJudgedEntry } from "../judging/blind-testing";
import { managerOf, signedInWith } from "../judging/testing";

describe("listMyResults", () => {
  it("shows published results and issued certificates for the signed-in entrant and guardian, and hides others", async () => {
    const h = await createHarness();
    await h.seed.preview();
    await h.drain();

    const guardianActor = await h.signIn(SEED_GUARDIANS.guardian);
    const teenActor = await h.signIn(SEED_GUARDIANS.teen);
    const outsiderActor = await h.signIn(await h.seed.member());

    const guardianResults = await h.as(guardianActor).listMyResults();
    expect(guardianResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          whose: "child",
          participantName: "Rohan Desai",
          competition: expect.objectContaining({
            id: SEED_RESULTS.competitionId,
            slug: SEED_RESULTS.slug,
          }),
          outcome: "winner",
          awardBand: "first",
          certificates: expect.arrayContaining([
            expect.objectContaining({
              type: "winner",
              downloadable: true,
            }),
            expect.objectContaining({
              type: "participation",
              downloadable: true,
            }),
          ]),
        }),
      ])
    );

    const teenResults = await h.as(teenActor).listMyResults();
    expect(teenResults).toHaveLength(1);
    expect(teenResults[0]).toMatchObject({
      whose: "mine",
      participantName: "Rohan Desai",
      competition: {
        id: SEED_RESULTS.competitionId,
        slug: SEED_RESULTS.slug,
      },
      outcome: "winner",
      awardBand: "first",
    });

    // Someone unrelated never sees another person's results.
    expect(await h.as(outsiderActor).listMyResults()).toEqual([]);

    // Visitors and system processes are refused.
    await expect(h.as(h.visitor()).listMyResults()).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      h.as({ kind: "system", process: "worker" }).listMyResults()
    ).rejects.toMatchObject({ code: "forbidden" });

    // A registration match alone is insufficient for a certificate.
    const { registrationId, certificates } = teenResults[0]!;
    const winner = certificates.find((cert) => cert.type === "winner")!;
    const participation = certificates.find(
      (cert) => cert.type === "participation"
    )!;
    await h.db
      .update(certificate)
      .set({ participantProfileId: SEED_GUARDIANS.heldTeen.profileId })
      .where(eq(certificate.id, winner.id));
    await h.db
      .update(certificate)
      .set({ competitionId: SEED_SCORING_COMPETITION.id })
      .where(eq(certificate.id, participation.id));

    expect(await h.as(teenActor).listMyResults()).toMatchObject([
      { registrationId, outcome: "winner", certificates: [] },
    ]);
  });

  it("never shows unapproved, approved-but-unpublished, or rejected releases, and shows non-winning published entries", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const comp = w.school.competition;

    // Link each entry's profile to a verified guardian so they can read the dashboard.
    const winnerUser = await h.seed.member();
    const nonWinnerUser = await h.seed.member();
    const withdrawnEntryId = w.school.entryIds[3]!;
    const entries = await h.db
      .select({ id: entry.id, profileId: entry.participantProfileId })
      .from(entry)
      .where(inArray(entry.id, [w.entryId, w.otherEntryId, withdrawnEntryId]));
    const profiles = new Map(entries.map((row) => [row.id, row.profileId]));
    const now = h.clock.now();
    for (const [user, entryIds, name] of [
      [winnerUser, [w.entryId], "Winner Guardian"],
      [nonWinnerUser, [w.otherEntryId, withdrawnEntryId], "Other Guardian"],
    ] as const) {
      const guardianId = uuidv7(now);
      await h.db.insert(guardian).values({
        id: guardianId,
        userId: user.id,
        fullNameCiphertext: h.deps.cipher.encrypt(
          GUARDIAN_PURPOSE.fullName,
          name
        ),
        adultDeclaredAt: now,
        verifiedAt: now,
        verificationMethod: "email_otp",
        createdAt: now,
        updatedAt: now,
      });
      await h.db.insert(guardianLink).values(
        entryIds.map((entryId) => ({
          id: uuidv7(now),
          guardianId,
          participantProfileId: profiles.get(entryId)!,
          relationship: "parent" as const,
          createdAt: now,
        }))
      );
    }

    for (const [actor, entryCode, score] of [
      [w.judge, w.code, 9],
      [w.otherJudge, w.otherCode, 4],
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

    const manager = h.as(await signedInWith(h, managerOf(comp.id)));
    const reviewer = h.as(await signedInWith(h, managerOf(comp.id)));
    expect(
      await manager.lockJudgingRound({ roundId: w.roundId })
    ).toMatchObject({ ok: true });
    // Keep the first entry as winner and clear the second entry's award so we also cover non-winners.
    expect(
      await manager.tagRoundOutcomes({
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
            outcome: "none",
            awardPosition: null,
            suitableForAuction: false,
          },
        ],
      })
    ).toMatchObject({ ok: true });

    const winnerApi = h.as(await h.signIn(winnerUser));
    const nonWinnerApi = h.as(await h.signIn(nonWinnerUser));

    // Before preparing a release: empty.
    expect(await winnerApi.listMyResults()).toEqual([]);

    const publishAt = new Date(
      h.clock.now().getTime() + 20 * 60_000
    ).toISOString();
    const prepare = {
      competitionId: comp.id,
      sourceRoundId: w.roundId,
      publishAt,
      deliveryNote: "Prizes will be handed out at school.",
    };

    await withdrawJudgedEntry(h, withdrawnEntryId);

    // Pending approval: still empty.
    const first = await manager.prepareResultsRelease(prepare);
    if (!first.ok) throw Error(first.error);
    expect(await winnerApi.listMyResults()).toEqual([]);

    // Rejected release: still empty.
    expect(
      await reviewer.rejectResultsRelease({
        competitionId: comp.id,
        releaseId: first.releaseId,
      })
    ).toMatchObject({ ok: true });
    expect(await winnerApi.listMyResults()).toEqual([]);

    // Approved but not yet published: still empty.
    const second = await manager.prepareResultsRelease(prepare);
    if (!second.ok) throw Error(second.error);
    expect(
      await reviewer.approveResultsRelease({
        competitionId: comp.id,
        releaseId: second.releaseId,
      })
    ).toMatchObject({ ok: true });
    expect(await winnerApi.listMyResults()).toEqual([]);

    // Publish at the scheduled instant and drain certificates.
    h.clock.set(new Date(publishAt));
    await h.drain();

    const winnerRows = await winnerApi.listMyResults();
    expect(winnerRows).toHaveLength(1);
    expect(winnerRows[0]).toMatchObject({
      entryId: w.entryId,
      entryCode: w.code,
      whose: "child",
      competition: { id: comp.id, slug: comp.slug },
      outcome: "winner",
      awardBand: "first",
      awardPosition: 1,
      certificates: expect.arrayContaining([
        expect.objectContaining({ type: "winner", downloadable: true }),
      ]),
    });

    const nonWinnerRows = await nonWinnerApi.listMyResults();
    expect(nonWinnerRows).toHaveLength(1);
    expect(nonWinnerRows[0]).toMatchObject({
      entryId: w.otherEntryId,
      entryCode: w.otherCode,
      whose: "child",
      competition: { id: comp.id, slug: comp.slug },
      outcome: "none",
      awardBand: null,
      awardPosition: null,
      certificates: expect.arrayContaining([
        expect.objectContaining({ type: "participation", downloadable: true }),
      ]),
    });

    // Neither sees the other's entry.
    expect(winnerRows.map((r) => r.entryId)).not.toContain(w.otherEntryId);
    expect(nonWinnerRows.map((r) => r.entryId)).not.toContain(w.entryId);

    await h.db
      .update(registration)
      .set({ status: "withdrawn" })
      .where(eq(registration.id, nonWinnerRows[0]!.registrationId));
    expect(await nonWinnerApi.listMyResults()).toEqual([]);

    await withdrawJudgedEntry(h, w.entryId);
    expect(await winnerApi.listMyResults()).toMatchObject([
      { entryId: w.entryId, outcome: "winner", awardBand: "first" },
    ]);
  });
});
