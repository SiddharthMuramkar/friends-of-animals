import { randomInt } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditLog,
  certificate,
  certificateArchive,
  competition,
  consentDocument,
  consentEvent,
  consentLink,
  criterionScore,
  entry,
  entryFile,
  fileAsset,
  fileDerivative,
  fileProcessing,
  galleryItem,
  institution,
  institutionInvitation,
  institutionRegistration,
  judgingRound,
  outbox,
  participantProfile,
  paymentBatch,
  paymentBatchItem,
  registration,
  resultAward,
  resultRelease,
  roundAssignment,
  roundEntry,
  roundResult,
  rubric,
  rubricCriterion,
  schoolRound,
  scoreSheet,
  signupAllowlistEntry,
  userRole,
} from "@/server/db/schema";
import { SIGNUP_ALLOWLIST_EMAIL } from "@/server/identity/signup-eligibility";
import { uuidv7 } from "@/server/ids";
import type { CompetitionFields } from "@/server/modules/competitions";
import { completeFields } from "@/server/modules/competitions/testing";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import { SCHOOL_DECLARATION_PURPOSE } from "@/server/modules/consent/school-declaration-version";
import { PHOTO } from "@/server/modules/entries/testing";
import {
  adultForm,
  openToIndividuals,
} from "@/server/modules/participants/testing";
import { seedConsentLinkTemplates } from "@/server/seed/consent-link-templates";
import { createPgWorld, type PgWorld } from "@/test/pg";

import {
  cleanupSmokeTest,
  formatCleanupSmokeTestReport,
  slugifyInstitutionName,
} from "./cleanup-smoke-test";

const INVITATION_TOKEN = /\/invitations\/([\w-]{43})(?![\w-])/;
const JUDGE_INVITATION_TOKEN = /\/judge\/invitations\/([\w-]{43})(?![\w-])/;
const CONSENT_LINK_TOKEN = /\/consent\/([\w-]{43})(?![\w-])/;

function randomCompetitionCode(prefix: string, yearTwoDigits = "27"): string {
  const letters = Array.from({ length: 3 }, () =>
    String.fromCharCode(65 + randomInt(26))
  ).join("");
  return `${prefix}${letters}${yearTwoDigits}`;
}

async function ensureConsentDocument(
  world: PgWorld,
  purpose:
    | "competition_terms"
    | "privacy_notice"
    | "participation"
    | "public_display"
    | "social_media"
    | "school_participation_declaration"
    | "judge_conduct"
    | "judge_confidentiality"
): Promise<string> {
  const [existing] = await world.db
    .select({ id: consentDocument.id })
    .from(consentDocument)
    .where(eq(consentDocument.purpose, purpose))
    .limit(1);
  if (existing) return existing.id;
  const created = await insertConsentDocumentVersion(
    world.db,
    { now: world.clock.now(), publishedByUserId: null },
    {
      purpose,
      title: `Smoke test ${purpose}`,
      body: {
        short: [[`Summary for ${purpose}`]],
        sections: [
          {
            id: "terms",
            title: "Terms",
            blocks: [{ p: [`Full text for ${purpose}`] }],
          },
        ],
      },
      legalRevisionId: null,
    }
  );
  return created.id;
}

async function insertAllowlistEmail(world: PgWorld, email: string) {
  const now = world.clock.now();
  const normalised = email.trim().toLowerCase();
  const id = uuidv7(now);
  await world.db.insert(signupAllowlistEntry).values({
    id,
    emailCiphertext: world.deps.cipher.encrypt(
      SIGNUP_ALLOWLIST_EMAIL,
      normalised
    ),
    emailHash: world.deps.blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, normalised),
    createdAt: now,
    expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
  });
  return id;
}

type SeededSmokeCycle = {
  competitionId: string;
  competitionSlug: string;
  competitionCode: string;
  institutionId: string;
  institutionName: string;
  institutionSlug: string;
  institutionCode: string;
  institutionRegistrationId: string;
  registrationIds: string[];
  entryIds: string[];
  rubricId: string;
  judgingRoundId: string;
  releaseId: string;
  galleryItemId: string;
  fileAssetIds: string[];
  allowlistEmails: string[];
  allowlistEntryIds: string[];
};

