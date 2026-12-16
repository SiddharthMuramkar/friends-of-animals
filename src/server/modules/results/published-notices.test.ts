import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  competition,
  entry,
  participantProfile,
  user,
} from "@/server/db/schema";
import {
  confirmedAdult,
  submittedImage,
} from "@/server/modules/entries/testing";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import {
  recordParticipationWithdrawal,
  scoringWorld,
} from "@/server/modules/judging/blind-testing";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import { adultForm } from "@/server/modules/participants/testing";
import { PROFILE_PURPOSE } from "@/server/modules/registration/student-profile";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "@/server/modules/verification/testing";
import { createHarness, type Harness } from "@/test/harness";

function nonAuthEmails(h: Harness, since: number) {
  return h.email.sent
    .slice(since)
    .filter((m) => m.subject !== "Your Friends of Animals sign-in code");
}

describe("results published notices for all participants and schools (D7)", () => {
  it("notifies winners, non-winners, and school admins/coordinators once each, and sends nothing before approval & publish", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const comp = w.school.competition;

    // Add a separate institution_admin and also grant institution_admin to the existing coordinator
    // so we verify admin-only recipients and deduplication for dual-role users.
    const schoolAdmin = await h.seed.member({
      name: "Principal Rao",
      email: "principal-d7@example.test",
    });
    await h.seed.grant(schoolAdmin, {
      role: "institution_admin",
      scope: { type: "institution", id: w.school.institutionId },
    });
    const [coordUser] = await h.db
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(eq(user.id, w.school.coordinator.userId));
    await h.seed.grant(
      { id: coordUser!.id },
      {
        role: "institution_admin",
        scope: { type: "institution", id: w.school.institutionId },
      }
    );

    // Score and lock round (students 1 and 2 win first/second; student 3 is a confirmed non-winner).
    for (const [actor, entryCode, score] of [
      [w.judge, w.code, 9],
      [w.otherJudge, w.otherCode, 6],
    ] as const) {
      const detail = await h
        .as(actor)
        .getBlindEntry({ roundId: w.roundId, entryCode });
      if (!detail.ok) throw new Error(detail.error);
      expect(
        await h.as(actor).saveScoreSheet({
          roundId: w.roundId,
          entryCode,
          baseVersion: detail.sheet.version,
          scores: Object.fromEntries(detail.criteria.map((c) => [c.id, score])),
        })
      ).toMatchObject({ ok: true });
    }
    h.clock.advance({ days: 20 });
    await h.drain();

    const manager = await signedInWith(h, managerOf(comp.id));
    const api = h.as(manager);
    expect(await api.lockJudgingRound({ roundId: w.roundId })).toMatchObject({
      ok: true,
    });

    const publishAt = new Date(
      h.clock.now().getTime() + 20 * 60_000
    ).toISOString();
    const prepare = {
      competitionId: comp.id,
      sourceRoundId: w.roundId,
      publishAt,
      deliveryNote: "Trophies will be sent to the school.",
    };
    const markBeforePrepare = h.email.sent.length;
    const prepared = await api.prepareResultsRelease(prepare);
    if (!prepared.ok) throw new Error(prepared.error);

    // Nothing goes out while pending approval.
    await h.drain();
    const pendingEmails = nonAuthEmails(h, markBeforePrepare);
    expect(
      pendingEmails.filter((m) => /results|recognition/i.test(m.subject))
    ).toEqual([]);

    // Approve by a second stepped-up staff member; still nothing before publishAt.
    const reviewer = h.as(await signedInWith(h, managerOf(comp.id)));
    expect(
      await reviewer.approveResultsRelease({
        competitionId: comp.id,
        releaseId: prepared.releaseId,
      })
    ).toMatchObject({ ok: true, status: "approved" });
    await h.drain();
    expect(
      nonAuthEmails(h, markBeforePrepare).filter((m) =>
        /results|recognition/i.test(m.subject)
      )
    ).toEqual([]);

    // Decrypt all 3 students' guardian emails.
    const guardianEmails = new Map<number, string>();
    for (const idx of [1, 2, 3] as const) {
      const [row] = await h.db
        .select({ email: participantProfile.guardianEmailCiphertext })
        .from(entry)
        .innerJoin(
          participantProfile,
          eq(participantProfile.id, entry.participantProfileId)
        )
        .where(eq(entry.id, w.school.entryIds[idx]!));
      guardianEmails.set(
        idx,
        h.deps.cipher.decrypt(PROFILE_PURPOSE.guardianEmail, row!.email!)
      );
    }

    const markBeforePublish = h.email.sent.length;
    h.clock.set(new Date(publishAt));
    await h.drain();

    const sent = nonAuthEmails(h, markBeforePublish);
    const expectedLink = `/competitions/${comp.slug}/results`;

    // Winners (students 1 and 2) keep their prize notice only, and do NOT get the non-winner notice.
    for (const winnerIdx of [1, 2] as const) {
      const to = guardianEmails.get(winnerIdx)!;
      const prizeEmails = sent.filter(
        (m) => m.to === to && m.subject.includes("Recognition at")
      );
      const nonWinnerEmails = sent.filter(
        (m) => m.to === to && /results are out/i.test(m.subject)
      );
      expect(prizeEmails).toHaveLength(1);
      expect(nonWinnerEmails).toHaveLength(0);
    }

    // Non-winner (student 3) gets exactly ONE "results are out, thanks for taking part" notice with link.
    const nonWinnerTo = guardianEmails.get(3)!;
    const nonWinnerNotices = sent.filter(
      (m) => m.to === nonWinnerTo && /results/i.test(m.subject)
    );
    expect(nonWinnerNotices).toHaveLength(1);
    expect(nonWinnerNotices[0]?.text).toContain(expectedLink);
    expect(nonWinnerNotices[0]?.text).toMatch(/thank/i);

    // School coordinator (who also holds institution_admin) and separate institution_admin
    // each get exactly ONE school results notice with link (deduplicated per person).
    for (const schoolEmail of [coordUser!.email, schoolAdmin.email]) {
      const notices = sent.filter(
        (m) => m.to === schoolEmail && /results/i.test(m.subject)
      );
      expect(notices).toHaveLength(1);
      expect(notices[0]?.text).toContain(expectedLink);
    }
    const adminInbox = await h.as(await h.signIn(schoolAdmin)).listInbox();
    expect(adminInbox).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.stringContaining(expectedLink),
        }),
      ])
    );
  });

  it("notifies solo adult non-winners (and skips withdrawn entrants) when results are published", async () => {
    const h = await createHarness();
    const winnerAdult = await confirmedAdult(h, {
      fee: 0n,
      disciplines: ["photography"],
      ageGroups: [
        { label: "6–12", minAge: 6, maxAge: 12 },
        { label: "13–17", minAge: 13, maxAge: 17 },
        { label: "Adults", minAge: 18, maxAge: 99 },
      ],
    });
    const winnerCode = await submittedImage(h, winnerAdult);
    await h.drain();
    const winnerEntryId = await entryIdOf(h, winnerCode);

    // Second adult (non-winner, never submitted an entry or didn't win).
    const nonWinnerMember = await h.seed.member({
      name: "Devika Menon",
      email: "devika-d7@example.test",
    });
    const nonWinnerActor = await h.signIn(nonWinnerMember);
    const nonWinnerReg = await h
      .as(nonWinnerActor)
      .registerAsIndividual(
        adultForm(winnerAdult.competition, { fullName: "Devika Menon" })
      );
    if (!nonWinnerReg.ok) throw new Error(JSON.stringify(nonWinnerReg));
    expect(
      await h
        .as(nonWinnerActor)
        .payForMyRegistration({ registrationId: nonWinnerReg.registrationId })
    ).toMatchObject({ ok: true });

    // Third adult who withdraws participation before publication.
    const withdrawnMember = await h.seed.member({
      name: "Kiran Joshi",
      email: "kiran-withdrawn-d7@example.test",
    });
    const withdrawnActor = await h.signIn(withdrawnMember);
    const withdrawnReg = await h
      .as(withdrawnActor)
      .registerAsIndividual(
        adultForm(winnerAdult.competition, { fullName: "Kiran Joshi" })
      );
    if (!withdrawnReg.ok) throw new Error(JSON.stringify(withdrawnReg));
    expect(
      await h
        .as(withdrawnActor)
        .payForMyRegistration({ registrationId: withdrawnReg.registrationId })
    ).toMatchObject({ ok: true });
    await recordParticipationWithdrawal(h, withdrawnReg.registrationId);

    // Publish rubric, advance to foa_judging, verify winner, score & lock, publish results.
    const manager = await signedInWith(
      h,
      managerOf(winnerAdult.competition.id)
    );
    const staff = h.as(manager);
    const draft = await staff.createRubricDraft({
      competitionId: winnerAdult.competition.id,
      discipline: "photography",
    });
    if (!draft.ok) throw new Error(draft.error);
    expect(
      await staff.publishRubric({ rubricId: draft.rubric.id })
    ).toMatchObject({ ok: true });
    await closeSubmissions(h, 101);
    const [compRow] = await h.db
      .select({ status: competition.status, slug: competition.slug })
      .from(competition)
      .where(eq(competition.id, winnerAdult.competition.id));
    expect(compRow?.status).toBe("foa_judging");

    const verifier = h.as(await signedInVerifier(h));
    expect(
      await verifier.verifyEntry({ entryId: winnerEntryId })
    ).toMatchObject({ ok: true });
    const round = await staff.createJudgingRound({
      competitionId: winnerAdult.competition.id,
      name: "Final",
      judgesPhysical: false,
    });
    if (!round.ok) throw new Error(round.error);
    expect(
      await staff.admitToPool({
        roundId: round.roundId,
        entryIds: [winnerEntryId],
      })
    ).toMatchObject({ ok: true, admitted: 1 });

    const judgeUser = await h.seed.member();
    await h.seed.grant(judgeUser, {
      role: "judge",
      scope: { type: "round", id: round.roundId },
    });
    const judgeActor = await h.signIn(judgeUser);
    const docBody = {
      short: [["Terms"]],
      sections: [{ id: "s", title: "S", blocks: [{ p: ["T"] }] }],
    };
    const conduct = await insertConsentDocumentVersion(
      h.db,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "judge_conduct",
        title: null,
        body: docBody,
        legalRevisionId: null,
      }
    );
    const conf = await insertConsentDocumentVersion(
      h.db,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "judge_confidentiality",
        title: null,
        body: docBody,
        legalRevisionId: null,
      }
    );
    await h.as(judgeActor).acceptJudgeTerms({
      roundId: round.roundId,
      conductDocumentId: conduct.id,
      confidentialityDocumentId: conf.id,
    });
    await h.as(judgeActor).declareConflicts({
      roundId: round.roundId,
      declaration: { none: true },
    });
    await staff.assignEntries({
      roundId: round.roundId,
      judgeUserId: judgeUser.id,
      entryIds: [winnerEntryId],
    });
    await staff.openJudgingRound({ roundId: round.roundId });
    const detail = await h
      .as(judgeActor)
      .getBlindEntry({ roundId: round.roundId, entryCode: winnerCode });
    if (!detail.ok) throw new Error(detail.error);
    await h.as(judgeActor).saveScoreSheet({
      roundId: round.roundId,
      entryCode: winnerCode,
      baseVersion: 0,
      scores: Object.fromEntries(detail.criteria.map((c) => [c.id, 9])),
    });
    expect(
      await staff.lockJudgingRound({ roundId: round.roundId })
    ).toMatchObject({ ok: true });

    const publishAt = new Date(
      h.clock.now().getTime() + 10 * 60_000
    ).toISOString();
    const prepared = await staff.prepareResultsRelease({
      competitionId: winnerAdult.competition.id,
      sourceRoundId: round.roundId,
      publishAt,
      deliveryNote: "Prizes ship next month.",
    });
    if (!prepared.ok) throw new Error(prepared.error);
    const reviewer = h.as(
      await signedInWith(h, managerOf(winnerAdult.competition.id))
    );
    expect(
      await reviewer.approveResultsRelease({
        competitionId: winnerAdult.competition.id,
        releaseId: prepared.releaseId,
      })
    ).toMatchObject({ ok: true });

    const mark = h.email.sent.length;
    h.clock.set(new Date(publishAt));
    await h.drain();

    const sent = nonAuthEmails(h, mark);
    const expectedLink = `/competitions/${compRow!.slug}/results`;

    // Winner gets prize notice only.
    expect(
      sent.filter(
        (m) =>
          m.to === winnerAdult.email && m.subject.includes("Recognition at")
      )
    ).toHaveLength(1);
    expect(
      sent.filter(
        (m) => m.to === winnerAdult.email && /results are out/i.test(m.subject)
      )
    ).toHaveLength(0);

    // Non-winner solo adult gets email + inbox results notice with link.
    const nonWinnerEmails = sent.filter(
      (m) => m.to === nonWinnerMember.email && /results/i.test(m.subject)
    );
    expect(nonWinnerEmails).toHaveLength(1);
    expect(nonWinnerEmails[0]?.text).toContain(expectedLink);
    expect(await h.as(nonWinnerActor).listInbox()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.stringContaining(expectedLink),
        }),
      ])
    );

    // Withdrawn participant gets nothing.
    expect(sent.filter((m) => m.to === withdrawnMember.email)).toHaveLength(0);
  });
});
