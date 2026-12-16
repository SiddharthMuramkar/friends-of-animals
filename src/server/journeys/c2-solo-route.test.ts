import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { competition, entry } from "@/server/db/schema";
import type { CompetitionFields } from "@/server/modules/competitions";
import { completeFields } from "@/server/modules/competitions/testing";
import { INDIVIDUAL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import { publishNextVersion } from "@/server/modules/consent/testing";
import { PHOTO } from "@/server/modules/entries/testing";
import { publishedDocument } from "@/server/modules/participants/testing";
import { createHarness } from "@/test/harness";

const KEY_DATES: CompetitionFields["keyDates"] = {
  registration_opens: "2027-02-01T09:00",
  registration_closes: "2027-02-20T18:00",
  submissions_close: "2027-02-28T23:59",
};

const REG_OPENS = new Date("2027-02-01T03:30:00.000Z");
const REG_CLOSES = new Date("2027-02-20T12:30:00.000Z");
const SUBMISSIONS_CLOSE = new Date("2027-02-28T18:29:00.000Z");

const INVITATION_TOKEN = /\/invitations\/([\w-]{43})(?![\w-])/;
const JUDGE_INVITATION_TOKEN = /\/judge\/invitations\/([\w-]{43})(?![\w-])/;

describe("C2: solo-only contest, start to finish", () => {
  it("runs a free individuals-only contest for an adult and a 13–17-year-old through A1 schedule advance, judging, results, certificates and A5 dashboard results", async () => {
    const h = await createHarness();
    await h.settings.set(INDIVIDUAL_CHILD_ROUTE, true);

    // Publish legal, consent and judge onboarding documents.
    const termsDocId = await publishedDocument(h, "competition_terms");
    const privacyDocId = await publishedDocument(h, "privacy_notice");
    const participationDoc = await publishNextVersion(h, "participation");
    await publishNextVersion(h, "public_display");
    const judgeDocBody = {
      short: [["Judge terms"]],
      sections: [
        {
          id: "terms",
          title: "Terms",
          blocks: [{ p: ["Sample judge terms"] }],
        },
      ],
    };
    const judgeConductDoc = await insertConsentDocumentVersion(
      h.db,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "judge_conduct",
        title: "Judge Conduct",
        body: judgeDocBody,
        legalRevisionId: null,
      }
    );
    const judgeConfidentialityDoc = await insertConsentDocumentVersion(
      h.db,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "judge_confidentiality",
        title: "Judge Confidentiality",
        body: judgeDocBody,
        legalRevisionId: null,
      }
    );

    // 1. Create and publish an individuals-only contest (fee 0, originals not required).
    const manager1User = await h.seed.member({
      name: "Sonal Deshpande",
      email: "sonal.manager@example.com",
    });
    await h.seed.grant(manager1User, {
      role: "competition_manager",
      scope: { type: "global" },
    });
    const manager1 = await h.signIn(manager1User);

    const created = await h.as(manager1).createCompetition(
      completeFields({
        code: "SOLO27",
        name: "Solo Animal Frames",
        participation: "individuals",
        disciplines: ["photography"],
        ageGroups: [
          { label: "13–17", minAge: 13, maxAge: 17 },
          { label: "Adults", minAge: 18, maxAge: 99 },
        ],
        categories: [
          { discipline: "photography", ageGroup: "13–17" },
          { discipline: "photography", ageGroup: "Adults" },
        ],
        ageCutoffDate: "2027-06-01",
        physicalArtwork: { kind: "not_required" },
        publicDisplay: true,
        auctionPermitted: false,
        keyDates: KEY_DATES,
      })
    );
    if (!created.ok) {
      throw new Error(`createCompetition failed: ${JSON.stringify(created)}`);
    }
    const { id: competitionId, slug } = created.competition;

    // Pin required legal/consent docs and set fee 0 before publishing (D23-compatible).
    for (const purpose of [
      "competition_terms",
      "privacy_notice",
      "participation",
      "public_display",
    ] as const) {
      expect(
        await h.as(manager1).attachConsentDocument({ competitionId, purpose })
      ).toMatchObject({ ok: true });
    }
    expect(
      await h.as(manager1).setCompetitionFees({ competitionId, free: true })
    ).toEqual({ ok: true, changed: true });

    const rubricDraft = await h
      .as(manager1)
      .createRubricDraft({ competitionId, discipline: "photography" });
    if (!rubricDraft.ok) {
      throw new Error(`createRubricDraft failed: ${rubricDraft.error}`);
    }
    expect(
      await h.as(manager1).publishRubric({ rubricId: rubricDraft.rubric.id })
    ).toMatchObject({ ok: true });

    expect(
      await h.as(manager1).publishCompetition({ competitionId })
    ).toMatchObject({ ok: true });

    // Open registration via the real schedule.
    h.clock.set(REG_OPENS);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("registration_open");

    // 2. Adult solo entrant registers, confirms (fee 0) and uploads an entry.
    const adultUser = await h.seed.member({
      name: "Ananya Rao",
      email: "ananya.rao@example.com",
    });
    const adultActor = await h.signIn(adultUser);
    const adultReg = await h.as(adultActor).registerAsIndividual({
      competitionSlug: slug,
      fullName: "Ananya Rao",
      dateOfBirth: "1995-03-10",
      phone: "9999900201",
      pinCode: "411038",
      city: "Pune",
      state: "Maharashtra",
      country: "IN",
      schoolName: "",
      consents: [termsDocId, privacyDocId],
    });
    if (!adultReg.ok) {
      throw new Error(
        `adult registerAsIndividual failed: ${JSON.stringify(adultReg)}`
      );
    }
    expect(adultReg.status).toBe("pending_payment");

    expect(
      await h
        .as(adultActor)
        .payForMyRegistration({ registrationId: adultReg.registrationId })
    ).toMatchObject({ ok: true, kind: "confirmed_free" });

    const adultStarted = await h.as(adultActor).startEntryUpload({
      registrationId: adultReg.registrationId,
      discipline: "photography",
      file: {
        name: "morning-dog.jpg",
        type: "image/jpeg",
        size: PHOTO.length,
      },
    });
    if (!adultStarted.ok) {
      throw new Error(
        `adult startEntryUpload failed: ${JSON.stringify(adultStarted)}`
      );
    }
    expect(
      await h.storage.put(adultStarted.uploadUrl, PHOTO, adultStarted.headers)
    ).toMatchObject({ ok: true });
    const adultCompleted = await h.as(adultActor).completeEntryUpload({
      registrationId: adultReg.registrationId,
      discipline: "photography",
      fileId: adultStarted.fileId,
      title: "Morning Sun at the Tea Stall",
      description: "A friendly neighbourhood dog greeting commuters.",
    });
    if (!adultCompleted.ok) {
      throw new Error(
        `adult completeEntryUpload failed: ${JSON.stringify(adultCompleted)}`
      );
    }

    // 3. 13–17-year-old entrant with a verified guardian registers, confirms free and uploads.
    const guardianUser = await h.seed.member({
      name: "Priya Nair",
      email: "priya.nair@example.com",
    });
    const guardianActor = await h.signIn(guardianUser);
    expect(
      await h
        .as(guardianActor)
        .registerAsGuardian({ fullName: "Priya Nair", adultDeclared: true })
    ).toMatchObject({ ok: true });
    expect(await h.as(guardianActor).startGuardianVerification()).toMatchObject(
      { ok: true }
    );
    const guardianOtp = h.email.codeFor(guardianUser.email);
    expect(guardianOtp).toMatch(/^\d{6}$/);
    expect(
      await h
        .as(guardianActor)
        .confirmGuardianVerification({ code: guardianOtp! })
    ).toMatchObject({ ok: true });

    const addedChild = await h.as(guardianActor).addChild({
      fullName: "Rohan Nair",
      dateOfBirth: "2012-05-15",
      relationship: "parent",
    });
    if (!addedChild.ok) {
      throw new Error(`addChild failed: ${JSON.stringify(addedChild)}`);
    }
    const { childId } = addedChild;

    const teenUser = await h.seed.member({
      name: "Rohan Nair",
      email: "rohan.nair@example.com",
    });
    expect(
      await h
        .as(guardianActor)
        .inviteTeenLogin({ childId, email: teenUser.email })
    ).toMatchObject({ ok: true });
    await h.drain();
    const teenInviteToken = INVITATION_TOKEN.exec(
      h.email.lastTo(teenUser.email)?.text ?? ""
    )?.[1];
    expect(teenInviteToken).toBeDefined();

    const teenActor = await h.signIn(teenUser);
    expect(
      await h.as(teenActor).acceptTeenInvitation({ token: teenInviteToken! })
    ).toMatchObject({ ok: true });

    const teenReg = await h.as(guardianActor).registerAsIndividual({
      competitionSlug: slug,
      forChildId: childId,
      phone: "9999900202",
      pinCode: "411038",
      city: "Pune",
      state: "Maharashtra",
      country: "IN",
      schoolName: "",
      consents: [termsDocId, privacyDocId, participationDoc.id],
    });
    if (!teenReg.ok) {
      throw new Error(
        `teen registerAsIndividual failed: ${JSON.stringify(teenReg)}`
      );
    }
    expect(
      await h
        .as(guardianActor)
        .payForMyRegistration({ registrationId: teenReg.registrationId })
    ).toMatchObject({ ok: true, kind: "confirmed_free" });

    // The linked 13–17-year-old uploads their own entry.
    const teenStarted = await h.as(teenActor).startEntryUpload({
      registrationId: teenReg.registrationId,
      discipline: "photography",
      file: {
        name: "rooftop-sparrow.jpg",
        type: "image/jpeg",
        size: PHOTO.length,
      },
    });
    if (!teenStarted.ok) {
      throw new Error(
        `teen startEntryUpload failed: ${JSON.stringify(teenStarted)}`
      );
    }
    expect(
      await h.storage.put(teenStarted.uploadUrl, PHOTO, teenStarted.headers)
    ).toMatchObject({ ok: true });
    const teenCompleted = await h.as(teenActor).completeEntryUpload({
      registrationId: teenReg.registrationId,
      discipline: "photography",
      fileId: teenStarted.fileId,
      title: "Water Bowl on the Terrace",
      description: "Sparrows drinking from a clay bowl on a hot afternoon.",
    });
    if (!teenCompleted.ok) {
      throw new Error(
        `teen completeEntryUpload failed: ${JSON.stringify(teenCompleted)}`
      );
    }

    await h.drain();
    expect(h.scanner.scans).toBe(2);
    expect(h.media.processed).toHaveLength(2);

    const uploaded = await h.db
      .select({ id: entry.id, code: entry.code, status: entry.status })
      .from(entry)
      .where(
        inArray(entry.code, [adultCompleted.entryCode, teenCompleted.entryCode])
      );
    const adultEntry = uploaded.find(
      (r) => r.code === adultCompleted.entryCode
    )!;
    const teenEntry = uploaded.find((r) => r.code === teenCompleted.entryCode)!;
    expect(adultEntry.status).toBe("submitted");
    expect(teenEntry.status).toBe("submitted");

    // 4. Registration closes, then submissions_close passes -> entries forwarded & contest advances to foa_judging (A1).
    h.clock.set(REG_CLOSES);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("registration_closed");

    h.clock.set(SUBMISSIONS_CLOSE);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("foa_judging");

    const forwarded = await h.db
      .select({ id: entry.id, status: entry.status })
      .from(entry)
      .where(inArray(entry.id, [adultEntry.id, teenEntry.id]));
    expect(forwarded).toEqual(
      expect.arrayContaining([
        { id: adultEntry.id, status: "submitted_to_foa" },
        { id: teenEntry.id, status: "submitted_to_foa" },
      ])
    );

    // 5. FoA verification + FoA judging round: verify, assign judge, score, lock, set outcomes.
    const verifierUser = await h.seed.member({
      name: "Ritu Verma",
      email: "ritu.verifier@example.com",
    });
    await h.seed.grant(verifierUser, {
      role: "foa_verifier",
      scope: { type: "global" },
    });
    const verifier = await h.signIn(verifierUser);

    for (const entryId of [adultEntry.id, teenEntry.id]) {
      expect(await h.as(verifier).verifyEntry({ entryId })).toEqual({
        ok: true,
        status: "foa_verified",
      });
    }
    await h.drain();

    const managerForJudging = await h.signIn(manager1User);
    const madeRound = await h.as(managerForJudging).createJudgingRound({
      competitionId,
      name: "National Final",
      level: "national",
      judgesPhysical: false,
    });
    if (!madeRound.ok) {
      throw new Error(`createJudgingRound failed: ${madeRound.error}`);
    }
    const { roundId } = madeRound;

    expect(
      await h.as(managerForJudging).admitToPool({
        roundId,
        entryIds: [adultEntry.id, teenEntry.id],
      })
    ).toMatchObject({ ok: true, admitted: 2, refused: [] });

    const judgeUser = await h.seed.member({
      name: "Dr. Kiran Patel",
      email: "kiran.judge@example.com",
    });
    expect(
      await h
        .as(managerForJudging)
        .inviteJudge({ roundId, email: judgeUser.email })
    ).toMatchObject({ ok: true });
    await h.drain();
    const judgeToken = JUDGE_INVITATION_TOKEN.exec(
      h.email.lastTo(judgeUser.email)?.text ?? ""
    )?.[1];
    expect(judgeToken).toBeDefined();

    const judge = await h.signIn(judgeUser);
    expect(
      await h.as(judge).acceptJudgeInvitation({ token: judgeToken! })
    ).toMatchObject({ ok: true, roundId });
    expect(
      await h.as(judge).acceptJudgeTerms({
        roundId,
        conductDocumentId: judgeConductDoc.id,
        confidentialityDocumentId: judgeConfidentialityDoc.id,
      })
    ).toMatchObject({ ok: true });
    expect(
      await h
        .as(judge)
        .declareConflicts({ roundId, declaration: { none: true } })
    ).toMatchObject({ ok: true });

    expect(
      await h.as(managerForJudging).assignEntries({
        roundId,
        judgeUserId: judgeUser.id,
        entryIds: [adultEntry.id, teenEntry.id],
      })
    ).toMatchObject({ ok: true, assigned: 2 });

    expect(await h.as(managerForJudging).openJudgingRound({ roundId })).toEqual(
      { ok: true }
    );

    for (const [entryCode, scoreValue] of [
      [adultEntry.code, 9],
      [teenEntry.code, 8],
    ] as const) {
      const blind = await h.as(judge).getBlindEntry({ roundId, entryCode });
      if (!blind.ok) throw new Error(`getBlindEntry failed: ${blind.error}`);
      const serialized = JSON.stringify(blind);
      expect(serialized).not.toContain("Ananya Rao");
      expect(serialized).not.toContain("Rohan Nair");
      expect(serialized).not.toContain("9999900201");
      expect(serialized).not.toContain("9999900202");

      expect(
        await h.as(judge).saveScoreSheet({
          roundId,
          entryCode,
          baseVersion: blind.sheet.version,
          scores: Object.fromEntries(
            blind.criteria.map((criterion) => [criterion.id, scoreValue])
          ),
        })
      ).toMatchObject({ ok: true, progress: "complete" });
    }

    expect(
      await h.as(managerForJudging).lockJudgingRound({ roundId })
    ).toMatchObject({ ok: true, mode: "complete", rankedCount: 2 });

    expect(
      await h.as(managerForJudging).tagRoundOutcomes({
        roundId,
        tags: [
          {
            entryId: adultEntry.id,
            outcome: "winner",
            awardPosition: 1,
            suitableForAuction: false,
          },
          {
            entryId: teenEntry.id,
            outcome: "winner",
            awardPosition: 1,
            suitableForAuction: false,
          },
        ],
      })
    ).toMatchObject({ ok: true });

    // 6. Two-staff prepare + approve + publish results release.
    const publishAt = new Date(
      h.clock.now().getTime() + 30 * 60_000
    ).toISOString();
    const prepared = await h.as(managerForJudging).prepareResultsRelease({
      competitionId,
      sourceRoundId: roundId,
      publishAt,
      deliveryNote: "Digital certificates will be ready in your dashboard.",
    });
    if (!prepared.ok) {
      throw new Error(
        `prepareResultsRelease failed: ${JSON.stringify(prepared)}`
      );
    }
    const { releaseId } = prepared;

    expect(
      await h.as(managerForJudging).approveResultsRelease({
        competitionId,
        releaseId,
      })
    ).toEqual({ ok: false, error: "second_staff_required" });

    const manager2User = await h.seed.member({
      name: "Vikram Kulkarni",
      email: "vikram.approver@example.com",
    });
    await h.seed.grant(manager2User, {
      role: "competition_manager",
      scope: { type: "global" },
    });
    const manager2 = await h.signIn(manager2User);

    expect(
      await h.as(manager2).approveResultsRelease({ competitionId, releaseId })
    ).toEqual({ ok: true, status: "approved" });

    h.clock.set(new Date(publishAt));
    await h.drain();

    const [publishedComp] = await h.db
      .select({ status: competition.status })
      .from(competition)
      .where(eq(competition.id, competitionId));
    expect(publishedComp?.status).toBe("results_published");

    // 7. Certificates issued and rendered via FakePdfRenderer.
    const managerAfterPublish = await h.signIn(manager1User);
    const certs = await h
      .as(managerAfterPublish)
      .listCertificates({ competitionId });
    expect(certs).toHaveLength(4);
    expect(certs.filter((c) => c.type === "winner")).toHaveLength(2);
    expect(certs.filter((c) => c.type === "participation")).toHaveLength(2);
    expect(certs.every((c) => c.renderStatus === "rendered")).toBe(true);
    expect(h.pdf.rendered).toHaveLength(4);

    // 8. Verify adult solo entrant, linked teen, and guardian dashboards (`listMyResults`, A5).
    const adultDashboard = await h.signIn(adultUser);
    const adultResults = await h.as(adultDashboard).listMyResults();
    expect(adultResults).toHaveLength(1);
    expect(adultResults[0]).toMatchObject({
      entryId: adultEntry.id,
      entryCode: adultEntry.code,
      whose: "mine",
      participantName: "Ananya Rao",
      competition: { id: competitionId, slug },
      outcome: "winner",
      awardBand: "first",
      awardPosition: 1,
      certificates: expect.arrayContaining([
        expect.objectContaining({ type: "winner", downloadable: true }),
        expect.objectContaining({ type: "participation", downloadable: true }),
      ]),
    });

    const adultWinnerCert = adultResults[0]!.certificates.find(
      (cert) => cert.type === "winner"
    )!;
    const download = await h
      .as(adultDashboard)
      .getCertificateDownloadUrl({ certificateId: adultWinnerCert.id });
    if (!download.ok) {
      throw new Error(`getCertificateDownloadUrl failed: ${download.error}`);
    }
    expect(await h.storage.get(download.url)).toMatchObject({
      ok: true,
      contentType: "application/pdf",
      contentDisposition: `attachment; filename="${adultWinnerCert.number}.pdf"`,
    });

    const teenDashboard = await h.signIn(teenUser);
    const teenResults = await h.as(teenDashboard).listMyResults();
    expect(teenResults).toHaveLength(1);
    expect(teenResults[0]).toMatchObject({
      entryId: teenEntry.id,
      entryCode: teenEntry.code,
      whose: "mine",
      participantName: "Rohan Nair",
      competition: { id: competitionId, slug },
      outcome: "winner",
      awardBand: "first",
      awardPosition: 1,
      certificates: expect.arrayContaining([
        expect.objectContaining({ type: "winner", downloadable: true }),
        expect.objectContaining({ type: "participation", downloadable: true }),
      ]),
    });

    const guardianDashboard = await h.signIn(guardianUser);
    const guardianResults = await h.as(guardianDashboard).listMyResults();
    expect(guardianResults).toHaveLength(1);
    expect(guardianResults[0]).toMatchObject({
      entryId: teenEntry.id,
      whose: "child",
      participantName: "Rohan Nair",
      outcome: "winner",
      awardBand: "first",
      certificates: expect.arrayContaining([
        expect.objectContaining({ type: "winner", downloadable: true }),
      ]),
    });

    const outsider = await h.signIn(await h.seed.member());
    expect(await h.as(outsider).listMyResults()).toEqual([]);
  }, 30_000);
});