async function seedRealisticSmokeCycle(
  world: PgWorld,
  label: string,
  year: number
): Promise<SeededSmokeCycle> {
  world.clock.set(new Date(`${year}-01-10T00:00:00.000Z`));
  await world.deps.settings.set(SCHOOL_CHILD_ROUTE, true);
  await seedConsentLinkTemplates(world.deps);

  await ensureConsentDocument(world, "competition_terms");
  await ensureConsentDocument(world, "privacy_notice");
  await ensureConsentDocument(world, "participation");
  await ensureConsentDocument(world, "public_display");
  await ensureConsentDocument(world, "social_media");
  const schoolDeclarationDocId = await ensureConsentDocument(
    world,
    SCHOOL_DECLARATION_PURPOSE
  );
  const judgeConductDocId = await ensureConsentDocument(world, "judge_conduct");
  const judgeConfidentialityDocId = await ensureConsentDocument(
    world,
    "judge_confidentiality"
  );

  const keyDates: CompetitionFields["keyDates"] = {
    registration_opens: `${year}-02-01T09:00`,
    registration_closes: `${year}-02-20T18:00`,
    submissions_close: `${year}-02-28T23:59`,
    school_round_closes: `${year}-03-10T18:00`,
  };

  const manager1User = await world.seed.member({
    name: `Manager One ${label}`,
    email: world.uniqueEmail(),
  });
  await world.seed.grant(manager1User, {
    role: "competition_manager",
    scope: { type: "global" },
  });
  await world.seed.authenticator(manager1User);
  const manager1 = await world.signedIn(manager1User, { secondFactor: true });

  const code = randomCompetitionCode("SMK", String(year).slice(-2));
  const created = await world.as(manager1).createCompetition(
    completeFields({
      code,
      name: `Smoke Cycle ${label} ${code}`,
      participation: "institutions",
      disciplines: ["drawing"],
      ageGroups: [{ label: "9–12", minAge: 9, maxAge: 12 }],
      categories: [{ discipline: "drawing", ageGroup: "9–12" }],
      ageCutoffDate: `${year}-06-01`,
      digitalScope: "all_participants",
      shortlistPerCategory: 2,
      schoolPositions: 2,
      physicalArtwork: { kind: "not_required" },
      publicDisplay: true,
      auctionPermitted: false,
      keyDates,
    })
  );
  if (!created.ok) {
    throw new Error(`createCompetition failed: ${JSON.stringify(created)}`);
  }
  const { id: competitionId, slug: competitionSlug } = created.competition;

  for (const purpose of [
    "competition_terms",
    "privacy_notice",
    "participation",
    "public_display",
    "social_media",
  ] as const) {
    const attached = await world
      .as(manager1)
      .attachConsentDocument({ competitionId, purpose });
    if (!attached.ok) throw new Error(`attach ${purpose} failed`);
  }
  await world.as(manager1).setCompetitionFees({ competitionId, free: true });

  const rubricDraft = await world
    .as(manager1)
    .createRubricDraft({ competitionId, discipline: "drawing" });
  if (!rubricDraft.ok) throw new Error(`rubricDraft: ${rubricDraft.error}`);
  const rubricId = rubricDraft.rubric.id;
  const pubRubric = await world.as(manager1).publishRubric({ rubricId });
  if (!pubRubric.ok) throw new Error(`publishRubric failed`);

  const pubComp = await world
    .as(manager1)
    .publishCompetition({ competitionId });
  if (!pubComp.ok) throw new Error(`publishCompetition failed`);

  // Register & verify school.
  const schoolAdminEmail = world.uniqueEmail();
  const coordinatorEmail = world.uniqueEmail();
  const schoolContactEmail = world.uniqueEmail();
  const principalEmail = world.uniqueEmail();
  const guardian1Email = world.uniqueEmail();
  const guardian2Email = world.uniqueEmail();

  const allowlistEmails = [
    schoolAdminEmail,
    coordinatorEmail,
    schoolContactEmail,
    principalEmail,
    guardian1Email,
    guardian2Email,
  ];
  const allowlistEntryIds: string[] = [];
  for (const addr of allowlistEmails) {
    allowlistEntryIds.push(await insertAllowlistEmail(world, addr));
  }

  const schoolAdminUser = await world.seed.member({
    name: `School Admin ${label}`,
    email: schoolAdminEmail,
  });
  const schoolAdmin = await world.signedIn(schoolAdminUser);
  const institutionName = `Test Academy (${label} ${code})`;
  const schoolSignup = await world.as(schoolAdmin).registerInstitution({
    name: institutionName,
    type: "school",
    address: "14 Smoke Test Lane, Pune",
    pinCode: "411001",
    city: "Pune",
    state: "Maharashtra",
    country: "India",
    contactEmail: schoolContactEmail,
    contactPhone: "9999900001",
    principalName: "Dr. Smoke Principal",
    principalEmail,
    principalPhone: "9999900002",
    authorisedPersonPhone: "9999900003",
    expectedParticipants: 40,
  });
  if (!schoolSignup.ok) {
    throw new Error(
      `registerInstitution failed: ${JSON.stringify(schoolSignup)}`
    );
  }
  const { institutionId } = schoolSignup;

  const staffAdminUser = await world.seed.member({
    name: `Staff Admin ${label}`,
    email: world.uniqueEmail(),
  });
  await world.seed.grant(staffAdminUser, {
    role: "staff_admin",
    scope: { type: "global" },
  });
  await world.seed.authenticator(staffAdminUser);
  const staffAdmin = await world.signedIn(staffAdminUser, {
    secondFactor: true,
  });
  const verified = await world.as(staffAdmin).decideInstitution({
    institutionId,
    decision: "verify",
    reason: "Verified for smoke test",
  });
  if (!verified.ok) throw new Error(`decideInstitution failed`);
  const institutionCode = verified.institutionCode!;
  await world.drain();

  const coordinatorUser = await world.seed.member({
    name: `Coordinator ${label}`,
    email: coordinatorEmail,
  });
  const invitedCoord = await world.as(schoolAdmin).inviteCoordinator({
    institutionId,
    identifier: coordinatorEmail,
  });
  if (!invitedCoord.ok) throw new Error(`inviteCoordinator failed`);
  await world.drain();
  const coordToken = INVITATION_TOKEN.exec(
    world.deps.email.lastTo(coordinatorEmail)?.text ?? ""
  )?.[1];
  if (!coordToken) throw new Error("Missing coordinator invitation token");
  let coordinator = await world.signedIn(coordinatorUser);
  const acceptedCoord = await world
    .as(coordinator)
    .acceptInvitation({ token: coordToken });
  if (!acceptedCoord.ok) throw new Error("acceptInvitation failed");

  // Open registration -> register school -> enrol 2 students -> confirm free.
  world.clock.set(new Date(`${year}-02-01T03:30:00.000Z`));
  await world.drain();

  coordinator = await world.signedIn(coordinatorUser);
  const schoolReg = await world
    .as(coordinator)
    .registerInstitutionForCompetition({ institutionId, competitionId });
  if (!schoolReg.ok)
    throw new Error(`registerInstitutionForCompetition failed`);
  const { registrationId: institutionRegistrationId, reference } = schoolReg;
  const ref = { institutionId, reference };

  const students = [
    {
      fullName: `Student One ${label}`,
      dateOfBirth: `${year - 11}-04-10`,
      grade: "Class 5",
      address: "14 Smoke Test Lane, Pune",
      pinCode: "411001",
      city: "Pune",
      state: "Maharashtra",
      guardianName: "Guardian One",
      guardianRelationship: "parent" as const,
      guardianPhone: "9999900101",
      guardianEmail: guardian1Email,
    },
    {
      fullName: `Student Two ${label}`,
      dateOfBirth: `${year - 12}-08-22`,
      grade: "Class 6",
      address: "22 River Road, Pune",
      pinCode: "411001",
      city: "Pune",
      state: "Maharashtra",
      guardianName: "Guardian Two",
      guardianRelationship: "parent" as const,
      guardianPhone: "9999900102",
      guardianEmail: guardian2Email,
    },
  ];
  const registrationIds: string[] = [];
  for (const student of students) {
    const enrolled = await world
      .as(coordinator)
      .enrolStudent({ ...ref, student });
    if (!enrolled.ok) {
      throw new Error(`enrolStudent failed: ${JSON.stringify(enrolled)}`);
    }
    registrationIds.push(enrolled.registrationId);
  }

  await world.as(coordinator).declareParticipation({
    institutionId,
    registrationId: institutionRegistrationId,
    documentId: schoolDeclarationDocId,
  });
  const paid = await world.as(coordinator).payInstitutionFees(ref);
  if (!paid.ok) throw new Error(`payInstitutionFees failed`);
  await world.drain();

  // Upload 2 entries, scan & process media.
  const entryCodes: string[] = [];
  for (let i = 0; i < registrationIds.length; i++) {
    const registrationId = registrationIds[i]!;
    const started = await world.as(coordinator).startEntryUpload({
      registrationId,
      discipline: "drawing",
      file: {
        name: `smoke-${i + 1}.jpg`,
        type: "image/jpeg",
        size: PHOTO.length,
      },
    });
    if (!started.ok) throw new Error(`startEntryUpload failed`);
    await world.storage.put(started.uploadUrl, PHOTO, started.headers);
    const completed = await world.as(coordinator).completeEntryUpload({
      registrationId,
      discipline: "drawing",
      fileId: started.fileId,
      title: `Smoke Artwork ${i + 1}`,
      description: `Smoke test submission ${i + 1}`,
    });
    if (!completed.ok) throw new Error(`completeEntryUpload failed`);
    entryCodes.push(completed.entryCode);
  }
  await world.drain();

  const uploadedEntries = await world.db
    .select({
      id: entry.id,
      code: entry.code,
      profileId: entry.participantProfileId,
    })
    .from(entry)
    .where(inArray(entry.code, entryCodes));
  const entryByCode = new Map(uploadedEntries.map((r) => [r.code, r]));
  const e1 = entryByCode.get(entryCodes[0]!)!;
  const e2 = entryByCode.get(entryCodes[1]!)!;

  // School round -> rank & finalise.
  world.clock.set(new Date(`${year}-02-28T18:29:00.000Z`));
  await world.drain();

  coordinator = await world.signedIn(coordinatorUser);
  const roundView = await world.as(coordinator).getSchoolRound(ref);
  if (!roundView.ok) throw new Error(`getSchoolRound failed`);
  const drawingCategory = roundView.round.categories[0]!;
  await world.as(coordinator).recordPanel({
    ...ref,
    members: [{ fullName: "Teacher Panel", designation: "Art Teacher" }],
  });
  await world.as(coordinator).saveShortlist({
    ...ref,
    categoryId: drawingCategory.id,
    picks: [
      { entryId: e1.id, position: 1 },
      { entryId: e2.id, position: 2 },
    ],
  });
  await world.as(coordinator).certifyConduct(ref);
  const finalised = await world.as(coordinator).finaliseSchoolRound({
    ...ref,
    judgingAttested: true,
  });
  if (!finalised.ok) throw new Error(`finaliseSchoolRound failed`);

  // Advance -> foa_judging.
  world.clock.set(new Date(`${year}-03-10T12:30:00.000Z`));
  await world.drain();

  // FoA verification.
  const verifierUser = await world.seed.member({
    name: `Verifier ${label}`,
    email: world.uniqueEmail(),
  });
  await world.seed.grant(verifierUser, {
    role: "foa_verifier",
    scope: { type: "global" },
  });
  await world.seed.authenticator(verifierUser);
  const verifier = await world.signedIn(verifierUser, { secondFactor: true });
  for (const entryId of [e1.id, e2.id]) {
    const v = await world.as(verifier).verifyEntry({ entryId });
    if (!v.ok) throw new Error(`verifyEntry failed`);
  }
  await world.drain();

  // Judging round -> onboard judge -> score -> lock -> outcomes.
  const managerForJudging = await world.signedIn(manager1User, {
    secondFactor: true,
  });
  const createdRound = await world.as(managerForJudging).createJudgingRound({
    competitionId,
    name: `National Final ${label}`,
    level: "national",
    judgesPhysical: false,
  });
  if (!createdRound.ok) throw new Error(`createJudgingRound failed`);
  const judgingRoundId = createdRound.roundId;

  await world.as(managerForJudging).admitToPool({
    roundId: judgingRoundId,
    entryIds: [e1.id, e2.id],
  });

  const judgeUser = await world.seed.member({
    name: `Judge ${label}`,
    email: world.uniqueEmail(),
  });
  await world
    .as(managerForJudging)
    .inviteJudge({ roundId: judgingRoundId, email: judgeUser.email });
  await world.drain();
  const judgeToken = JUDGE_INVITATION_TOKEN.exec(
    world.deps.email.lastTo(judgeUser.email)?.text ?? ""
  )?.[1];
  if (!judgeToken) throw new Error("Missing judge invitation token");
  const judge = await world.signedIn(judgeUser);
  await world.as(judge).acceptJudgeInvitation({ token: judgeToken });
  await world.as(judge).acceptJudgeTerms({
    roundId: judgingRoundId,
    conductDocumentId: judgeConductDocId,
    confidentialityDocumentId: judgeConfidentialityDocId,
  });
  await world.as(judge).declareConflicts({
    roundId: judgingRoundId,
    declaration: { none: true },
  });
  await world.as(managerForJudging).assignEntries({
    roundId: judgingRoundId,
    judgeUserId: judgeUser.id,
    entryIds: [e1.id, e2.id],
  });
  await world
    .as(managerForJudging)
    .openJudgingRound({ roundId: judgingRoundId });

  for (const [entryCode, val] of [
    [e1.code, 9],
    [e2.code, 7],
  ] as const) {
    const blind = await world
      .as(judge)
      .getBlindEntry({ roundId: judgingRoundId, entryCode });
    if (!blind.ok) throw new Error(`getBlindEntry failed`);
    await world.as(judge).saveScoreSheet({
      roundId: judgingRoundId,
      entryCode,
      baseVersion: blind.sheet.version,
      scores: Object.fromEntries(blind.criteria.map((c) => [c.id, val])),
    });
  }
  await world
    .as(managerForJudging)
    .lockJudgingRound({ roundId: judgingRoundId });
  await world.as(managerForJudging).tagRoundOutcomes({
    roundId: judgingRoundId,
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
  });

  // Two-person results release & publish -> certificates & archive.
  const publishAt = new Date(
    world.clock.now().getTime() + 30 * 60_000
  ).toISOString();
  const prepared = await world.as(managerForJudging).prepareResultsRelease({
    competitionId,
    sourceRoundId: judgingRoundId,
    publishAt,
    deliveryNote: "Certificates via school.",
  });
  if (!prepared.ok) throw new Error(`prepareResultsRelease failed`);
  const { releaseId } = prepared;

  const manager2User = await world.seed.member({
    name: `Manager Two ${label}`,
    email: world.uniqueEmail(),
  });
  await world.seed.grant(manager2User, {
    role: "competition_manager",
    scope: { type: "global" },
  });
  await world.seed.authenticator(manager2User);
  const manager2 = await world.signedIn(manager2User, { secondFactor: true });
  await world.as(manager2).approveResultsRelease({ competitionId, releaseId });

  world.clock.set(new Date(publishAt));
  await world.drain();

  coordinator = await world.signedIn(coordinatorUser);
  const archive = await world
    .as(coordinator)
    .requestInstitutionCertificateArchive(ref);
  if (!archive.ok) throw new Error(`requestArchive failed`);
  await world.drain();

  // Guardian public_display consent via consent link -> curate & publish gallery item.
  const sentLink = await world.as(coordinator).sendConsentLink({
    institutionId,
    registrationId: institutionRegistrationId,
    studentId: e1.profileId,
    channel: "email",
    address: guardian1Email,
  });
  if (!sentLink.ok) throw new Error(`sendConsentLink failed`);
  await world.drain();
  const consentToken = CONSENT_LINK_TOKEN.exec(
    world.deps.email.lastTo(guardian1Email)?.text ?? ""
  )?.[1];
  if (!consentToken) throw new Error("Missing consent link token");
  const visitor = world.as({
    kind: "visitor",
    meta: { ip: "203.0.113.10", userAgent: "pg-test" },
  });
  await visitor.sendConsentLinkCode({ token: consentToken });
  const otp = world.deps.email.codeFor(guardian1Email);
  if (!otp) throw new Error("Missing consent OTP");
  const verifiedCode = await visitor.verifyConsentLinkCode({
    token: consentToken,
    code: otp,
  });
  if (!verifiedCode.ok) throw new Error("verifyConsentLinkCode failed");
  await visitor.answerConsentLink({
    token: consentToken,
    sessionToken: verifiedCode.sessionToken,
    answers: { public_display: "give", social_media: "decline" },
  });

  const curatorUser = await world.seed.member({
    name: `Curator ${label}`,
    email: world.uniqueEmail(),
  });
  await world.seed.grant(curatorUser, {
    role: "content_manager",
    scope: { type: "global" },
  });
  await world.seed.authenticator(curatorUser);
  const curator = await world.signedIn(curatorUser, { secondFactor: true });
  const picked = await world.as(curator).pickGalleryEntry({ entryId: e1.id });
  if (!picked.ok) throw new Error(`pickGalleryEntry failed: ${picked.error}`);
  const itemRef = { itemId: picked.itemId };
  const edited = await world.as(curator).editGalleryItem({
    ...itemRef,
    title: `Smoke Curated ${label}`,
    story: "Created during the smoke-test cycle.",
    featured: false,
  });
  if (!edited.ok) throw new Error(`editGalleryItem failed`);
  await world.drain();
  const publishedGallery = await world.as(curator).publishGalleryItem(itemRef);
  if (!publishedGallery.ok) throw new Error(`publishGalleryItem failed`);

  const entryFileRows = await world.db
    .select({ fileAssetId: entryFile.fileAssetId })
    .from(entryFile)
    .where(inArray(entryFile.entryId, [e1.id, e2.id]));
  const certRows = await world.db
    .select({ pdfFileId: certificate.pdfFileId })
    .from(certificate)
    .where(eq(certificate.competitionId, competitionId));
  const [galleryFileRow] = await world.db
    .select({ fileId: galleryItem.fileId })
    .from(galleryItem)
    .where(eq(galleryItem.id, picked.itemId));

  const fileAssetIds = [
    ...new Set(
      [
        ...entryFileRows.map((r) => r.fileAssetId),
        ...certRows.map((r) => r.pdfFileId),
        galleryFileRow?.fileId ?? null,
      ].filter((id): id is string => id !== null)
    ),
  ];

  return {
    competitionId,
    competitionSlug,
    competitionCode: code,
    institutionId,
    institutionName,
    institutionSlug: slugifyInstitutionName(institutionName),
    institutionCode,
    institutionRegistrationId,
    registrationIds,
    entryIds: [e1.id, e2.id],
    rubricId,
    judgingRoundId,
    releaseId,
    galleryItemId: picked.itemId,
    fileAssetIds,
    allowlistEmails,
    allowlistEntryIds,
  };
}

