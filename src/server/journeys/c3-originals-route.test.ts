import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { entry, roundEntry } from "@/server/db/schema";
import type { CompetitionFields } from "@/server/modules/competitions";
import { completeFields } from "@/server/modules/competitions/testing";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import { SCHOOL_DECLARATION_PURPOSE } from "@/server/modules/consent/school-declaration-version";
import { publishNextVersion } from "@/server/modules/consent/testing";
import { PHOTO } from "@/server/modules/entries/testing";
import { publishedDocument } from "@/server/modules/participants/testing";
import { isPhysicallyReadyForJudging } from "@/server/modules/physical-artwork/readiness";
import {
  conditionPhotos,
  verificationDetails,
} from "@/server/modules/physical-artwork/testing";
import { createHarness } from "@/test/harness";

const FACILITY_ADDRESS = "FOA Art Vault, 42 Sample Marg, Pune 411001";
const PACKAGING_INSTRUCTIONS = "Pack flat between two stiff cardboard sheets.";

const KEY_DATES: CompetitionFields["keyDates"] = {
  registration_opens: "2027-02-01T09:00",
  registration_closes: "2027-02-20T18:00",
  submissions_close: "2027-02-28T23:59",
  school_round_closes: "2027-03-10T18:00",
};

const REG_OPENS = new Date("2027-02-01T03:30:00.000Z");
const SUBMISSIONS_CLOSE = new Date("2027-02-28T18:29:00.000Z");
const SCHOOL_ROUND_CLOSES = new Date("2027-03-10T12:30:00.000Z");

const JUDGE_INVITATION_TOKEN = /\/judge\/invitations\/([\w-]{43})(?![\w-])/;

