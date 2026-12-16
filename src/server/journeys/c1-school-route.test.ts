import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  competition,
  entry,
  guardian,
  guardianLink,
  registration,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import type { CompetitionFields } from "@/server/modules/competitions";
import { completeFields } from "@/server/modules/competitions/testing";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import { SCHOOL_DECLARATION_PURPOSE } from "@/server/modules/consent/school-declaration-version";
import { publishNextVersion } from "@/server/modules/consent/testing";
import { PHOTO } from "@/server/modules/entries/testing";
import { GUARDIAN_PURPOSE } from "@/server/modules/guardians/guardian-record";
import { publishedDocument } from "@/server/modules/participants/testing";
import { seedConsentLinkTemplates } from "@/server/seed/consent-link-templates";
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
const CONSENT_LINK_TOKEN = /\/consent\/([\w-]{43})(?![\w-])/;

describe("C1: school route, start to finish", () => {
  it("runs a free school contest from creation through school round, FoA judging, results, certificates and public gallery", async () => {
    const h = await createHarness();
    await h.settings.set(SCHOOL_CHILD_ROUTE, true);
    await seedConsentLinkTemplates(h.deps);

    // Publish legal, consent, school-declaration and judge onboarding documents.
    await publishedDocument(h, "competition_terms");
    await publishedDocument(h, "privacy_notice");
    await publishNextVersion(h, "participation");
    await publishNextVersion(h, "public_display");
    await publishNextVersion(h, "social_media");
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

    // 1. Staff create and publish a free school contest (originals not required).
    const manager1User = await h.seed.member({
      name: "Kavita Menon",
      email: "kavita.manager@example.com",
    });
    await h.seed.grant(manager1User, {
      role: "competition_manager",
      scope: { type: "global" },
    });
    const manager1 = await h.signIn(manager1User);

    const created = await h.as(manager1).createCompetition(
      completeFields({
        code: "BANYAN27",
        name: "Banyan Street Friends",
        participation: "institutions",
        disciplines: ["drawing"],
        ageGroups: [{ label: "9–12", minAge: 9, maxAge: 12 }],
        categories: [{ discipline: "drawing", ageGroup: "9–12" }],
        ageCutoffDate: "2027-06-01",
        digitalScope: "all_participants",
        shortlistPerCategory: 2,
        schoolPositions: 2,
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
      "social_media",
    ] as const) {
      const attached = await h
        .as(manager1)
        .attachConsentDocument({ competitionId, purpose });
      expect(attached).toMatchObject({ ok: true });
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

    // 2. A school signs up through the real school registration use case.
    const schoolAdminUser = await h.seed.member({
      name: "Meera Deshmukh",
      email: "admin@banyan-public.example.com",
    });
    const schoolAdmin = await h.signIn(schoolAdminUser);
    const schoolSignup = await h.as(schoolAdmin).registerInstitution({
      name: "Banyan Public School",
      type: "school",
      address: "14 Banyan Lane, Shivajinagar",
      pinCode: "411001",
      city: "Pune",
      state: "Maharashtra",
      country: "India",
      contactEmail: "office@banyan-public.example.com",
      contactPhone: "9999900001",
      principalName: "Dr. Suresh Patil",
      principalEmail: "principal@banyan-public.example.com",
      principalPhone: "9999900002",
      authorisedPersonPhone: "9999900003",
      expectedParticipants: 120,
    });
    expect(schoolSignup).toEqual({
      ok: true,
      institutionId: expect.any(String),
    });
    if (!schoolSignup.ok) return;
    const { institutionId } = schoolSignup;

    expect(await h.as(schoolAdmin).getMyInstitution()).toMatchObject({
      ok: true,
      institution: { id: institutionId, status: "pending_verification" },
    });

    // 3. Staff verify the school; school admin invites a teacher coordinator.
    const staffAdminUser = await h.seed.member({
      name: "Nikhil Joshi",
      email: "nikhil.staff@example.com",
    });
    await h.seed.grant(staffAdminUser, {
      role: "staff_admin",
      scope: { type: "global" },
    });
    const staffAdmin = await h.signIn(staffAdminUser);

    const verifiedSchool = await h.as(staffAdmin).decideInstitution({
      institutionId,
      decision: "verify",
      reason: "School documents checked and confirmed",
    });
    expect(verifiedSchool).toEqual({
      ok: true,
      outcome: "verified",
      status: "verified",
      institutionCode: expect.stringMatching(/^FOA-I-/),
    });
    await h.drain();

    const coordinatorUser = await h.seed.member({
      name: "Lata Joshi",
      email: "lata.coordinator@banyan-public.example.com",
    });
    const invitedCoord = await h.as(schoolAdmin).inviteCoordinator({
      institutionId,
      identifier: coordinatorUser.email,
    });
    expect(invitedCoord).toMatchObject({ ok: true });
    await h.drain();
    const coordToken = INVITATION_TOKEN.exec(
      h.email.lastTo(coordinatorUser.email)?.text ?? ""
    )?.[1];
    expect(coordToken).toBeDefined();
    let coordinator = await h.signIn(coordinatorUser);
    expect(
      await h.as(coordinator).acceptInvitation({ token: coordToken! })
    ).toMatchObject({ ok: true });

    // 4. Registration opens: coordinator registers school, enrols 3 students and confirms them free.
    h.clock.set(REG_OPENS);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("registration_open");

    coordinator = await h.signIn(coordinatorUser);
    const schoolReg = await h
      .as(coordinator)
      .registerInstitutionForCompetition({ institutionId, competitionId });
    expect(schoolReg).toEqual({
      ok: true,
      registrationId: expect.any(String),
      reference: expect.stringMatching(/^BANYAN27-I-/),
    });
    if (!schoolReg.ok) return;
    const { registrationId: instRegId, reference } = schoolReg;
    const ref = { institutionId, reference };

    const studentInputs = [
      {
        fullName: "Aarav Kulkarni",
        dateOfBirth: "2016-04-10",
        grade: "Class 5",
        address: "14 Banyan Lane, Pune",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        guardianName: "Meera Kulkarni",
        guardianRelationship: "parent",
        guardianPhone: "9999900101",
        guardianEmail: "meera.kulkarni@example.com",
      },
      {
        fullName: "Diya Sharma",
        dateOfBirth: "2015-08-22",
        grade: "Class 6",
        address: "22 River View, Pune",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        guardianName: "Rajesh Sharma",
        guardianRelationship: "parent",
        guardianPhone: "9999900102",
        guardianEmail: "rajesh.sharma@example.com",
      },
      {
        fullName: "Kabir Verma",
        dateOfBirth: "2017-01-15",
        grade: "Class 4",
        address: "8 Garden Road, Pune",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        guardianName: "Sunita Verma",
        guardianRelationship: "parent",
        guardianPhone: "9999900103",
        guardianEmail: "sunita.verma@example.com",
      },
    ] as const;

    const studentRegIds: string[] = [];
    for (const student of studentInputs) {
      const enrolled = await h
        .as(coordinator)
        .enrolStudent({ ...ref, student });
      if (!enrolled.ok) {
        throw new Error(`enrolStudent failed: ${JSON.stringify(enrolled)}`);
      }
      studentRegIds.push(enrolled.registrationId);
    }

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
      confirmed: 3,
    });
    await h.drain();

    // 5. Upload 3 entries; run malware scan + media processing so all 3 become live (`submitted`).
    const entryTitles = [
      "Friendly Street Pup",
      "Sparrows on the Balcony",
      "Sleeping Tabby by the Gate",
    ];
    const entryCodes: string[] = [];
    for (let i = 0; i < studentRegIds.length; i++) {
      const registrationId = studentRegIds[i]!;
      const started = await h.as(coordinator).startEntryUpload({
        registrationId,
        discipline: "drawing",
        file: {
          name: `student-${i + 1}.jpg`,
          type: "image/jpeg",
          size: PHOTO.length,
        },
      });
      if (!started.ok) {
        throw new Error(`startEntryUpload failed: ${JSON.stringify(started)}`);
      }
      const stored = await h.storage.put(
        started.uploadUrl,
        PHOTO,
        started.headers
      );
      expect(stored).toMatchObject({ ok: true });
      const completed = await h.as(coordinator).completeEntryUpload({
        registrationId,
        discipline: "drawing",
        fileId: started.fileId,
        title: entryTitles[i]!,
        description: `Class drawing submission ${i + 1}.`,
      });
      if (!completed.ok) {
        throw new Error(
          `completeEntryUpload failed: ${JSON.stringify(completed)}`
        );
      }
      entryCodes.push(completed.entryCode);
    }

    await h.drain();
    expect(h.scanner.scans).toBe(3);
    expect(h.media.processed).toHaveLength(3);
    const uploadedEntries = await h.db
      .select({
        id: entry.id,
        code: entry.code,
        status: entry.status,
        profileId: entry.participantProfileId,
        registrationId: entry.registrationId,
      })
      .from(entry)
      .where(inArray(entry.code, entryCodes));
    const entryByCode = new Map(uploadedEntries.map((row) => [row.code, row]));
    const e1 = entryByCode.get(entryCodes[0]!)!;
    const e2 = entryByCode.get(entryCodes[1]!)!;
    const e3 = entryByCode.get(entryCodes[2]!)!;
    expect([e1.status, e2.status, e3.status]).toEqual([
      "submitted",
      "submitted",
      "submitted",
    ]);

    // 6. School round: submissions close -> school_judging -> rank, shortlist 2, certify conduct & judging, finalise.
    h.clock.set(SUBMISSIONS_CLOSE);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("school_judging");

    coordinator = await h.signIn(coordinatorUser);
    const roundView = await h.as(coordinator).getSchoolRound(ref);
    if (!roundView.ok) {
      throw new Error(`getSchoolRound failed: ${roundView.error}`);
    }
    expect(roundView.round.status).toBe("open");
    const drawingCategory = roundView.round.categories.find(
      (cat) => cat.discipline === "drawing"
    );
    expect(drawingCategory).toBeDefined();

    expect(
      await h.as(coordinator).recordPanel({
        ...ref,
        members: [{ fullName: "Lata Joshi", designation: "Art Teacher" }],
      })
    ).toMatchObject({ ok: true });

    expect(
      await h.as(coordinator).saveShortlist({
        ...ref,
        categoryId: drawingCategory!.id,
        picks: [
          { entryId: e1.id, position: 1 },
          { entryId: e2.id, position: 2 },
        ],
      })
    ).toMatchObject({ ok: true });

    expect(await h.as(coordinator).certifyConduct(ref)).toMatchObject({
      ok: true,
    });

    expect(
      await h.as(coordinator).finaliseSchoolRound({
        ...ref,
        judgingAttested: true,
      })
    ).toMatchObject({
      ok: true,
      shortlisted: 2,
      notShortlisted: 1,
    });

    const postRoundStatuses = await h.db
      .select({ id: entry.id, status: entry.status })
      .from(entry)
      .where(inArray(entry.id, [e1.id, e2.id, e3.id]));
    const statusMap = new Map(postRoundStatuses.map((r) => [r.id, r.status]));
    expect(statusMap.get(e1.id)).toBe("submitted_to_foa");
    expect(statusMap.get(e2.id)).toBe("submitted_to_foa");
    expect(statusMap.get(e3.id)).toBe("not_shortlisted");

    // Advance past school_round_closes -> foa_judging.
    h.clock.set(SCHOOL_ROUND_CLOSES);
    await h.drain();
    expect(
      (await h.as(h.visitor()).getPublishedCompetition({ slug }))?.status
    ).toBe("foa_judging");

    // 7. FoA verification of shortlisted entries.
    const verifierUser = await h.seed.member({
      name: "Ritu Verma",
      email: "ritu.verifier@example.com",
    });
    await h.seed.grant(verifierUser, {
      role: "foa_verifier",
      scope: { type: "global" },
    });
    const verifier = await h.signIn(verifierUser);

    const queue = await h.as(verifier).listVerificationQueue({ competitionId });
    expect(queue).toMatchObject({ ok: true });
    if (queue.ok) {
      expect(queue.items.map((item) => item.entryId).sort()).toEqual(
        [e1.id, e2.id].sort()
      );
    }
    for (const id of [e1.id, e2.id]) {
      expect(await h.as(verifier).verifyEntry({ entryId: id })).toEqual({
        ok: true,
        status: "foa_verified",
      });
    }
    await h.drain();

    // 8. FoA judging round: create, admit, invite/onboard judge, assign, open, score, lock, set outcomes.
    const manager1ForJudging = await h.signIn(manager1User);
    const createdRound = await h.as(manager1ForJudging).createJudgingRound({
      competitionId,
      name: "National Final",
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
        entryIds: [e1.id, e2.id],
      })
    ).toMatchObject({ ok: true, admitted: 2, refused: [] });

    const judgeUser = await h.seed.member({
      name: "Prof. Arjun Nair",
      email: "arjun.judge@example.com",
    });
    const invitedJudge = await h
      .as(manager1ForJudging)
      .inviteJudge({ roundId, email: judgeUser.email });
    expect(invitedJudge).toMatchObject({ ok: true });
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
        entryIds: [e1.id, e2.id],
      })
    ).toMatchObject({ ok: true, assigned: 2 });

    expect(
      await h.as(manager1ForJudging).openJudgingRound({ roundId })
    ).toEqual({ ok: true });

    // Judge scores both entries blindly (verify no student identity leaks into blind view).
    for (const [code, scoreValue] of [
      [e1.code, 9],
      [e2.code, 7],
    ] as const) {
      const blind = await h
        .as(judge)
        .getBlindEntry({ roundId, entryCode: code });
      if (!blind.ok) {
        throw new Error(`getBlindEntry failed: ${blind.error}`);
      }
      const serializedBlind = JSON.stringify(blind);
      expect(serializedBlind).not.toContain("Aarav Kulkarni");
      expect(serializedBlind).not.toContain("Diya Sharma");
      expect(serializedBlind).not.toContain("Banyan Public School");
      expect(serializedBlind).not.toContain("9999900101");

      expect(
        await h.as(judge).saveScoreSheet({
          roundId,
          entryCode: code,
          baseVersion: blind.sheet.version,
          scores: Object.fromEntries(
            blind.criteria.map((criterion) => [criterion.id, scoreValue])
          ),
        })
      ).toMatchObject({ ok: true, progress: "complete" });
    }

    expect(
      await h.as(manager1ForJudging).lockJudgingRound({ roundId })
    ).toMatchObject({
      ok: true,
      mode: "complete",
      rankedCount: 2,
    });

    expect(
      await h.as(manager1ForJudging).tagRoundOutcomes({
        roundId,
        tags: [
          {
            entryId: e1.id,
            outcome: "winner",
            awardPosition: 1,
            suitableForAuction: false,
          },
          {
            entryId: e2.id,
            outcome: "runner_up",
            awardPosition: 2,
            suitableForAuction: false,
          },
        ],
      })
    ).toMatchObject({ ok: true });

    // 9. Results release: manager1 prepares, cannot self-approve, manager2 approves, then worker publishes.
    const publishAt = new Date(
      h.clock.now().getTime() + 30 * 60_000
    ).toISOString();
    const prepared = await h.as(manager1ForJudging).prepareResultsRelease({
      competitionId,
      sourceRoundId: roundId,
      publishAt,
      deliveryNote: "Prizes and certificates will be sent to your school.",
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
      email: "devika.approver@example.com",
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

    // 10. Certificates: issued and rendered via mocked PDF renderer.
    const managerAfterPublish = await h.signIn(manager1User);
    const certs = await h
      .as(managerAfterPublish)
      .listCertificates({ competitionId });
    // 3 participation + 2 school_merit (pos 1 & 2) + 1 winner + 1 runner_up = 7.
    expect(certs).toHaveLength(7);
    expect(certs.filter((c) => c.type === "participation")).toHaveLength(3);
    expect(certs.filter((c) => c.type === "school_merit")).toHaveLength(2);
    expect(certs.filter((c) => c.type === "winner")).toHaveLength(1);
    expect(certs.filter((c) => c.type === "runner_up")).toHaveLength(1);
    expect(certs.every((c) => c.renderStatus === "rendered")).toBe(true);
    expect(h.pdf.rendered).toHaveLength(7);
    expect(
      h.pdf.rendered.every((job) =>
        job.data.verifyUrl.endsWith(`/verify/${job.data.number}`)
      )
    ).toBe(true);

    // School coordinator can request and download the bulk certificate ZIP.
    coordinator = await h.signIn(coordinatorUser);
    const archiveRequested = await h
      .as(coordinator)
      .requestInstitutionCertificateArchive(ref);
    expect(archiveRequested).toMatchObject({ ok: true });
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

    // Before public_display consent: public results & certificate verify withhold minor credit.
    const visitor = h.as(h.visitor());
    expect(await visitor.getPublicResults({ slug })).toMatchObject({
      competitionName: "Banyan Street Friends",
      slug,
      awards: [],
    });
    const winnerCert = certs.find((c) => c.type === "winner")!;
    expect(
      await visitor.verifyCertificate({ number: winnerCert.number })
    ).toMatchObject({
      outcome: "valid",
      number: winnerCert.number,
      type: "winner",
      credit: null,
    });

    // 11. Participant dashboard (`listMyResults`, A5) + guardian public_display consent via school consent link.
    // School-enrolled students hold `ownerKind: "institution"` profiles with no user login
    // unless a verified guardian is linked; verify `listMyResults` for a verified guardian linked
    // to Aarav's profile, and confirm an unrelated member sees nothing.
    const linkedGuardianUser = await h.seed.member({
      name: "Meera Kulkarni",
      email: "meera.kulkarni@example.com",
    });
    const linkNow = h.clock.now();
    const guardianId = uuidv7(linkNow);
    await h.db.insert(guardian).values({
      id: guardianId,
      userId: linkedGuardianUser.id,
      fullNameCiphertext: h.deps.cipher.encrypt(
        GUARDIAN_PURPOSE.fullName,
        "Meera Kulkarni"
      ),
      adultDeclaredAt: linkNow,
      verifiedAt: linkNow,
      verificationMethod: "email_otp",
      createdAt: linkNow,
      updatedAt: linkNow,
    });
    await h.db.insert(guardianLink).values({
      id: uuidv7(linkNow),
      guardianId,
      participantProfileId: e1.profileId,
      relationship: "parent",
      createdAt: linkNow,
    });

    const guardianActor = await h.signIn(linkedGuardianUser);
    const guardianResults = await h.as(guardianActor).listMyResults();
    expect(guardianResults).toHaveLength(1);
    expect(guardianResults[0]).toMatchObject({
      entryId: e1.id,
      entryCode: e1.code,
      whose: "child",
      participantName: "Aarav Kulkarni",
      competition: { id: competitionId, slug },
      outcome: "winner",
      awardBand: "first",
      awardPosition: 1,
      certificates: expect.arrayContaining([
        expect.objectContaining({ type: "winner", downloadable: true }),
        expect.objectContaining({ type: "school_merit", downloadable: true }),
        expect.objectContaining({ type: "participation", downloadable: true }),
      ]),
    });

    const outsider = await h.signIn(await h.seed.member());
    expect(await h.as(outsider).listMyResults()).toEqual([]);

    // Guardian grants `public_display` consent for student 1 through the real school consent-link flow.
    const consentEmail = "meera.kulkarni@example.com";
    const sentConsentLink = await h.as(coordinator).sendConsentLink({
      institutionId,
      registrationId: instRegId,
      studentId: e1.profileId,
      channel: "email",
      address: consentEmail,
    });
    expect(sentConsentLink).toMatchObject({ ok: true });
    await h.drain();

    const consentToken = CONSENT_LINK_TOKEN.exec(
      h.email.lastTo(consentEmail)?.text ?? ""
    )?.[1];
    expect(consentToken).toBeDefined();
    expect(
      await visitor.sendConsentLinkCode({ token: consentToken! })
    ).toMatchObject({ ok: true });
    const otp = h.email.codeFor(consentEmail);
    expect(otp).toMatch(/^\d{6}$/);
    const verifiedLink = await visitor.verifyConsentLinkCode({
      token: consentToken!,
      code: otp!,
    });
    if (!verifiedLink.ok) {
      throw new Error(`verifyConsentLinkCode failed: ${verifiedLink.error}`);
    }
    expect(
      await visitor.answerConsentLink({
        token: consentToken!,
        sessionToken: verifiedLink.sessionToken,
        answers: { public_display: "give", social_media: "decline" },
      })
    ).toEqual({ ok: true });

    // Public results & certificate verify now credit Aarav by display name ONLY (never unconsented student 2).
    const publicResults = await visitor.getPublicResults({ slug });
    expect(publicResults).toMatchObject({
      competitionName: "Banyan Street Friends",
      slug,
      awards: [
        {
          discipline: "drawing",
          outcome: "winner",
          awardBand: "first",
          credit: { name: "Aarav K." },
        },
      ],
    });
    expect(
      await visitor.verifyCertificate({ number: winnerCert.number })
    ).toMatchObject({
      outcome: "valid",
      number: winnerCert.number,
      type: "winner",
      credit: { name: "Aarav K." },
    });

    // 12. Gallery curation with public_display consent -> public gallery shows display name ONLY.
    const curatorUser = await h.seed.member({
      name: "Meenakshi Iyer",
      email: "meenakshi.curator@example.com",
    });
    await h.seed.grant(curatorUser, {
      role: "content_manager",
      scope: { type: "global" },
    });
    const curator = h.as(await h.signIn(curatorUser));

    // Unconsented student 2 is refused.
    expect(await curator.pickGalleryEntry({ entryId: e2.id })).toMatchObject({
      ok: false,
      error: "no_public_display_consent",
    });

    // Consented student 1 is picked, reviewed, stamped, and published.
    const picked = await curator.pickGalleryEntry({ entryId: e1.id });
    if (!picked.ok) {
      throw new Error(`pickGalleryEntry failed: ${picked.error}`);
    }
    const itemRef = { itemId: picked.itemId };
    expect(
      await curator.editGalleryItem({
        ...itemRef,
        title: "Friendly Street Pup",
        story: "Painted with kindness in class.",
        featured: true,
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    expect(await curator.publishGalleryItem(itemRef)).toMatchObject({
      ok: true,
    });

    const publicItem = await visitor.getPublicGalleryItem(itemRef);
    expect(publicItem).toMatchObject({
      title: "Friendly Street Pup",
      story: "Painted with kindness in class.",
      credit: { name: "Aarav K." },
    });
    expect(publicItem?.credit).toEqual({ name: "Aarav K." });

    const galleryList = await visitor.listPublicGallery();
    expect(galleryList.items).toHaveLength(1);
    expect(galleryList.items[0]?.credit).toEqual({ name: "Aarav K." });
    expect(await visitor.readGalleryImage(itemRef)).toMatchObject({
      ok: true,
      contentType: "image/webp",
    });

    // Privacy check: zero minor PII anywhere in public gallery or public results payloads.
    const [reg1] = await h.db
      .select({ registrationNumber: registration.registrationNumber })
      .from(registration)
      .where(eq(registration.id, e1.registrationId));
    const publicPayloads = JSON.stringify({
      publicResults,
      publicItem,
      galleryList,
    });
    for (const sensitive of [
      "Aarav Kulkarni",
      "Diya Sharma",
      "Kabir Verma",
      "2016-04-10",
      "Meera Kulkarni",
      "meera.kulkarni@example.com",
      "9999900101",
      "14 Banyan Lane",
      "Banyan Public School",
      "Pune",
      e1.profileId,
      e1.code,
      reg1!.registrationNumber!,
    ]) {
      expect(publicPayloads).not.toContain(sensitive);
    }
  }, 30_000);
});
