import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  certificate,
  competition,
  entry,
  entryFile,
  fileAsset,
  physicalArtwork,
} from "@/server/db/schema";
import type { CompetitionFields } from "@/server/modules/competitions";
import { completeFields } from "@/server/modules/competitions/testing";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import { SCHOOL_DECLARATION_PURPOSE } from "@/server/modules/consent/school-declaration-version";
import { publishNextVersion } from "@/server/modules/consent/testing";
import { donationForm } from "@/server/modules/donations/testing";
import { PHOTO } from "@/server/modules/entries/testing";
import {
  canProcess,
  canUpload,
  fileCapabilities,
} from "@/server/modules/files/domain/capabilities";
import { publishedDocument } from "@/server/modules/participants/testing";
import { ALL_DECLARATIONS } from "@/server/modules/school-round/testing";
import { seedConsentLinkTemplates } from "@/server/seed/consent-link-templates";
import { EICAR_TEST_BYTES } from "@/test/eicar";
import { createHarness } from "@/test/harness";

const KEY_DATES: CompetitionFields["keyDates"] = {
  registration_opens: "2027-02-01T09:00",
  registration_closes: "2027-02-20T18:00",
  submissions_close: "2027-02-28T23:59",
  school_round_closes: "2027-03-10T18:00",
};

const REG_OPENS = new Date("2027-02-01T03:30:00.000Z");
const SUBMISSIONS_CLOSE = new Date("2027-02-28T18:29:00.000Z");
const SCHOOL_ROUND_CLOSES = new Date("2027-03-10T12:30:00.000Z");

const INVITATION_TOKEN = /\/invitations\/([\w-]{43})(?![\w-])/;
const JUDGE_INVITATION_TOKEN = /\/judge\/invitations\/([\w-]{43})(?![\w-])/;