describe("C3: physical originals path", () => {
  it("requests top-N originals, tracks dispatch/receipt/verification and admits only physically verified entries to an originals judging round", async () => {
    const h = await createHarness();

    // 1. Configure fake facility address and required settings inside the test only.
    await h.settings.set("org.foaFacilityAddress", FACILITY_ADDRESS);
    await h.settings.set(
      "artwork.packagingInstructions",
      PACKAGING_INSTRUCTIONS
    );
    await h.settings.set(SCHOOL_CHILD_ROUTE, true);

    // Publish required legal, declaration and judge onboarding documents.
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

    // 2. Create and publish a contest requiring physical originals for top 3.
    const managerUser = await h.seed.member({
      name: "Meena Rao",
      email: "meena.manager@example.com",
    });
    await h.seed.grant(managerUser, {
      role: "competition_manager",
      scope: { type: "global" },
    });
    const manager = await h.signIn(managerUser);

    const created = await h.as(manager).createCompetition(
      completeFields({
        code: "ORIG27",
        name: "Painted Paws Originals",
        participation: "institutions",
        disciplines: ["painting"],
        ageGroups: [{ label: "9–12", minAge: 9, maxAge: 12 }],
        categories: [{ discipline: "painting", ageGroup: "9–12" }],
        ageCutoffDate: "2027-06-01",
        digitalScope: "all_participants",
        shortlistPerCategory: 4,
        schoolPositions: 3,
        physicalArtwork: { kind: "top_n", count: 3 },
        publicDisplay: true,
        auctionPermitted: false,
        keyDates: KEY_DATES,
      })
    );
    if (!created.ok) {
      throw new Error(`createCompetition failed: ${JSON.stringify(created)}`);
    }
    const { id: competitionId } = created.competition;

    // Pin required legal/consent docs and set fee 0 before publishing (D23-compatible).
    for (const purpose of [
      "competition_terms",
      "privacy_notice",
      "participation",
    ] as const) {
      expect(
        await h.as(manager).attachConsentDocument({ competitionId, purpose })
      ).toMatchObject({ ok: true });
    }
    expect(
      await h.as(manager).setCompetitionFees({ competitionId, free: true })
    ).toEqual({ ok: true, changed: true });

    const rubricDraft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline: "painting" });
    if (!rubricDraft.ok) {
      throw new Error(`createRubricDraft failed: ${rubricDraft.error}`);
    }
    expect(
      await h.as(manager).publishRubric({ rubricId: rubricDraft.rubric.id })
    ).toMatchObject({ ok: true });

    expect(
      await h.as(manager).publishCompetition({ competitionId })
    ).toMatchObject({ ok: true });

    // Register and verify a school, enrol 4 students, upload 4 entries, shortlist & FoA-verify all 4.
    const schoolAdminUser = await h.seed.member({
      name: "Prakash Naik",
      email: "prakash@riverdale.example.com",
    });
    const schoolAdmin = await h.signIn(schoolAdminUser);
    const schoolSignup = await h.as(schoolAdmin).registerInstitution({
      name: "Riverdale Academy",
      type: "school",
      address: "9 River Road, Kothrud",
      pinCode: "411038",
      city: "Pune",
      state: "Maharashtra",
      country: "India",
      contactEmail: "office@riverdale.example.com",
      contactPhone: "9999900301",
      principalName: "Anita Gokhale",
      principalEmail: "principal@riverdale.example.com",
      principalPhone: "9999900302",
      authorisedPersonPhone: "9999900303",
      expectedParticipants: 80,
    });
    if (!schoolSignup.ok) {
      throw new Error(
        `registerInstitution failed: ${JSON.stringify(schoolSignup)}`
      );
    }
    const { institutionId } = schoolSignup;

    const staffAdminUser = await h.seed.member({
      name: "Nikhil Staff",
      email: "nikhil.staff@example.com",
    });
    await h.seed.grant(staffAdminUser, {
      role: "staff_admin",
      scope: { type: "global" },
    });
    expect(
      await h.as(await h.signIn(staffAdminUser)).decideInstitution({
        institutionId,
        decision: "verify",
        reason: "Verified school",
      })
    ).toMatchObject({ ok: true, status: "verified" });

    h.clock.set(REG_OPENS);
    await h.drain();

    // School admin acts as coordinator (`institution_admin` holds `institution.coordinate`).
    let sender = await h.signIn(schoolAdminUser);
    const schoolReg = await h
      .as(sender)
      .registerInstitutionForCompetition({ institutionId, competitionId });
    if (!schoolReg.ok) {
      throw new Error(
        `registerInstitutionForCompetition failed: ${JSON.stringify(schoolReg)}`
      );
    }
    const { registrationId: instRegId, reference } = schoolReg;
    const ref = { institutionId, reference };

    const studentNames = [
      "Isha Patil",
      "Rohan Joshi",
      "Neha Kulkarni",
      "Aryan Deshmukh",
    ];
    const studentRegIds: string[] = [];
    for (let i = 0; i < studentNames.length; i++) {
      const enrolled = await h.as(sender).enrolStudent({
        ...ref,
        student: {
          fullName: studentNames[i]!,
          dateOfBirth: `2016-0${i + 1}-12`,
          grade: "Class 5",
          address: `${i + 1} River Road, Pune`,
          pinCode: "411038",
          city: "Pune",
          state: "Maharashtra",
          guardianName: `Parent ${i + 1}`,
          guardianRelationship: "parent",
          guardianPhone: `999990031${i + 1}`,
          guardianEmail: `parent${i + 1}@example.com`,
        },
      });
      if (!enrolled.ok) {
        throw new Error(`enrolStudent failed: ${JSON.stringify(enrolled)}`);
      }
      studentRegIds.push(enrolled.registrationId);
    }

    expect(
      await h.as(sender).declareParticipation({
        institutionId,
        registrationId: instRegId,
        documentId: schoolDeclarationDoc.id,
      })
    ).toMatchObject({ ok: true });
    expect(await h.as(sender).payInstitutionFees(ref)).toEqual({
      ok: true,
      kind: "confirmed_free",
      confirmed: 4,
    });
    await h.drain();

    const entryCodes: string[] = [];
    for (let i = 0; i < studentRegIds.length; i++) {
      const registrationId = studentRegIds[i]!;
      const started = await h.as(sender).startEntryUpload({
        registrationId,
        discipline: "painting",
        file: {
          name: `painting-${i + 1}.jpg`,
          type: "image/jpeg",
          size: PHOTO.length,
        },
      });
      if (!started.ok) {
        throw new Error(`startEntryUpload failed: ${JSON.stringify(started)}`);
      }
      expect(
        await h.storage.put(started.uploadUrl, PHOTO, started.headers)
      ).toMatchObject({ ok: true });
      const completed = await h.as(sender).completeEntryUpload({
        registrationId,
        discipline: "painting",
        fileId: started.fileId,
        title: `Original Artwork ${i + 1}`,
        description: `Watercolour entry ${i + 1}.`,
      });
      if (!completed.ok) {
        throw new Error(
          `completeEntryUpload failed: ${JSON.stringify(completed)}`
        );
      }
      entryCodes.push(completed.entryCode);
    }
    await h.drain();

    const uploaded = await h.db
      .select({ id: entry.id, code: entry.code, status: entry.status })
      .from(entry)
      .where(inArray(entry.code, entryCodes));
    const entryByCode = new Map(uploaded.map((row) => [row.code, row]));
    const [e1, e2, e3, e4] = entryCodes.map((code) => entryByCode.get(code)!);

    // Move through school round and shortlist all 4 entries to FoA.
    h.clock.set(SUBMISSIONS_CLOSE);
    await h.drain();

    sender = await h.signIn(schoolAdminUser);
    const schoolRoundView = await h.as(sender).getSchoolRound(ref);
    if (!schoolRoundView.ok) {
      throw new Error(`getSchoolRound failed: ${schoolRoundView.error}`);
    }
    const paintingCategory = schoolRoundView.round.categories.find(
      (cat) => cat.discipline === "painting"
    )!;
    expect(
      await h.as(sender).recordPanel({
        ...ref,
        members: [{ fullName: "Smita Kulkarni", designation: "Art Teacher" }],
      })
    ).toMatchObject({ ok: true });
    expect(
      await h.as(sender).saveShortlist({
        ...ref,
        categoryId: paintingCategory.id,
        picks: [
          { entryId: e1!.id, position: 1 },
          { entryId: e2!.id, position: 2 },
          { entryId: e3!.id, position: 3 },
          { entryId: e4!.id, position: null },
        ],
      })
    ).toMatchObject({ ok: true });
    expect(await h.as(sender).certifyConduct(ref)).toMatchObject({ ok: true });
    expect(
      await h.as(sender).finaliseSchoolRound({ ...ref, judgingAttested: true })
    ).toMatchObject({ ok: true, shortlisted: 4, notShortlisted: 0 });

    // Advance to FoA judging and digitally verify all 4 shortlisted entries.
    h.clock.set(SCHOOL_ROUND_CLOSES);
    await h.drain();

    const verifierUser = await h.seed.member({
      name: "Ritu Verifier",
      email: "ritu.verifier@example.com",
    });
    await h.seed.grant(verifierUser, {
      role: "foa_verifier",
      scope: { type: "global" },
    });
    const verifier = await h.signIn(verifierUser);

    for (const item of [e1!, e2!, e3!, e4!]) {
      expect(await h.as(verifier).verifyEntry({ entryId: item.id })).toEqual({
        ok: true,
        status: "foa_verified",
      });
    }
    await h.drain();

    // 3. Request originals (top_n = 3 enforced) -> sender sees artwork code, facility address & deadline.
    const managerForOriginals = await h.signIn(managerUser);
    expect(
      await h.as(managerForOriginals).requestPhysicalArtwork({
        competitionId,
        entryIds: [e1!.id, e2!.id, e3!.id, e4!.id],
      })
    ).toEqual({ ok: false, error: "top_n_exceeded" });

    const requested = await h.as(managerForOriginals).requestPhysicalArtwork({
      competitionId,
      entryIds: [e1!.id, e2!.id, e3!.id],
    });
    if (!requested.ok) {
      throw new Error(
        `requestPhysicalArtwork failed: ${JSON.stringify(requested)}`
      );
    }
    expect(requested.artworks).toHaveLength(3);

    // Requesting a 4th original still respects the top-3 ceiling.
    expect(
      await h.as(managerForOriginals).requestPhysicalArtwork({
        competitionId,
        entryIds: [e4!.id],
      })
    ).toEqual({ ok: false, error: "top_n_exceeded" });

    const artworkByEntryId = new Map(
      requested.artworks.map((art) => [art.entryId, art])
    );
    const art1 = artworkByEntryId.get(e1!.id)!;
    const art2 = artworkByEntryId.get(e2!.id)!;
    const art3 = artworkByEntryId.get(e3!.id)!;
    for (const art of [art1, art2, art3]) {
      expect(art.artworkCode).toMatch(/^ORIG27-A-[0-9A-HJKMNP-TV-Z]{6}$/);
      expect(art.dispatchDeadline).toBeInstanceOf(Date);
    }
    await h.drain();

    // Sender sees artwork IDs, fake facility address, packaging instructions and deadline.
    sender = await h.signIn(schoolAdminUser);
    const senderList = await h.as(sender).listMyArtworks();
    expect(senderList.ok).toBe(true);
    if (!senderList.ok) return;
    expect(senderList.artworks).toHaveLength(3);
    for (const art of [art1, art2, art3]) {
      expect(senderList.artworks).toContainEqual(
        expect.objectContaining({
          artworkId: art.artworkId,
          artworkCode: art.artworkCode,
          status: "requested",
          facilityAddress: FACILITY_ADDRESS,
          packagingInstructions: PACKAGING_INSTRUCTIONS,
          dispatchDeadline: art.dispatchDeadline,
          institutionSender: true,
        })
      );
    }
    expect(
      h.email
        .inbox(schoolAdminUser.email)
        .some(
          (msg) =>
            msg.text.includes(art1.artworkCode) &&
            msg.text.includes(FACILITY_ADDRESS)
        )
    ).toBe(true);

    // 4. Dispatch art1 and art2 with courier + tracking number; leave art3 in `requested`.
    expect(
      await h.as(sender).recordArtworkDispatch({
        artworkIds: [art1.artworkId, art2.artworkId],
        courierName: "  Blue Dart ",
        trackingNumber: " bd 990011 ",
      })
    ).toMatchObject({ ok: true });

    const staffBoard = await h
      .as(managerForOriginals)
      .listArtworks({ competitionId });
    expect(staffBoard).toMatchObject({
      ok: true,
      artworks: expect.arrayContaining([
        expect.objectContaining({
          artworkId: art1.artworkId,
          status: "dispatched",
          courierName: "Blue Dart",
          trackingNumber: "BD990011",
        }),
        expect.objectContaining({
          artworkId: art2.artworkId,
          status: "dispatched",
          courierName: "Blue Dart",
          trackingNumber: "BD990011",
        }),
        expect.objectContaining({
          artworkId: art3.artworkId,
          status: "requested",
          courierName: null,
          trackingNumber: null,
        }),
      ]),
    });

    // 5. Staff mark art1 received -> upload condition photos -> verify art1.
    // Leave art2 `dispatched` and art3 `requested`.
    expect(
      await h.as(verifier).markArtworkReceived({ artworkId: art1.artworkId })
    ).toEqual({ ok: true });
    await h.drain();
    expect(h.email.lastTo(schoolAdminUser.email)?.subject).toContain(
      "received"
    );

    // Create an originals judging round (`judgesPhysical: true`) before art1 is verified:
    // even a `received` (unverified) artwork must be excluded!
    const createdRound = await h.as(managerForOriginals).createJudgingRound({
      competitionId,
      name: "Originals National Final",
      level: "national",
      judgesPhysical: true,
    });
    if (!createdRound.ok) {
      throw new Error(`createJudgingRound failed: ${createdRound.error}`);
    }
    const { roundId } = createdRound;

    const beforeVerifyAdmission = await h.as(managerForOriginals).admitToPool({
      roundId,
      entryIds: [e1!.id, e2!.id, e3!.id],
    });
    expect(beforeVerifyAdmission).toEqual({
      ok: true,
      admitted: 0,
      alreadyAdmitted: 0,
      refused: [
        { entryId: e1!.id, reason: "not_physically_ready" },
        { entryId: e2!.id, reason: "not_physically_ready" },
        { entryId: e3!.id, reason: "not_physically_ready" },
      ],
    });

    // Staff upload clean private front/back condition photos and verify art1.
    const photos = await conditionPhotos(h, verifier, art1.artworkId);
    expect(
      await h.as(verifier).verifyArtwork({
        artworkId: art1.artworkId,
        ...verificationDetails,
        photos,
      })
    ).toEqual({ ok: true });

    expect(
      await h.as(verifier).getArtworkCustody({ artworkId: art1.artworkId })
    ).toMatchObject({
      ok: true,
      status: "verified",
      storageLocation: verificationDetails.storageLocation,
    });
    expect(await isPhysicallyReadyForJudging(h.db, e1!.id)).toBe(true);
    expect(await isPhysicallyReadyForJudging(h.db, e2!.id)).toBe(false);
    expect(await isPhysicallyReadyForJudging(h.db, e3!.id)).toBe(false);

    // 6. Originals judging round admits ONLY the physically verified entry (e1);
    // dispatched (e2), requested (e3) and unrequested (e4) entries are excluded.
    const afterVerifyAdmission = await h.as(managerForOriginals).admitToPool({
      roundId,
      entryIds: [e1!.id, e2!.id, e3!.id, e4!.id],
    });
    expect(afterVerifyAdmission).toEqual({
      ok: true,
      admitted: 1,
      alreadyAdmitted: 0,
      refused: [
        { entryId: e2!.id, reason: "not_physically_ready" },
        { entryId: e3!.id, reason: "not_physically_ready" },
        { entryId: e4!.id, reason: "not_physically_ready" },
      ],
    });

    // Pool-all admission (omitting entryIds) also leaves only e1 in the pool.
    expect(
      await h.as(managerForOriginals).admitToPool({ roundId })
    ).toMatchObject({
      ok: true,
      admitted: 0,
      alreadyAdmitted: 1,
    });

    const poolRows = await h.db
      .select({ entryId: roundEntry.entryId })
      .from(roundEntry)
      .where(eq(roundEntry.roundId, roundId));
    expect(poolRows).toEqual([{ entryId: e1!.id }]);

    // Open the originals round, onboard a judge, and verify only e1 can be assigned & scored.
    const judgeUser = await h.seed.member({
      name: "Prof. Sunita Rao",
      email: "sunita.judge@example.com",
    });
    expect(
      await h
        .as(managerForOriginals)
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
      await h.as(managerForOriginals).openJudgingRound({ roundId })
    ).toEqual({ ok: true });

    const assigned = await h.as(managerForOriginals).assignEntries({
      roundId,
      judgeUserId: judgeUser.id,
      entryIds: [e1!.id, e2!.id, e3!.id],
    });
    expect(assigned).toMatchObject({
      ok: true,
      assigned: 1,
      refused: expect.arrayContaining([
        expect.objectContaining({ entryId: e2!.id }),
        expect.objectContaining({ entryId: e3!.id }),
      ]),
    });

    const blind = await h
      .as(judge)
      .getBlindEntry({ roundId, entryCode: e1!.code });
    if (!blind.ok) throw new Error(`getBlindEntry failed: ${blind.error}`);
    expect(
      await h.as(judge).saveScoreSheet({
        roundId,
        entryCode: e1!.code,
        baseVersion: blind.sheet.version,
        scores: Object.fromEntries(
          blind.criteria.map((criterion) => [criterion.id, 9])
        ),
      })
    ).toMatchObject({ ok: true, progress: "complete" });
  }, 30_000);
});