describe("cleanupSmokeTest (real Postgres)", () => {
  let world: PgWorld;

  beforeAll(() => {
    world = createPgWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  it("runs dry-run without mutating any rows, enforces guards, and cleanly removes the full smoke-test cycle while preserving unrelated production rows", async () => {
    const smoke = await seedRealisticSmokeCycle(world, "Smoke", 2027);
    const prod = await seedRealisticSmokeCycle(world, "ProdKeep", 2028);

    const visitor = world.as({
      kind: "visitor",
      meta: { ip: "203.0.113.11", userAgent: "pg-test" },
    });
    expect(
      await visitor.getPublicGalleryItem({ itemId: smoke.galleryItemId })
    ).not.toBeNull();
    expect(
      await visitor.getPublicGalleryItem({ itemId: prod.galleryItemId })
    ).not.toBeNull();

    const auditCountBefore = await world.db
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLog);
    const consentDocCountBefore = await world.db
      .select({ n: sql<number>`count(*)::int` })
      .from(consentDocument);

    // 1. Dry-run by default: reports exact planned counts and mutates NOTHING.
    const dryRun = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: smoke.competitionSlug,
        institutionSlug: smoke.institutionSlug,
        allowlistEmails: smoke.allowlistEmails,
        apply: false,
      }
    );
    expect(dryRun.ok).toBe(true);
    if (!dryRun.ok) return;
    expect(dryRun.mode).toBe("dry_run");
    expect(dryRun.counts.competition).toBe(1);
    expect(dryRun.counts.institution).toBe(1);
    expect(dryRun.counts.registration).toBe(2);
    expect(dryRun.counts.entry).toBe(2);
    expect(dryRun.counts.gallery_item).toBe(1);
    expect(dryRun.counts.rubric).toBe(1);
    expect(dryRun.counts.judging_round).toBe(1);
    expect(dryRun.counts.result_release).toBe(1);
    expect(dryRun.counts.result_award).toBe(2);
    expect(dryRun.counts.score_sheet).toBe(2);
    expect(dryRun.counts.school_round).toBe(1);
    expect(dryRun.counts.certificate).toBeGreaterThanOrEqual(4);
    expect(dryRun.counts.signup_allowlist_entry).toBe(
      smoke.allowlistEmails.length
    );

    const dryRunReport = formatCleanupSmokeTestReport(dryRun);
    expect(dryRunReport).toContain("DRY RUN");
    expect(dryRunReport).toContain(smoke.competitionSlug);
    for (const email of smoke.allowlistEmails) {
      expect(dryRunReport).not.toContain(email);
    }

    // Confirm dry-run left the smoke competition & gallery completely untouched.
    expect(
      await world.db
        .select({ id: competition.id })
        .from(competition)
        .where(eq(competition.id, smoke.competitionId))
    ).toHaveLength(1);
    expect(
      await world.db
        .select({ id: galleryItem.id })
        .from(galleryItem)
        .where(eq(galleryItem.id, smoke.galleryItemId))
    ).toHaveLength(1);

    // 2. Unlisted-email guard: omitting even ONE guardian email aborts cleanly and never leaks the email.
    const omittedEmail =
      smoke.allowlistEmails[smoke.allowlistEmails.length - 1]!;
    const missingEmailRefusal = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: smoke.competitionSlug,
        institutionSlug: smoke.institutionCode,
        allowlistEmails: smoke.allowlistEmails.slice(0, -1),
        apply: true,
        confirmDelete: smoke.competitionSlug,
      }
    );
    expect(missingEmailRefusal).toMatchObject({
      ok: false,
      code: "unlisted_emails",
    });
    if (!missingEmailRefusal.ok) {
      expect(missingEmailRefusal.message).not.toContain(omittedEmail);
      expect(formatCleanupSmokeTestReport(missingEmailRefusal)).not.toContain(
        omittedEmail
      );
    }

    // 3. Apply mode with mismatched confirmDelete refuses before touching DB.
    const mismatchRefusal = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: smoke.competitionSlug,
        institutionSlug: smoke.institutionSlug,
        allowlistEmails: smoke.allowlistEmails,
        apply: true,
        confirmDelete: "wrong-slug",
      }
    );
    expect(mismatchRefusal).toMatchObject({
      ok: false,
      code: "confirm_delete_mismatch",
    });

    // 4. Apply mode removes the entire smoke-test cycle cleanly in one transaction.
    const applied = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: smoke.competitionSlug,
        institutionSlug: smoke.institutionCode,
        allowlistEmails: smoke.allowlistEmails,
        apply: true,
        confirmDelete: smoke.competitionSlug,
      }
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.mode).toBe("applied");
    expect(applied.counts).toEqual(dryRun.counts);
    expect(applied.totalRows).toBe(dryRun.totalRows);

    // Public views no longer show the smoke competition or gallery item,
    // while unrelated production items remain visible.
    expect(
      await visitor.getPublicGalleryItem({ itemId: smoke.galleryItemId })
    ).toBeNull();
    expect(
      await visitor.getPublishedCompetition({ slug: smoke.competitionSlug })
    ).toBeNull();
    expect(
      await visitor.getPublicGalleryItem({ itemId: prod.galleryItemId })
    ).not.toBeNull();
    expect(
      await visitor.getPublishedCompetition({ slug: prod.competitionSlug })
    ).not.toBeNull();

    // Zero smoke-test rows remain anywhere.
    expect(
      await world.db
        .select({ id: competition.id })
        .from(competition)
        .where(eq(competition.id, smoke.competitionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: institution.id })
        .from(institution)
        .where(eq(institution.id, smoke.institutionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: institutionRegistration.id })
        .from(institutionRegistration)
        .where(eq(institutionRegistration.id, smoke.institutionRegistrationId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: registration.id })
        .from(registration)
        .where(inArray(registration.id, smoke.registrationIds))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: entry.id })
        .from(entry)
        .where(inArray(entry.id, smoke.entryIds))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: galleryItem.id })
        .from(galleryItem)
        .where(eq(galleryItem.id, smoke.galleryItemId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: rubric.id })
        .from(rubric)
        .where(eq(rubric.id, smoke.rubricId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: judgingRound.id })
        .from(judgingRound)
        .where(eq(judgingRound.id, smoke.judgingRoundId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: resultRelease.id })
        .from(resultRelease)
        .where(eq(resultRelease.id, smoke.releaseId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ releaseId: resultAward.releaseId })
        .from(resultAward)
        .where(eq(resultAward.releaseId, smoke.releaseId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: scoreSheet.id })
        .from(scoreSheet)
        .where(eq(scoreSheet.roundId, smoke.judgingRoundId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ roundId: roundEntry.roundId })
        .from(roundEntry)
        .where(eq(roundEntry.roundId, smoke.judgingRoundId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ roundId: roundAssignment.roundId })
        .from(roundAssignment)
        .where(eq(roundAssignment.roundId, smoke.judgingRoundId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ roundId: roundResult.roundId })
        .from(roundResult)
        .where(eq(roundResult.roundId, smoke.judgingRoundId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(eq(schoolRound.competitionId, smoke.competitionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: certificate.id })
        .from(certificate)
        .where(eq(certificate.competitionId, smoke.competitionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: certificateArchive.id })
        .from(certificateArchive)
        .where(
          eq(
            certificateArchive.institutionRegistrationId,
            smoke.institutionRegistrationId
          )
        )
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: consentLink.id })
        .from(consentLink)
        .where(eq(consentLink.competitionId, smoke.competitionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: consentEvent.id })
        .from(consentEvent)
        .where(eq(consentEvent.competitionId, smoke.competitionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: participantProfile.id })
        .from(participantProfile)
        .where(
          eq(participantProfile.managingInstitutionId, smoke.institutionId)
        )
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: institutionInvitation.id })
        .from(institutionInvitation)
        .where(eq(institutionInvitation.institutionId, smoke.institutionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: userRole.id })
        .from(userRole)
        .where(eq(userRole.scopeId, smoke.institutionId))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: fileAsset.id })
        .from(fileAsset)
        .where(inArray(fileAsset.id, smoke.fileAssetIds))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: fileDerivative.id })
        .from(fileDerivative)
        .where(inArray(fileDerivative.fileAssetId, smoke.fileAssetIds))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: fileProcessing.fileAssetId })
        .from(fileProcessing)
        .where(inArray(fileProcessing.fileAssetId, smoke.fileAssetIds))
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: outbox.id })
        .from(outbox)
        .where(
          inArray(outbox.aggregateId, [
            smoke.competitionId,
            smoke.institutionId,
            ...smoke.entryIds,
          ])
        )
    ).toHaveLength(0);
    expect(
      await world.db
        .select({ id: signupAllowlistEntry.id })
        .from(signupAllowlistEntry)
        .where(inArray(signupAllowlistEntry.id, smoke.allowlistEntryIds))
    ).toHaveLength(0);

    // 5. Rubric immutability triggers MUST still be enabled after cleanup!
    await expect(
      world.db.delete(rubric).where(eq(rubric.id, prod.rubricId))
    ).rejects.toThrow();
    await expect(
      world.db
        .delete(rubricCriterion)
        .where(eq(rubricCriterion.rubricId, prod.rubricId))
    ).rejects.toThrow();

    // 6. Unrelated production rows, audit_log, and consent_document are 100% preserved!
    expect(
      await world.db
        .select({ id: competition.id })
        .from(competition)
        .where(eq(competition.id, prod.competitionId))
    ).toHaveLength(1);
    expect(
      await world.db
        .select({ id: institution.id })
        .from(institution)
        .where(eq(institution.id, prod.institutionId))
    ).toHaveLength(1);
    expect(
      await world.db
        .select({ id: entry.id })
        .from(entry)
        .where(inArray(entry.id, prod.entryIds))
    ).toHaveLength(2);
    expect(
      await world.db
        .select({ id: galleryItem.id })
        .from(galleryItem)
        .where(eq(galleryItem.id, prod.galleryItemId))
    ).toHaveLength(1);
    expect(
      await world.db
        .select({ id: signupAllowlistEntry.id })
        .from(signupAllowlistEntry)
        .where(inArray(signupAllowlistEntry.id, prod.allowlistEntryIds))
    ).toHaveLength(prod.allowlistEntryIds.length);
    expect(
      await world.db
        .select({ id: criterionScore.criterionId })
        .from(criterionScore)
        .where(
          sql`${criterionScore.scoreSheetId} IN (SELECT id FROM score_sheet WHERE round_id = ${prod.judgingRoundId})`
        )
    ).not.toHaveLength(0);

    const auditCountAfter = await world.db
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLog);
    const consentDocCountAfter = await world.db
      .select({ n: sql<number>`count(*)::int` })
      .from(consentDocument);
    expect(auditCountAfter[0]?.n).toBe(auditCountBefore[0]?.n);
    expect(consentDocCountAfter[0]?.n).toBe(consentDocCountBefore[0]?.n);
  }, 60_000);

  it("aborts cleanly when a live captured payment exists on the target competition", async () => {
    world.clock.set(new Date());
    const code = randomCompetitionCode("PAY");
    const comp = await openToIndividuals(world, {
      code,
      name: `Paid Contest ${code}`,
      fee: 25_000n,
      publicDisplay: true,
    });
    const instOwnerEmail = world.uniqueEmail();
    const instContactEmail = world.uniqueEmail();
    const principalEmail = world.uniqueEmail();
    const payerEmail = world.uniqueEmail();

    const instOwner = await world.seed.member({ email: instOwnerEmail });
    const inst = await world
      .as(await world.signedIn(instOwner))
      .registerInstitution({
        name: `Paid Guard School ${code}`,
        type: "school",
        address: "1 Guard Street",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        country: "India",
        contactEmail: instContactEmail,
        contactPhone: "9999911111",
        principalName: "Dr. Guard",
        principalEmail,
        principalPhone: "9999911112",
        authorisedPersonPhone: "9999911113",
        expectedParticipants: 10,
      });
    if (!inst.ok) throw new Error("registerInstitution failed");

    const payerUser = await world.seed.member({ email: payerEmail });
    const payer = await world.signedIn(payerUser);
    const reg = await world.as(payer).registerAsIndividual(adultForm(comp));
    if (!reg.ok) throw new Error("registerAsIndividual failed");

    // Seed a captured payment batch for this registration.
    const now = world.clock.now();
    const batchId = uuidv7(now);
    await world.db.insert(paymentBatch).values({
      id: batchId,
      purpose: "registration_fee",
      route: "individual",
      competitionId: comp.id,
      payerUserId: payerUser.id,
      status: "captured",
      amountMinor: 25_000n,
      currency: "INR",
      gateway: "razorpay",
      gatewayOrderId: `order_${batchId}`,
      gatewayPaymentId: `pay_${batchId}`,
      captureMethod: "gateway",
      createdAt: now,
      updatedAt: now,
      capturedAt: now,
    });
    await world.db.insert(paymentBatchItem).values({
      batchId,
      registrationId: reg.registrationId,
      amountMinor: 25_000n,
    });

    const refusal = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: comp.slug,
        institutionSlug: inst.institutionId,
        allowlistEmails: [
          instOwnerEmail,
          instContactEmail,
          principalEmail,
          payerEmail,
        ],
        apply: true,
        confirmDelete: comp.slug,
      }
    );
    expect(refusal).toMatchObject({
      ok: false,
      code: "live_payments_present",
    });

    // Competition, institution and payment remain completely intact.
    expect(
      await world.db
        .select({ id: competition.id })
        .from(competition)
        .where(eq(competition.id, comp.id))
    ).toHaveLength(1);
    expect(
      await world.db
        .select({ id: institution.id })
        .from(institution)
        .where(eq(institution.id, inst.institutionId))
    ).toHaveLength(1);
  });

  it("aborts cleanly when an unlisted individual participant registers for the target competition", async () => {
    world.clock.set(new Date());
    const code = randomCompetitionCode("IND");
    const comp = await openToIndividuals(world, {
      code,
      name: `Unlisted Contest ${code}`,
      fee: 0n,
      publicDisplay: true,
    });
    const instOwnerEmail = world.uniqueEmail();
    const instContactEmail = world.uniqueEmail();
    const principalEmail = world.uniqueEmail();
    const realUserEmail = world.uniqueEmail();

    const instOwner = await world.seed.member({ email: instOwnerEmail });
    const inst = await world
      .as(await world.signedIn(instOwner))
      .registerInstitution({
        name: `Unlisted Guard School ${code}`,
        type: "school",
        address: "2 Guard Street",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        country: "India",
        contactEmail: instContactEmail,
        contactPhone: "9999922221",
        principalName: "Dr. Guard Two",
        principalEmail,
        principalPhone: "9999922222",
        authorisedPersonPhone: "9999922223",
        expectedParticipants: 10,
      });
    if (!inst.ok) throw new Error("registerInstitution failed");

    const realUser = await world.seed.member({ email: realUserEmail });
    const realActor = await world.signedIn(realUser);
    const reg = await world.as(realActor).registerAsIndividual(adultForm(comp));
    if (!reg.ok) throw new Error("registerAsIndividual failed");

    const refusal = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: comp.slug,
        institutionSlug: slugifyInstitutionName(
          `Unlisted Guard School ${code}`
        ),
        allowlistEmails: [instOwnerEmail, instContactEmail, principalEmail],
        apply: true,
        confirmDelete: comp.slug,
      }
    );
    expect(refusal).toMatchObject({
      ok: false,
      code: "unlisted_emails",
    });
    if (!refusal.ok) {
      expect(refusal.message).not.toContain(realUserEmail);
    }

    // Nothing was deleted.
    expect(
      await world.db
        .select({ id: registration.id })
        .from(registration)
        .where(eq(registration.id, reg.registrationId))
    ).toHaveLength(1);
  });

  it("refuses ambiguous institution name slugs while resolving unambiguously by UUID", async () => {
    world.clock.set(new Date());
    const code = randomCompetitionCode("AMB");
    const comp = await openToIndividuals(world, {
      code,
      name: `Ambiguous Contest ${code}`,
      fee: 0n,
      publicDisplay: true,
    });
    const sharedName = `Twin Academy ${code}`;
    const owner1Email = world.uniqueEmail();
    const owner2Email = world.uniqueEmail();
    const contactEmail = world.uniqueEmail();
    const principalEmail = world.uniqueEmail();

    const owner1 = await world.seed.member({ email: owner1Email });
    const owner2 = await world.seed.member({ email: owner2Email });
    const inst1 = await world
      .as(await world.signedIn(owner1))
      .registerInstitution({
        name: sharedName,
        type: "school",
        address: "10 Twin Lane",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        country: "India",
        contactEmail,
        contactPhone: "9999933331",
        principalName: "Dr. Twin One",
        principalEmail,
        principalPhone: "9999933332",
        authorisedPersonPhone: "9999933333",
        expectedParticipants: 10,
      });
    const inst2 = await world
      .as(await world.signedIn(owner2))
      .registerInstitution({
        name: `${sharedName}!`,
        type: "school",
        address: "11 Twin Lane",
        pinCode: "411001",
        city: "Pune",
        state: "Maharashtra",
        country: "India",
        contactEmail,
        contactPhone: "9999933334",
        principalName: "Dr. Twin Two",
        principalEmail,
        principalPhone: "9999933335",
        authorisedPersonPhone: "9999933336",
        expectedParticipants: 10,
      });
    if (!inst1.ok || !inst2.ok) throw new Error("registerInstitution failed");

    const ambiguous = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: comp.slug,
        institutionSlug: slugifyInstitutionName(sharedName),
        allowlistEmails: [owner1Email, contactEmail, principalEmail],
        apply: false,
      }
    );
    expect(ambiguous).toMatchObject({
      ok: false,
      code: "ambiguous_institution",
    });

    const resolvedById = await cleanupSmokeTest(
      {
        db: world.db,
        cipher: world.deps.cipher,
        blindIndex: world.deps.blindIndex,
      },
      {
        competitionSlug: comp.slug,
        institutionSlug: inst1.institutionId,
        allowlistEmails: [owner1Email, contactEmail, principalEmail],
        apply: false,
      }
    );
    expect(resolvedById).toMatchObject({
      ok: true,
      mode: "dry_run",
      institution: { id: inst1.institutionId },
    });
  });
});