describe("shortlist-only drawing pilot", () => {
  it("runs a free shortlist-only drawing pilot end to end with one school, two pupils, quarantine guard, two-staff results release and no gallery, auction or payment flows", async () => {
    const h = await createHarness();
    await h.settings.set(SCHOOL_CHILD_ROUTE, true);
    await seedConsentLinkTemplates(h.deps);

    expect(await h.settings.get("auctions.enabled")).toBe(false);
    expect(await h.settings.get("donations.enabled")).toBe(false);

    // Publish legal, consent, school-declaration and judge onboarding documents.
    // publicDisplay and auctionPermitted are both false, so only base docs are needed.
    await publishedDocument(h, "competition_terms");
    await publishedDocument(h, "privacy_notice");
    await publishNextVersion(h, "participation");
    const schoolDeclarationDoc = await publishNextVersion(
      h,
      SCHOOL_DECLARATION_PURPOSE
    );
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

    // 1. Create and publish a free shortlist-only school drawing contest.
    const manager1User = await h.seed.member({
      name: "Kavita Menon",
      email: "kavita.pilot@example.com",
    });
    await h.seed.grant(manager1User, {
      role: "competition_manager",
      scope: { type: "global" },
    });
    const manager1 = await h.signIn(manager1User);

    const created = await h.as(manager1).createCompetition(
      completeFields({
        code: "PILOT27",
        name: "Pilot Kindness Drawing",
        participation: "institutions",
        disciplines: ["drawing"],
        ageGroups: [{ label: "9–12", minAge: 9, maxAge: 12 }],
        categories: [{ discipline: "drawing", ageGroup: "9–12" }],
        ageCutoffDate: "2027-06-01",
        digitalScope: "shortlist_only",
        shortlistPerCategory: 2,
        schoolPositions: 2,
        physicalArtwork: { kind: "not_required" },
        publicDisplay: false,
        auctionPermitted: false,
        keyDates: KEY_DATES,
      })
    );
    if (!created.ok) {
      throw new Error(`createCompetition failed: ${JSON.stringify(created)}`);
    }
    const { id: competitionId, slug } = created.competition;

    for (const purpose of [
      "competition_terms",
      "privacy_notice",
      "participation",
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
      .createRubricDraft({ competitionId, discipline: "drawing" });
    if (!rubricDraft.ok) {
      throw new Error(`createRubricDraft failed: ${rubricDraft.error}`);
    }
    expect(
      await h.as(manager1).publishRubric({ rubricId: rubricDraft.rubric.id })
    ).toMatchObject({ ok: true });
    expect(
      await h.as(manager1).publishCompetition({ competitionId })
    ).toMatchObject({ ok: true });

    // 2. Register and verify one school; invite and accept its coordinator.
    const schoolAdminUser = await h.seed.member({
      name: "Anita Deshmukh",
      email: "admin@lotus-valley.example.com",
    });
    const schoolAdmin = await h.signIn(schoolAdminUser);
    const schoolSignup = await h.as(schoolAdmin).registerInstitution({
      name: "Lotus Valley School",
      type: "school",
      address: "10 Lotus Road",
      pinCode: "560001",
      city: "Bengaluru",
      state: "Karnataka",
      country: "India",
      contactEmail: "office@lotus-valley.example.com",
      contactPhone: "9999900200",
      principalName: "Dr. Meera Iyer",
      principalEmail: "principal@lotus-valley.example.com",
      principalPhone: "9999900210",
      authorisedPersonPhone: "9999900211",
      expectedParticipants: 2,
    });
    if (!schoolSignup.ok) {
      throw new Error(
        `registerInstitution failed: ${JSON.stringify(schoolSignup)}`
      );
    }
    const { institutionId } = schoolSignup;

    const staffAdminUser = await h.seed.member({
      name: "Nikhil Joshi",
      email: "nikhil.pilot@example.com",
    });
    await h.seed.grant(staffAdminUser, {
      role: "staff_admin",
      scope: { type: "global" },
    });
    const staffAdmin = await h.signIn(staffAdminUser);
    expect(
      await h.as(staffAdmin).decideInstitution({
        institutionId,
        decision: "verify",
        reason: "Pilot school verified",
      })
    ).toMatchObject({ ok: true, outcome: "verified", status: "verified" });
    await h.drain();

    const coordinatorUser = await h.seed.member({
      name: "Lata Joshi",
      email: "lata.coordinator@lotus-valley.example.com",
    });
    expect(
      await h.as(schoolAdmin).inviteCoordinator({
        institutionId,
        identifier: coordinatorUser.email,
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    const coordToken = INVITATION_TOKEN.exec(
      h.email.lastTo(coordinatorUser.email)?.text ?? ""
    )?.[1];
    expect(coordToken).toBeDefined();
    let coordinator = await h.signIn(coordinatorUser);
    expect(
      await h.as(coordinator).acceptInvitation({ token: coordToken! })
    ).toMatchObject({ ok: true });

    // 3. Open registration, enrol 2 minor pupils, declare participation, confirm free.
    h.clock.set(REG_OPENS);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("registration_open");

    coordinator = await h.signIn(coordinatorUser);
    const schoolReg = await h
      .as(coordinator)
      .registerInstitutionForCompetition({ institutionId, competitionId });
    if (!schoolReg.ok) {
      throw new Error(
        `registerInstitutionForCompetition failed: ${JSON.stringify(schoolReg)}`
      );
    }
    const { registrationId: instRegId, reference } = schoolReg;
    const ref = { institutionId, reference };

    const pupil1 = await h.as(coordinator).enrolStudent({
      ...ref,
      student: {
        fullName: "Aarav Patel",
        dateOfBirth: "2016-04-10",
        grade: "Class 5",
        address: "10 Lotus Road, Bengaluru",
        pinCode: "560001",
        city: "Bengaluru",
        state: "Karnataka",
        guardianName: "Meera Patel",
        guardianRelationship: "parent",
        guardianPhone: "9999900201",
        guardianEmail: "meera.patel@example.com",
      },
    });
    const pupil2 = await h.as(coordinator).enrolStudent({
      ...ref,
      student: {
        fullName: "Diya Nair",
        dateOfBirth: "2015-08-22",
        grade: "Class 6",
        address: "12 Lotus Road, Bengaluru",
        pinCode: "560001",
        city: "Bengaluru",
        state: "Karnataka",
        guardianName: "Suresh Nair",
        guardianRelationship: "parent",
        guardianPhone: "9999900202",
        guardianEmail: "suresh.nair@example.com",
      },
    });
    if (!pupil1.ok) throw new Error(JSON.stringify(pupil1));
    if (!pupil2.ok) throw new Error(JSON.stringify(pupil2));
    const pupil1RegId = pupil1.registrationId;
    const pupil2RegId = pupil2.registrationId;

    expect(
      await h.as(coordinator).declareParticipation({
        institutionId,
        registrationId: instRegId,
        documentId: schoolDeclarationDoc.id,
      })
    ).toMatchObject({ ok: true });

    expect(await h.as(coordinator).payInstitutionFees(ref)).toEqual({
      ok: true,
      kind: "confirmed_free",
      confirmed: 2,
    });
    expect(h.gateway.orders).toEqual([]);
    await h.drain();

    // 4. Before school judging opens, neither ordinary nor shortlisted upload is allowed.
    expect(
      await h.as(coordinator).startEntryUpload({
        registrationId: pupil1RegId,
        discipline: "drawing",
        file: { name: "drawing.jpg", type: "image/jpeg", size: PHOTO.length },
      })
    ).toEqual({ ok: false, error: "shortlist_only" });

    expect(
      await h.as(coordinator).startShortlistedEntry({
        ...ref,
        registrationId: pupil1RegId,
        discipline: "drawing",
        file: { name: "drawing.jpg", type: "image/jpeg", size: PHOTO.length },
        restartPendingUpload: true,
      })
    ).toEqual({ ok: false, error: "not_open" });

    // 5. Enter school judging; upload infected file for pupil 1 and verify it stays quarantined/shortlisted.
    h.clock.set(SUBMISSIONS_CLOSE);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("school_judging");

    coordinator = await h.signIn(coordinatorUser);
    expect(
      await h.as(coordinator).recordPanel({
        ...ref,
        members: [{ fullName: "Lata Joshi", designation: "Art Teacher" }],
      })
    ).toMatchObject({ ok: true });
    expect(await h.as(coordinator).certifyConduct(ref)).toMatchObject({
      ok: true,
    });

    const startedBad = await h.as(coordinator).startShortlistedEntry({
      ...ref,
      registrationId: pupil1RegId,
      discipline: "drawing",
      file: {
        name: "bad-drawing.jpg",
        type: "image/jpeg",
        size: EICAR_TEST_BYTES.length,
      },
      restartPendingUpload: true,
    });
    if (!startedBad.ok) {
      throw new Error(
        `startShortlistedEntry (bad) failed: ${JSON.stringify(startedBad)}`
      );
    }
    expect(
      await h.storage.put(
        startedBad.uploadUrl,
        EICAR_TEST_BYTES,
        startedBad.headers
      )
    ).toMatchObject({ ok: true });
    const completedBad = await h.as(coordinator).completeShortlistedEntry({
      ...ref,
      registrationId: pupil1RegId,
      discipline: "drawing",
      fileId: startedBad.fileId,
      title: "Kindness to Street Dogs",
      description: "Drawing scanned by the school.",
      position: 1,
      declarations: ALL_DECLARATIONS,
    });
    if (!completedBad.ok) {
      throw new Error(
        `completeShortlistedEntry (bad) failed: ${JSON.stringify(completedBad)}`
      );
    }
    await h.drain();

    const [badEntry] = await h.db
      .select({ id: entry.id, code: entry.code, status: entry.status })
      .from(entry)
      .where(eq(entry.code, completedBad.entryCode));
    if (!badEntry) throw new Error("Expected pupil 1 entry row");
    const [badAsset] = await h.db
      .select({ status: fileAsset.status })
      .from(fileAsset)
      .where(eq(fileAsset.id, startedBad.fileId));
    expect(badAsset?.status).toBe("quarantined");
    const [badEntryFile] = await h.db
      .select({ status: entryFile.status })
      .from(entryFile)
      .where(eq(entryFile.entryId, badEntry.id));
    expect(badEntryFile?.status).toBe("rejected");
    expect(badEntry.status).toBe("school_shortlisted");

    // 6. Finalise school round: failed scan does NOT advance pupil 1; pupil 2 gets registration-level notice.
    expect(
      await h.as(coordinator).finaliseSchoolRound({
        ...ref,
        judgingAttested: true,
      })
    ).toMatchObject({
      ok: true,
      shortlisted: 1,
      notShortlisted: 1,
    });
    await h.drain();

    const [afterFinalise] = await h.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, badEntry.id));
    expect(afterFinalise?.status).toBe("school_shortlisted");

    const pupil2Email = h.email.lastTo("suresh.nair@example.com");
    expect(pupil2Email?.subject).toBe(
      "School judging finished for Pilot Kindness Drawing"
    );
    expect(pupil2Email?.text).not.toMatch(/PILOT27-E-/);
    expect(
      await h
        .as(coordinator)
        .listSchoolRoundOutcomes({ registrationId: pupil2RegId })
    ).toMatchObject({
      ok: true,
      roundStatus: "finalised",
      outcomes: [
        {
          registrationId: pupil2RegId,
          entryId: null,
          entryCode: null,
          outcome: "not_shortlisted",
          position: null,
        },
      ],
    });

    // 7. Replace with a clean drawing upload: pupil 1 advances to submitted_to_foa with a live file.
    const startedClean = await h.as(coordinator).startShortlistedEntry({
      ...ref,
      registrationId: pupil1RegId,
      discipline: "drawing",
      file: {
        name: "clean-drawing.jpg",
        type: "image/jpeg",
        size: PHOTO.length,
      },
      restartPendingUpload: true,
    });
    if (!startedClean.ok) {
      throw new Error(
        `startShortlistedEntry (clean) failed: ${JSON.stringify(startedClean)}`
      );
    }
    expect(
      await h.storage.put(startedClean.uploadUrl, PHOTO, startedClean.headers)
    ).toMatchObject({ ok: true });
    expect(
      await h.as(coordinator).completeShortlistedEntry({
        ...ref,
        registrationId: pupil1RegId,
        discipline: "drawing",
        fileId: startedClean.fileId,
        title: "Kindness to Street Dogs",
        description: "Clean scan of the drawing judged by the school.",
        position: 1,
        declarations: ALL_DECLARATIONS,
      })
    ).toMatchObject({ ok: true, entryCode: badEntry.code });
    await h.drain();

    const [afterClean] = await h.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, badEntry.id));
    expect(afterClean?.status).toBe("submitted_to_foa");
    const entryFiles = await h.db
      .select({ status: entryFile.status })
      .from(entryFile)
      .where(eq(entryFile.entryId, badEntry.id));
    expect(entryFiles.some((f) => f.status === "live")).toBe(true);

    // 8. FoA verification and blind judging.
    h.clock.set(SCHOOL_ROUND_CLOSES);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("foa_judging");

    const verifierUser = await h.seed.member({
      name: "Ritu Verma",
      email: "ritu.pilot@example.com",
    });
    await h.seed.grant(verifierUser, {
      role: "foa_verifier",
      scope: { type: "global" },
    });
    const verifier = await h.signIn(verifierUser);
    expect(await h.as(verifier).verifyEntry({ entryId: badEntry.id })).toEqual({
      ok: true,
      status: "foa_verified",
    });
    await h.drain();

    const manager1ForJudging = await h.signIn(manager1User);
    const createdRound = await h.as(manager1ForJudging).createJudgingRound({
      competitionId,
      name: "Pilot Final",
      level: "national",
      judgesPhysical: false,
    });
    if (!createdRound.ok) {
      throw new Error(`createJudgingRound failed: ${createdRound.error}`);
    }
    const { roundId } = createdRound;

    expect(
      await h.as(manager1ForJudging).admitToPool({
        roundId,
        entryIds: [badEntry.id],
      })
    ).toMatchObject({ ok: true, admitted: 1, refused: [] });

    const judgeUser = await h.seed.member({
      name: "Prof. Arjun Rao",
      email: "arjun.pilot@example.com",
    });
    expect(
      await h
        .as(manager1ForJudging)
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
      await h.as(judge).declareConflicts({
        roundId,
        declaration: { none: true },
      })
    ).toMatchObject({ ok: true });

    expect(
      await h.as(manager1ForJudging).assignEntries({
        roundId,
        judgeUserId: judgeUser.id,
        entryIds: [badEntry.id],
      })
    ).toMatchObject({ ok: true, assigned: 1 });
    expect(
      await h.as(manager1ForJudging).openJudgingRound({ roundId })
    ).toEqual({ ok: true });

    const blind = await h
      .as(judge)
      .getBlindEntry({ roundId, entryCode: badEntry.code });
    if (!blind.ok) {
      throw new Error(`getBlindEntry failed: ${blind.error}`);
    }
    const serializedBlind = JSON.stringify(blind);
    expect(serializedBlind).not.toContain("Aarav Patel");
    expect(serializedBlind).not.toContain("Lotus Valley School");
    expect(serializedBlind).not.toContain("9999900201");

    expect(
      await h.as(judge).saveScoreSheet({
        roundId,
        entryCode: badEntry.code,
        baseVersion: blind.sheet.version,
        scores: Object.fromEntries(
          blind.criteria.map((criterion) => [criterion.id, 9])
        ),
      })
    ).toMatchObject({ ok: true, progress: "complete" });

    expect(
      await h.as(manager1ForJudging).lockJudgingRound({ roundId })
    ).toMatchObject({ ok: true, mode: "complete", rankedCount: 1 });
    expect(
      await h.as(manager1ForJudging).tagRoundOutcomes({
        roundId,
        tags: [
          {
            entryId: badEntry.id,
            outcome: "winner",
            awardPosition: 1,
            suitableForAuction: false,
          },
        ],
      })
    ).toMatchObject({ ok: true });

    // 9. Two distinct staff required to approve results release.
    const publishAt = new Date(
      h.clock.now().getTime() + 30 * 60_000
    ).toISOString();
    const prepared = await h.as(manager1ForJudging).prepareResultsRelease({
      competitionId,
      sourceRoundId: roundId,
      publishAt,
      deliveryNote: "Certificates are available from the school dashboard.",
    });
    if (!prepared.ok) {
      throw new Error(
        `prepareResultsRelease failed: ${JSON.stringify(prepared)}`
      );
    }
    const { releaseId } = prepared;

    expect(
      await h.as(manager1ForJudging).approveResultsRelease({
        competitionId,
        releaseId,
      })
    ).toEqual({ ok: false, error: "second_staff_required" });

    const manager2User = await h.seed.member({
      name: "Devika Rao",
      email: "devika.pilot@example.com",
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

    // 10. Certificates: both pupils receive participation certificates, including pupil 2 with no upload.
    const certs = await h
      .as(await h.signIn(manager1User))
      .listCertificates({ competitionId });
    expect(certs).toHaveLength(4);
    expect(certs.filter((c) => c.type === "participation")).toHaveLength(2);
    expect(certs.filter((c) => c.type === "school_merit")).toHaveLength(1);
    expect(certs.filter((c) => c.type === "winner")).toHaveLength(1);
    expect(certs.every((c) => c.renderStatus === "rendered")).toBe(true);
    expect(h.pdf.rendered).toHaveLength(4);
    expect(
      h.pdf.rendered.every((job) =>
        job.data.verifyUrl.endsWith(`/verify/${job.data.number}`)
      )
    ).toBe(true);

    const certRows = await h.db
      .select({
        type: certificate.type,
        registrationId: certificate.registrationId,
      })
      .from(certificate)
      .where(eq(certificate.competitionId, competitionId));
    expect(
      new Set(
        certRows
          .filter((r) => r.type === "participation")
          .map((r) => r.registrationId)
      )
    ).toEqual(new Set([pupil1RegId, pupil2RegId]));

    coordinator = await h.signIn(coordinatorUser);
    const archiveRequested = await h
      .as(coordinator)
      .requestInstitutionCertificateArchive(ref);
    if (!archiveRequested.ok) {
      throw new Error(
        `requestInstitutionCertificateArchive failed: ${archiveRequested.error}`
      );
    }
    await h.drain();
    const archiveLink = await h
      .as(coordinator)
      .getInstitutionCertificateArchiveLink({
        archiveId: archiveRequested.archiveId,
      });
    expect(archiveLink).toMatchObject({ ok: true, url: expect.any(String) });
    if (archiveLink.ok) {
      expect(await h.storage.get(archiveLink.url)).toMatchObject({
        ok: true,
        contentType: "application/zip",
      });
    }

    // 11. Gallery, auction, donation and payment flows stay off.
    const curatorUser = await h.seed.member({
      name: "Meenakshi Iyer",
      email: "meenakshi.pilot@example.com",
    });
    await h.seed.grant(curatorUser, {
      role: "content_manager",
      scope: { type: "global" },
    });
    const curator = h.as(await h.signIn(curatorUser));
    expect(
      await curator.pickGalleryEntry({ entryId: badEntry.id })
    ).toMatchObject({ ok: false, error: "no_public_display_consent" });

    const visitor = h.as(h.visitor());
    expect(await visitor.getPublicResults({ slug })).toMatchObject({
      competitionName: "Pilot Kindness Drawing",
      slug,
      awards: [],
    });
    expect(await visitor.browseLots()).toEqual([]);

    const auctionManagerUser = await h.seed.member({
      name: "Rohan Mehta",
      email: "rohan.auction@example.com",
    });
    await h.seed.grant(auctionManagerUser, {
      role: "auction_manager",
      scope: { type: "global" },
    });
    const auctionManager = h.as(await h.signIn(auctionManagerUser));
    expect(await auctionManager.listEligibleArtwork()).toEqual([]);
    expect(await h.db.select().from(physicalArtwork)).toEqual([]);

    expect(await visitor.startDonation(donationForm())).toEqual({
      ok: false,
      error: "donations_closed",
    });
    expect(h.gateway.orders).toEqual([]);
  }, 30_000);

  it("enables only scan and image capabilities for production FILE_PROCESSING=scan,images without stamping", () => {
    const config = {
      appEnv: "production" as const,
      processing: { storage: true, steps: ["scan", "images"] as const },
    };

    expect(fileCapabilities(config)).toEqual(new Set(["uploads", "pictures"]));

    expect(canProcess(config, "uploads")).toBe(true);
    expect(canProcess(config, "pictures")).toBe(true);
    expect(canProcess(config, "stamping")).toBe(false);
    expect(canProcess(config, "video")).toBe(false);
    expect(canProcess(config, "essay_pdf")).toBe(false);
    expect(canProcess(config, "consent_uploads")).toBe(false);

    expect(canUpload(config, "entry_image")).toBe(true);
    expect(canUpload(config, "certificate_pdf")).toBe(true);
    expect(canUpload(config, "entry_video")).toBe(false);
    expect(canUpload(config, "entry_document")).toBe(false);
    expect(canUpload(config, "consent_form")).toBe(false);
  });
});
