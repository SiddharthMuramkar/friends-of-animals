// Guarded, transactional smoke-test cleanup engine.
//
// Plain-Node compatible (no "server-only", relative imports only) so it can be
// invoked directly by `scripts/cleanup-smoke-test.ts` via `tsx` and tested
// against real PostgreSQL by `pnpm test:pg`.

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import type { BlindIndex } from "../crypto/blind-index";
import type { FieldCipher } from "../crypto/field-cipher";
import type { AppDb } from "../db/app-db";
import {
  adoptionApplication,
  adoptionListingPhoto,
  adoptionStory,
  announcement,
  artworkCustodyEvent,
  artworkDiscrepancy,
  artworkPhoto,
  artworkResultsWindow,
  artworkReturnRequest,
  artworkVerification,
  auctionBid,
  auctionLot,
  auctionOffer,
  certificate,
  certificateArchive,
  certificateReadyFamilyNotice,
  certificateReadyNotice,
  certificateReadySchoolNotice,
  club,
  cmsPostImage,
  communityMember,
  competition,
  competitionAgeGroup,
  competitionAwardScheme,
  competitionCancellationEmail,
  competitionCategory,
  competitionConsentDocument,
  competitionFee,
  competitionInvitation,
  competitionKeyDate,
  competitionTransitionBlock,
  conductCertification,
  consentEvent,
  consentForm,
  consentFormUpload,
  consentLink,
  criterionScore,
  directoryListingDocument,
  donation,
  engagementMilestone,
  entry,
  entryFile,
  entryTransition,
  entryUploadGrant,
  entryVerification,
  eventRegistration,
  fileAsset,
  fileDerivative,
  fileProcessing,
  galleryItem,
  galleryPurge,
  galleryReport,
  guardian,
  guardianInvitation,
  guardianLink,
  guardianWithdrawalCode,
  inboxItem,
  institution,
  institutionInvitation,
  institutionRegistration,
  judgeConflict,
  judgeInvitation,
  judgeOnboarding,
  judgingRound,
  judgingRoundRubric,
  legalHold,
  messageDelivery,
  offlinePayment,
  outbox,
  participantProfile,
  paymentBatch,
  paymentBatchItem,
  physicalArtwork,
  refundItem,
  registration,
  reminderJob,
  resultAward,
  resultRelease,
  roundAssignment,
  roundEntry,
  roundResult,
  rubric,
  rubricCriterion,
  schoolRound,
  schoolRoundDeclaration,
  schoolRoundFamilyNotice,
  schoolRoundPanelMember,
  schoolRoundPick,
  schoolRoundTransition,
  scoreSheet,
  signupAllowlistEntry,
  socialExport,
  survey,
  surveyInvitation,
  timelineEntry,
  user,
  userRole,
  volunteerApplication,
} from "../db/schema";
import { SIGNUP_ALLOWLIST_EMAIL } from "../identity/signup-eligibility";
import { normaliseEmailAddress } from "../ports/email";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRINCIPAL_EMAIL_PURPOSE = "institution.principal_email";
const INSTITUTION_INVITATION_PURPOSE = "institution_invitation.identifier";
const PARTICIPANT_EMAIL_PURPOSE = "participant_profile.email";
const PARTICIPANT_GUARDIAN_EMAIL_PURPOSE = "participant_profile.guardian_email";
const GUARDIAN_INVITATION_PURPOSE = "guardian_invitation.contact";
const CONSENT_LINK_CONTACT_PURPOSE = "consent_link.contact";

export type CleanupSmokeTestDeps = {
  db: AppDb;
  cipher: FieldCipher;
  blindIndex: BlindIndex;
};

export type CleanupSmokeTestInput = {
  competitionSlug: string;
  institutionSlug: string;
  allowlistEmails: readonly string[];
  apply: boolean;
  confirmDelete?: string;
};

export type CleanupGuardErrorCode =
  | "confirm_delete_mismatch"
  | "competition_not_found"
  | "institution_not_found"
  | "ambiguous_institution"
  | "live_payments_present"
  | "financial_records_present"
  | "unlisted_emails"
  | "crypto_key_mismatch"
  | "institution_has_other_competitions"
  | "competition_has_other_institutions"
  | "institution_has_clubs"
  | "institution_referenced_outside_competition"
  | "profile_referenced_outside_competition"
  | "active_legal_hold";

export type CleanupSmokeTestRefusal = {
  ok: false;
  code: CleanupGuardErrorCode;
  message: string;
  details?: Record<string, number | string | readonly string[]>;
};

export type CleanupSmokeTestSuccess = {
  ok: true;
  mode: "dry_run" | "applied";
  competition: {
    id: string;
    slug: string;
    code: string;
  };
  institution: {
    id: string;
    slug: string;
    institutionCode: string | null;
  };
  allowlistEmailCount: number;
  counts: Record<string, number>;
  totalRows: number;
};

export type CleanupSmokeTestResult =
  | CleanupSmokeTestSuccess
  | CleanupSmokeTestRefusal;

/**
 * Normalises an institution name into a URL-safe slug using the same rules
 * as competition slugs (`competitionSlugCandidates`).
 */
export function slugifyInstitutionName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function uniqueStrings(
  values: readonly (string | null | undefined)[]
): string[] {
  const out = new Set<string>();
  for (const value of values) {
    if (value) out.add(value);
  }
  return [...out];
}

function refuse(
  code: CleanupGuardErrorCode,
  message: string,
  details?: Record<string, number | string | readonly string[]>
): CleanupSmokeTestRefusal {
  return details
    ? { ok: false, code, message, details }
    : { ok: false, code, message };
}

type Tx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

type InstitutionTarget = {
  id: string;
  name: string;
  institutionCode: string | null;
  contactEmail: string;
  createdBy: string;
  principalEmailCiphertext: string;
};

async function resolveInstitution(
  tx: Tx,
  institutionSlug: string,
  lockForUpdate: boolean
): Promise<
  | { ok: true; institution: InstitutionTarget }
  | { ok: false; refusal: CleanupSmokeTestRefusal }
> {
  const trimmed = institutionSlug.trim();
  const lower = trimmed.toLowerCase();

  const selectColumns = {
    id: institution.id,
    name: institution.name,
    institutionCode: institution.institutionCode,
    contactEmail: institution.contactEmail,
    createdBy: institution.createdBy,
    principalEmailCiphertext: institution.principalEmailCiphertext,
  };

  let matchedId: string | null = null;

  if (UUID_PATTERN.test(trimmed)) {
    const [byId] = await tx
      .select({ id: institution.id })
      .from(institution)
      .where(eq(institution.id, lower));
    if (byId) matchedId = byId.id;
  }

  if (!matchedId) {
    const [byCode] = await tx
      .select({ id: institution.id })
      .from(institution)
      .where(sql`lower(${institution.institutionCode}) = ${lower}`);
    if (byCode) matchedId = byCode.id;
  }

  if (!matchedId) {
    const allInstitutions = await tx
      .select({ id: institution.id, name: institution.name })
      .from(institution);
    const matches = allInstitutions.filter(
      (row) => slugifyInstitutionName(row.name) === lower
    );
    if (matches.length > 1) {
      return {
        ok: false,
        refusal: refuse(
          "ambiguous_institution",
          `Refused: --institution-slug (${trimmed}) matches ${matches.length} institutions by name. Pass the unique Institution ID (FOA-I-XXXXX) or UUID instead.`,
          { matchCount: matches.length }
        ),
      };
    }
    if (matches.length === 1) {
      matchedId = matches[0]!.id;
    }
  }

  if (!matchedId) {
    return {
      ok: false,
      refusal: refuse(
        "institution_not_found",
        `Refused: no institution matched --institution-slug (${trimmed}) by UUID, Institution ID, or slugified name.`
      ),
    };
  }

  const query = tx
    .select(selectColumns)
    .from(institution)
    .where(eq(institution.id, matchedId));
  const [found] = await (lockForUpdate ? query.for("update") : query);
  if (!found) {
    return {
      ok: false,
      refusal: refuse(
        "institution_not_found",
        `Refused: institution disappeared before cleanup lock could be acquired.`
      ),
    };
  }

  return { ok: true, institution: found };
}

async function countQuery(promise: Promise<{ n: number }[]>): Promise<number> {
  const [row] = await promise;
  return row?.n ?? 0;
}

export async function cleanupSmokeTest(
  deps: CleanupSmokeTestDeps,
  input: CleanupSmokeTestInput
): Promise<CleanupSmokeTestResult> {
  if (input.apply && input.confirmDelete !== input.competitionSlug) {
    return refuse(
      "confirm_delete_mismatch",
      `Refused: --apply requires --confirm-delete to match --competition-slug (${input.competitionSlug}) exactly.`
    );
  }

  const allowlistEmails = [
    ...new Set(
      input.allowlistEmails.map((email) => normaliseEmailAddress(email))
    ),
  ].sort();
  const allowlistSet = new Set(allowlistEmails);

  const allowlistSignupHashes = allowlistEmails.map((email) =>
    deps.blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, email)
  );
  const allowlistGuardianHashes = allowlistEmails.map((email) =>
    deps.blindIndex.of(PARTICIPANT_GUARDIAN_EMAIL_PURPOSE, email)
  );
  const allowlistGuardianHashSet = new Set(allowlistGuardianHashes);
  const allowlistConsentLinkHashSet = new Set(
    allowlistEmails.map((email) =>
      deps.blindIndex.of(CONSENT_LINK_CONTACT_PURPOSE, email)
    )
  );

  return deps.db.transaction(async (tx) => {
    if (!input.apply) {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
    }

    // 1. Resolve and lock target competition & institution.
    const compQuery = tx
      .select({
        id: competition.id,
        slug: competition.slug,
        code: competition.code,
      })
      .from(competition)
      .where(eq(competition.slug, input.competitionSlug));
    const [comp] = await (input.apply ? compQuery.for("update") : compQuery);
    if (!comp) {
      return refuse(
        "competition_not_found",
        `Refused: no competition found with slug "${input.competitionSlug}".`
      );
    }

    const instResolved = await resolveInstitution(
      tx,
      input.institutionSlug,
      input.apply
    );
    if (!instResolved.ok) {
      return instResolved.refusal;
    }
    const inst = instResolved.institution;

    // 2. Isolation guards: ensure target institution and competition do not
    //    entangle unrelated competitions, schools, clubs, or legal holds.
    const otherCompRegs = await countQuery(
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(institutionRegistration)
        .where(
          and(
            eq(institutionRegistration.institutionId, inst.id),
            sql`${institutionRegistration.competitionId} <> ${comp.id}`
          )
        )
    );
    if (otherCompRegs > 0) {
      return refuse(
        "institution_has_other_competitions",
        `Refused: target institution has ${otherCompRegs} registration(s) in other competition(s).`,
        { otherCompetitionRegistrations: otherCompRegs }
      );
    }

    const otherInstRegs = await countQuery(
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(institutionRegistration)
        .where(
          and(
            eq(institutionRegistration.competitionId, comp.id),
            sql`${institutionRegistration.institutionId} <> ${inst.id}`
          )
        )
    );
    if (otherInstRegs > 0) {
      return refuse(
        "competition_has_other_institutions",
        `Refused: target competition has ${otherInstRegs} registration(s) from other institution(s).`,
        { otherInstitutionRegistrations: otherInstRegs }
      );
    }

    const instClubCount = await countQuery(
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(club)
        .where(eq(club.institutionId, inst.id))
    );
    if (instClubCount > 0) {
      return refuse(
        "institution_has_clubs",
        `Refused: target institution owns ${instClubCount} club(s).`,
        { clubs: instClubCount }
      );
    }

    // Core target IDs.
    const instRegRows = await tx
      .select({
        id: institutionRegistration.id,
        registeredBy: institutionRegistration.registeredBy,
        participationDeclaredByUserId:
          institutionRegistration.participationDeclaredByUserId,
      })
      .from(institutionRegistration)
      .where(eq(institutionRegistration.competitionId, comp.id));
    const instRegIds = instRegRows.map((r) => r.id);

    const regRows = await tx
      .select({
        id: registration.id,
        participantProfileId: registration.participantProfileId,
      })
      .from(registration)
      .where(eq(registration.competitionId, comp.id));
    const regIds = regRows.map((r) => r.id);
    const regProfileIds = uniqueStrings(
      regRows.map((r) => r.participantProfileId)
    );

    const entryRows = await tx
      .select({
        id: entry.id,
        createdByUserId: entry.createdByUserId,
        participantProfileId: entry.participantProfileId,
      })
      .from(entry)
      .where(eq(entry.competitionId, comp.id));
    const entryIds = entryRows.map((r) => r.id);

    const instProfileRows = await tx
      .select({ id: participantProfile.id })
      .from(participantProfile)
      .where(eq(participantProfile.managingInstitutionId, inst.id));
    const instProfileIds = instProfileRows.map((r) => r.id);

    const allTargetProfileIds = uniqueStrings([
      ...instProfileIds,
      ...regProfileIds,
      ...entryRows.map((r) => r.participantProfileId),
    ]);

    const judgingRoundRows = await tx
      .select({ id: judgingRound.id })
      .from(judgingRound)
      .where(eq(judgingRound.competitionId, comp.id));
    const judgingRoundIds = judgingRoundRows.map((r) => r.id);

    // Check external judge conflicts referencing target institution.
    const externalInstConflicts = await countQuery(
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(judgeConflict)
        .where(
          judgingRoundIds.length > 0
            ? and(
                eq(judgeConflict.institutionId, inst.id),
                notInArray(judgeConflict.roundId, judgingRoundIds)
              )
            : eq(judgeConflict.institutionId, inst.id)
        )
    );
    if (externalInstConflicts > 0) {
      return refuse(
        "institution_referenced_outside_competition",
        `Refused: target institution is referenced by ${externalInstConflicts} judge conflict(s) in other competition(s).`,
        { externalJudgeConflicts: externalInstConflicts }
      );
    }

    // Check institution-managed profiles are not referenced by any other competition.
    if (instProfileIds.length > 0) {
      const [extRegs, extEntries, extCerts, extForms, extLinks] =
        await Promise.all([
          countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(registration)
              .where(
                and(
                  inArray(registration.participantProfileId, instProfileIds),
                  sql`${registration.competitionId} <> ${comp.id}`
                )
              )
          ),
          countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(entry)
              .where(
                and(
                  inArray(entry.participantProfileId, instProfileIds),
                  sql`${entry.competitionId} <> ${comp.id}`
                )
              )
          ),
          countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(certificate)
              .where(
                and(
                  inArray(certificate.participantProfileId, instProfileIds),
                  or(
                    isNull(certificate.competitionId),
                    sql`${certificate.competitionId} <> ${comp.id}`
                  )
                )
              )
          ),
          countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(consentForm)
              .where(
                and(
                  inArray(consentForm.participantProfileId, instProfileIds),
                  sql`${consentForm.competitionId} <> ${comp.id}`
                )
              )
          ),
          countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(consentLink)
              .where(
                and(
                  inArray(consentLink.participantProfileId, instProfileIds),
                  sql`${consentLink.competitionId} <> ${comp.id}`
                )
              )
          ),
        ]);
      const extTotal = extRegs + extEntries + extCerts + extForms + extLinks;
      if (extTotal > 0) {
        return refuse(
          "profile_referenced_outside_competition",
          `Refused: institution-managed participant profile(s) have ${extTotal} reference(s) outside the target competition.`,
          { externalReferences: extTotal }
        );
      }
    }

    // Active legal hold check.
    const legalHoldConds = [
      and(
        eq(legalHold.subjectType, "institution"),
        eq(legalHold.subjectId, inst.id)
      ),
    ];
    if (allTargetProfileIds.length > 0) {
      legalHoldConds.push(
        and(
          eq(legalHold.subjectType, "participant_profile"),
          inArray(legalHold.subjectId, allTargetProfileIds)
        )
      );
    }
    const activeHolds = await countQuery(
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(legalHold)
        .where(and(isNull(legalHold.releasedAt), or(...legalHoldConds)))
    );
    if (activeHolds > 0) {
      return refuse(
        "active_legal_hold",
        `Refused: ${activeHolds} active legal hold(s) protect the target institution or participant profiles.`,
        { activeLegalHolds: activeHolds }
      );
    }

    // 3. Live payment & financial records guard.
    const paymentConds = [
      eq(paymentBatch.competitionId, comp.id),
      eq(paymentBatch.institutionId, inst.id),
    ];
    if (instRegIds.length > 0) {
      paymentConds.push(
        inArray(paymentBatch.institutionRegistrationId, instRegIds)
      );
    }
    const batchItemBatchRows =
      regIds.length > 0
        ? await tx
            .select({ batchId: paymentBatchItem.batchId })
            .from(paymentBatchItem)
            .where(inArray(paymentBatchItem.registrationId, regIds))
        : [];
    const batchItemBatchIds = uniqueStrings(
      batchItemBatchRows.map((r) => r.batchId)
    );
    if (batchItemBatchIds.length > 0) {
      paymentConds.push(inArray(paymentBatch.id, batchItemBatchIds));
    }

    const batches = await tx
      .select({
        id: paymentBatch.id,
        status: paymentBatch.status,
        capturedAt: paymentBatch.capturedAt,
      })
      .from(paymentBatch)
      .where(or(...paymentConds));

    const capturedBatches = batches.filter(
      (b) =>
        b.status === "captured" ||
        b.status === "needs_review" ||
        b.capturedAt !== null
    );
    if (capturedBatches.length > 0) {
      return refuse(
        "live_payments_present",
        `Refused: target competition or institution has ${capturedBatches.length} captured or under-review payment batch(es).`,
        { capturedPaymentBatches: capturedBatches.length }
      );
    }

    const auctionOfferCount = await countQuery(
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(auctionOffer)
        .where(eq(auctionOffer.competitionId, comp.id))
    );
    const refundItemCount =
      regIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(refundItem)
              .where(inArray(refundItem.registrationId, regIds))
          )
        : 0;

    if (batches.length > 0 || auctionOfferCount > 0 || refundItemCount > 0) {
      return refuse(
        "financial_records_present",
        `Refused: target competition or institution has financial record(s) (${batches.length} payment batch(es), ${auctionOfferCount} auction offer(s), ${refundItemCount} refund item(s)).`,
        {
          paymentBatches: batches.length,
          auctionOffers: auctionOfferCount,
          refundItems: refundItemCount,
        }
      );
    }

    // 4. Unlisted-email guard (never silently delete unknown user data).
    const unlistedIdentities = new Set<string>();
    const unlistedSources = new Set<string>();

    const checkPlainEmail = (
      raw: string | null | undefined,
      source: string
    ) => {
      if (!raw) return;
      const normalised = normaliseEmailAddress(raw);
      if (!allowlistSet.has(normalised)) {
        unlistedIdentities.add(`email:${normalised}`);
        unlistedSources.add(source);
      }
    };

    const decryptOrFail = (
      purpose: string,
      ciphertext: string
    ): string | null => {
      try {
        return deps.cipher.decrypt(purpose, ciphertext);
      } catch {
        return null;
      }
    };

    // Collect user IDs whose email must be in allowlistSet.
    const userIdSources = new Map<string, Set<string>>();
    const addUserCheck = (
      userId: string | null | undefined,
      source: string
    ) => {
      if (!userId) return;
      let sources = userIdSources.get(userId);
      if (!sources) {
        sources = new Set();
        userIdSources.set(userId, sources);
      }
      sources.add(source);
    };

    // Institution emails.
    checkPlainEmail(inst.contactEmail, "institution.contact_email");
    addUserCheck(inst.createdBy, "institution.created_by");
    const decryptedPrincipalEmail = decryptOrFail(
      PRINCIPAL_EMAIL_PURPOSE,
      inst.principalEmailCiphertext
    );
    if (decryptedPrincipalEmail === null) {
      return refuse(
        "crypto_key_mismatch",
        "Refused: unable to decrypt institution.principal_email_ciphertext with the configured FIELD_ENCRYPTION_KEYS."
      );
    }
    checkPlainEmail(decryptedPrincipalEmail, "institution.principal_email");

    for (const row of instRegRows) {
      addUserCheck(row.registeredBy, "institution_registration.registered_by");
      addUserCheck(
        row.participationDeclaredByUserId,
        "institution_registration.participation_declared_by"
      );
    }

    const instInviteRows = await tx
      .select({
        id: institutionInvitation.id,
        channel: institutionInvitation.channel,
        identifierCiphertext: institutionInvitation.identifierCiphertext,
        acceptedByUserId: institutionInvitation.acceptedByUserId,
      })
      .from(institutionInvitation)
      .where(eq(institutionInvitation.institutionId, inst.id));
    const institutionInvitationIds = instInviteRows.map((r) => r.id);

    for (const inv of instInviteRows) {
      addUserCheck(inv.acceptedByUserId, "institution_invitation.accepted_by");
      if (inv.channel === "email") {
        const plain = decryptOrFail(
          INSTITUTION_INVITATION_PURPOSE,
          inv.identifierCiphertext
        );
        if (plain === null) {
          return refuse(
            "crypto_key_mismatch",
            "Refused: unable to decrypt institution_invitation.identifier_ciphertext with the configured FIELD_ENCRYPTION_KEYS."
          );
        }
        checkPlainEmail(plain, "institution_invitation.identifier");
      }
    }

    // Participant profiles & guardians.
    if (allTargetProfileIds.length > 0) {
      const profiles = await tx
        .select({
          id: participantProfile.id,
          ownerUserId: participantProfile.ownerUserId,
          loginUserId: participantProfile.loginUserId,
          createdBy: participantProfile.createdBy,
          emailCiphertext: participantProfile.emailCiphertext,
          guardianEmailCiphertext: participantProfile.guardianEmailCiphertext,
          guardianEmailHash: participantProfile.guardianEmailHash,
        })
        .from(participantProfile)
        .where(inArray(participantProfile.id, allTargetProfileIds));

      for (const p of profiles) {
        addUserCheck(p.ownerUserId, "participant_profile.owner_user");
        addUserCheck(p.loginUserId, "participant_profile.login_user");
        addUserCheck(p.createdBy, "participant_profile.created_by");
        if (p.emailCiphertext) {
          const plain = decryptOrFail(
            PARTICIPANT_EMAIL_PURPOSE,
            p.emailCiphertext
          );
          if (plain === null) {
            return refuse(
              "crypto_key_mismatch",
              "Refused: unable to decrypt participant_profile.email_ciphertext with the configured FIELD_ENCRYPTION_KEYS."
            );
          }
          checkPlainEmail(plain, "participant_profile.email");
        }
        if (p.guardianEmailCiphertext) {
          const plain = decryptOrFail(
            PARTICIPANT_GUARDIAN_EMAIL_PURPOSE,
            p.guardianEmailCiphertext
          );
          if (plain === null) {
            return refuse(
              "crypto_key_mismatch",
              "Refused: unable to decrypt participant_profile.guardian_email_ciphertext with the configured FIELD_ENCRYPTION_KEYS."
            );
          }
          checkPlainEmail(plain, "participant_profile.guardian_email");
        } else if (
          p.guardianEmailHash &&
          !allowlistGuardianHashSet.has(p.guardianEmailHash)
        ) {
          unlistedIdentities.add(`hash:${p.guardianEmailHash}`);
          unlistedSources.add("participant_profile.guardian_email_hash");
        }
      }

      const linkedGuardians = await tx
        .select({ userId: guardian.userId })
        .from(guardianLink)
        .innerJoin(guardian, eq(guardian.id, guardianLink.guardianId))
        .where(inArray(guardianLink.participantProfileId, allTargetProfileIds));
      for (const g of linkedGuardians) {
        addUserCheck(g.userId, "guardian_link.guardian_user");
      }

      const guardianInvites = await tx
        .select({
          channel: guardianInvitation.channel,
          contactCiphertext: guardianInvitation.contactCiphertext,
          requestedByUserId: guardianInvitation.requestedByUserId,
          acceptedByUserId: guardianInvitation.acceptedByUserId,
        })
        .from(guardianInvitation)
        .where(
          inArray(guardianInvitation.participantProfileId, allTargetProfileIds)
        );
      for (const gi of guardianInvites) {
        addUserCheck(gi.requestedByUserId, "guardian_invitation.requested_by");
        addUserCheck(gi.acceptedByUserId, "guardian_invitation.accepted_by");
        if (gi.channel === "email") {
          const plain = decryptOrFail(
            GUARDIAN_INVITATION_PURPOSE,
            gi.contactCiphertext
          );
          if (plain === null) {
            return refuse(
              "crypto_key_mismatch",
              "Refused: unable to decrypt guardian_invitation.contact_ciphertext with the configured FIELD_ENCRYPTION_KEYS."
            );
          }
          checkPlainEmail(plain, "guardian_invitation.contact");
        }
      }
    }

    // Entries & entry files.
    for (const e of entryRows) {
      addUserCheck(e.createdByUserId, "entry.created_by");
    }
    const entryFileRows =
      entryIds.length > 0
        ? await tx
            .select({
              id: entryFile.id,
              fileAssetId: entryFile.fileAssetId,
              uploadedByUserId: entryFile.uploadedByUserId,
            })
            .from(entryFile)
            .where(inArray(entryFile.entryId, entryIds))
        : [];
    for (const ef of entryFileRows) {
      addUserCheck(ef.uploadedByUserId, "entry_file.uploaded_by");
    }

    // Consent links & consent forms.
    const consentLinkConds = [eq(consentLink.competitionId, comp.id)];
    if (instRegIds.length > 0) {
      consentLinkConds.push(
        inArray(consentLink.institutionRegistrationId, instRegIds)
      );
    }
    if (regIds.length > 0) {
      consentLinkConds.push(inArray(consentLink.studentRegistrationId, regIds));
    }
    const consentLinkRows = await tx
      .select({
        id: consentLink.id,
        channel: consentLink.channel,
        contactCiphertext: consentLink.contactCiphertext,
        contactHash: consentLink.contactHash,
      })
      .from(consentLink)
      .where(or(...consentLinkConds));
    const consentLinkIds = consentLinkRows.map((r) => r.id);

    for (const cl of consentLinkRows) {
      if (cl.channel === "email") {
        const plain = decryptOrFail(
          CONSENT_LINK_CONTACT_PURPOSE,
          cl.contactCiphertext
        );
        if (plain === null) {
          return refuse(
            "crypto_key_mismatch",
            "Refused: unable to decrypt consent_link.contact_ciphertext with the configured FIELD_ENCRYPTION_KEYS."
          );
        }
        checkPlainEmail(plain, "consent_link.contact");
        if (!allowlistConsentLinkHashSet.has(cl.contactHash)) {
          unlistedIdentities.add(`email:${normaliseEmailAddress(plain)}`);
          unlistedSources.add("consent_link.contact");
        }
      }
    }

    const consentFormConds = [eq(consentForm.competitionId, comp.id)];
    if (instRegIds.length > 0) {
      consentFormConds.push(
        inArray(consentForm.institutionRegistrationId, instRegIds)
      );
    }
    const consentFormRows = await tx
      .select({
        id: consentForm.id,
        fileAssetId: consentForm.fileAssetId,
        uploadedByUserId: consentForm.uploadedByUserId,
      })
      .from(consentForm)
      .where(or(...consentFormConds));
    const consentFormIds = consentFormRows.map((r) => r.id);
    for (const cf of consentFormRows) {
      addUserCheck(cf.uploadedByUserId, "consent_form.uploaded_by");
    }

    // Resolve all collected user IDs to emails in one batch query.
    const checkedUserIds = [...userIdSources.keys()];
    if (checkedUserIds.length > 0) {
      const userRows = await tx
        .select({ id: user.id, email: user.email })
        .from(user)
        .where(inArray(user.id, checkedUserIds));
      for (const u of userRows) {
        const sources = userIdSources.get(u.id);
        if (!sources) continue;
        for (const source of sources) {
          checkPlainEmail(u.email, source);
        }
      }
    }

    if (unlistedIdentities.size > 0) {
      const sortedSources = [...unlistedSources].sort();
      return refuse(
        "unlisted_emails",
        `Refused: found ${unlistedIdentities.size} email address(es) tied to the target competition or institution not passed via --allowlist-email (sources: ${sortedSources.join(", ")}).`,
        {
          unlistedEmailCount: unlistedIdentities.size,
          sources: sortedSources,
        }
      );
    }

    // 5. Snapshot all dependent IDs for exact counting and clean deletion.
    const schoolRoundConds = [eq(schoolRound.competitionId, comp.id)];
    if (instRegIds.length > 0) {
      schoolRoundConds.push(
        inArray(schoolRound.institutionRegistrationId, instRegIds)
      );
    }
    const schoolRoundIds = (
      await tx
        .select({ id: schoolRound.id })
        .from(schoolRound)
        .where(or(...schoolRoundConds))
    ).map((r) => r.id);

    const rubricIds = (
      await tx
        .select({ id: rubric.id })
        .from(rubric)
        .where(eq(rubric.competitionId, comp.id))
    ).map((r) => r.id);

    const releaseIds = (
      await tx
        .select({ id: resultRelease.id })
        .from(resultRelease)
        .where(eq(resultRelease.competitionId, comp.id))
    ).map((r) => r.id);

    const surveyIds = (
      await tx
        .select({ id: survey.id })
        .from(survey)
        .where(eq(survey.competitionId, comp.id))
    ).map((r) => r.id);

    const announcementIds = (
      await tx
        .select({ id: announcement.id })
        .from(announcement)
        .where(eq(announcement.competitionId, comp.id))
    ).map((r) => r.id);

    const reminderJobIds = (
      await tx
        .select({ id: reminderJob.id })
        .from(reminderJob)
        .where(eq(reminderJob.subjectId, comp.id))
    ).map((r) => r.id);

    const judgeInvitationIds =
      judgingRoundIds.length > 0
        ? (
            await tx
              .select({ id: judgeInvitation.id })
              .from(judgeInvitation)
              .where(inArray(judgeInvitation.roundId, judgingRoundIds))
          ).map((r) => r.id)
        : [];

    const judgeOnboardingRows =
      judgingRoundIds.length > 0
        ? await tx
            .select({
              conductConsentEventId: judgeOnboarding.conductConsentEventId,
              confidentialityConsentEventId:
                judgeOnboarding.confidentialityConsentEventId,
            })
            .from(judgeOnboarding)
            .where(inArray(judgeOnboarding.roundId, judgingRoundIds))
        : [];

    const physicalArtworkConds = [eq(physicalArtwork.competitionId, comp.id)];
    if (entryIds.length > 0) {
      physicalArtworkConds.push(inArray(physicalArtwork.entryId, entryIds));
    }
    if (instRegIds.length > 0) {
      physicalArtworkConds.push(
        inArray(physicalArtwork.institutionRegistrationId, instRegIds)
      );
    }
    if (regIds.length > 0) {
      physicalArtworkConds.push(
        inArray(physicalArtwork.registrationId, regIds)
      );
    }
    const physicalArtworkIds = (
      await tx
        .select({ id: physicalArtwork.id })
        .from(physicalArtwork)
        .where(or(...physicalArtworkConds))
    ).map((r) => r.id);

    const galleryItemRows =
      entryIds.length > 0
        ? await tx
            .select({
              id: galleryItem.id,
              fileId: galleryItem.fileId,
              consentEventId: galleryItem.consentEventId,
            })
            .from(galleryItem)
            .where(inArray(galleryItem.entryId, entryIds))
        : [];
    const galleryItemIds = galleryItemRows.map((r) => r.id);

    const socialExportRows =
      galleryItemIds.length > 0
        ? await tx
            .select({
              id: socialExport.id,
              fileId: socialExport.fileId,
              galleryConsentEventId: socialExport.galleryConsentEventId,
              socialConsentEventId: socialExport.socialConsentEventId,
            })
            .from(socialExport)
            .where(inArray(socialExport.galleryItemId, galleryItemIds))
        : [];
    const socialExportIds = socialExportRows.map((r) => r.id);

    const certConds = [eq(certificate.competitionId, comp.id)];
    if (regIds.length > 0) {
      certConds.push(inArray(certificate.registrationId, regIds));
    }
    if (schoolRoundIds.length > 0) {
      certConds.push(inArray(certificate.schoolRoundId, schoolRoundIds));
    }
    if (judgingRoundIds.length > 0) {
      certConds.push(inArray(certificate.roundId, judgingRoundIds));
    }
    if (releaseIds.length > 0) {
      certConds.push(inArray(certificate.sourceReleaseId, releaseIds));
    }
    const certRows = await tx
      .select({ id: certificate.id, pdfFileId: certificate.pdfFileId })
      .from(certificate)
      .where(or(...certConds));
    const certificateIds = certRows.map((r) => r.id);

    const certificateArchiveIds =
      instRegIds.length > 0
        ? (
            await tx
              .select({ id: certificateArchive.id })
              .from(certificateArchive)
              .where(
                inArray(
                  certificateArchive.institutionRegistrationId,
                  instRegIds
                )
              )
          ).map((r) => r.id)
        : [];

    const entryUploadGrantRows =
      regIds.length > 0
        ? await tx
            .select({ fileAssetId: entryUploadGrant.fileAssetId })
            .from(entryUploadGrant)
            .where(inArray(entryUploadGrant.registrationId, regIds))
        : [];

    const consentFormUploadRows =
      regIds.length > 0
        ? await tx
            .select({ fileAssetId: consentFormUpload.fileAssetId })
            .from(consentFormUpload)
            .where(inArray(consentFormUpload.registrationId, regIds))
        : [];

    const artworkPhotoRows =
      physicalArtworkIds.length > 0
        ? await tx
            .select({ fileAssetId: artworkPhoto.fileAssetId })
            .from(artworkPhoto)
            .where(inArray(artworkPhoto.artworkId, physicalArtworkIds))
        : [];

    // Safe consent_event IDs: exclude any referenced by non-target rows.
    const consentEventConds = [eq(consentEvent.competitionId, comp.id)];
    if (consentFormIds.length > 0) {
      consentEventConds.push(
        inArray(consentEvent.consentFormId, consentFormIds)
      );
    }
    if (consentLinkIds.length > 0) {
      consentEventConds.push(
        inArray(consentEvent.consentLinkId, consentLinkIds)
      );
    }
    if (instProfileIds.length > 0) {
      consentEventConds.push(
        and(
          eq(consentEvent.subjectType, "participant_profile"),
          inArray(consentEvent.subjectId, instProfileIds)
        )!
      );
    }
    const onboardingConsentIds = uniqueStrings(
      judgeOnboardingRows.flatMap((r) => [
        r.conductConsentEventId,
        r.confidentialityConsentEventId,
      ])
    );
    if (onboardingConsentIds.length > 0) {
      consentEventConds.push(inArray(consentEvent.id, onboardingConsentIds));
    }

    const candidateConsentEventIds = (
      await tx
        .select({ id: consentEvent.id })
        .from(consentEvent)
        .where(or(...consentEventConds))
    ).map((r) => r.id);

    let safeConsentEventIds = candidateConsentEventIds;
    if (candidateConsentEventIds.length > 0) {
      const externalConsentRefs = new Set<string>();
      const [
        adoptAppRefs,
        adoptStoryRefs,
        volAppRefs,
        otherGalleryRefs,
        otherSocialRefs,
        otherOnboardingRefs,
      ] = await Promise.all([
        tx
          .select({ id: adoptionApplication.contactSharingConsentId })
          .from(adoptionApplication)
          .where(
            inArray(
              adoptionApplication.contactSharingConsentId,
              candidateConsentEventIds
            )
          ),
        tx
          .select({ id: adoptionStory.consentEventId })
          .from(adoptionStory)
          .where(
            inArray(adoptionStory.consentEventId, candidateConsentEventIds)
          ),
        tx
          .select({
            a: volunteerApplication.safeguardingConsentId,
            b: volunteerApplication.conductConsentId,
          })
          .from(volunteerApplication)
          .where(
            or(
              inArray(
                volunteerApplication.safeguardingConsentId,
                candidateConsentEventIds
              ),
              inArray(
                volunteerApplication.conductConsentId,
                candidateConsentEventIds
              )
            )
          ),
        tx
          .select({ id: galleryItem.consentEventId })
          .from(galleryItem)
          .where(
            galleryItemIds.length > 0
              ? and(
                  inArray(galleryItem.consentEventId, candidateConsentEventIds),
                  notInArray(galleryItem.id, galleryItemIds)
                )
              : inArray(galleryItem.consentEventId, candidateConsentEventIds)
          ),
        tx
          .select({
            a: socialExport.galleryConsentEventId,
            b: socialExport.socialConsentEventId,
          })
          .from(socialExport)
          .where(
            socialExportIds.length > 0
              ? and(
                  or(
                    inArray(
                      socialExport.galleryConsentEventId,
                      candidateConsentEventIds
                    ),
                    inArray(
                      socialExport.socialConsentEventId,
                      candidateConsentEventIds
                    )
                  ),
                  notInArray(socialExport.id, socialExportIds)
                )
              : or(
                  inArray(
                    socialExport.galleryConsentEventId,
                    candidateConsentEventIds
                  ),
                  inArray(
                    socialExport.socialConsentEventId,
                    candidateConsentEventIds
                  )
                )
          ),
        tx
          .select({
            a: judgeOnboarding.conductConsentEventId,
            b: judgeOnboarding.confidentialityConsentEventId,
          })
          .from(judgeOnboarding)
          .where(
            judgingRoundIds.length > 0
              ? and(
                  or(
                    inArray(
                      judgeOnboarding.conductConsentEventId,
                      candidateConsentEventIds
                    ),
                    inArray(
                      judgeOnboarding.confidentialityConsentEventId,
                      candidateConsentEventIds
                    )
                  ),
                  notInArray(judgeOnboarding.roundId, judgingRoundIds)
                )
              : or(
                  inArray(
                    judgeOnboarding.conductConsentEventId,
                    candidateConsentEventIds
                  ),
                  inArray(
                    judgeOnboarding.confidentialityConsentEventId,
                    candidateConsentEventIds
                  )
                )
          ),
      ]);
      for (const r of adoptAppRefs) {
        if (r.id) externalConsentRefs.add(r.id);
      }
      for (const r of adoptStoryRefs) externalConsentRefs.add(r.id);
      for (const r of volAppRefs) {
        if (r.a) externalConsentRefs.add(r.a);
        if (r.b) externalConsentRefs.add(r.b);
      }
      for (const r of otherGalleryRefs) externalConsentRefs.add(r.id);
      for (const r of otherSocialRefs) {
        externalConsentRefs.add(r.a);
        externalConsentRefs.add(r.b);
      }
      for (const r of otherOnboardingRefs) {
        if (r.a) externalConsentRefs.add(r.a);
        if (r.b) externalConsentRefs.add(r.b);
      }
      safeConsentEventIds = candidateConsentEventIds.filter(
        (id) => !externalConsentRefs.has(id)
      );
    }

    // Safe file_asset IDs: exclude any file referenced by non-target rows.
    const candidateFileAssetIds = uniqueStrings([
      ...entryFileRows.map((r) => r.fileAssetId),
      ...entryUploadGrantRows.map((r) => r.fileAssetId),
      ...certRows.map((r) => r.pdfFileId),
      ...galleryItemRows.map((r) => r.fileId),
      ...socialExportRows.map((r) => r.fileId),
      ...consentFormRows.map((r) => r.fileAssetId),
      ...consentFormUploadRows.map((r) => r.fileAssetId),
      ...artworkPhotoRows.map((r) => r.fileAssetId),
    ]);

    let safeFileAssetIds = candidateFileAssetIds;
    if (candidateFileAssetIds.length > 0) {
      const externalFileRefs = new Set<string>();
      const [
        cmsImgs,
        donProofs,
        offProofs,
        adoptPhotos,
        dirDocs,
        otherEntryFiles,
        otherCerts,
        otherGallery,
        otherSocial,
        otherForms,
      ] = await Promise.all([
        tx
          .select({ id: cmsPostImage.fileAssetId })
          .from(cmsPostImage)
          .where(inArray(cmsPostImage.fileAssetId, candidateFileAssetIds)),
        tx
          .select({ id: donation.offlineProofFileId })
          .from(donation)
          .where(inArray(donation.offlineProofFileId, candidateFileAssetIds)),
        tx
          .select({ id: offlinePayment.proofFileAssetId })
          .from(offlinePayment)
          .where(
            inArray(offlinePayment.proofFileAssetId, candidateFileAssetIds)
          ),
        tx
          .select({ id: adoptionListingPhoto.fileAssetId })
          .from(adoptionListingPhoto)
          .where(
            inArray(adoptionListingPhoto.fileAssetId, candidateFileAssetIds)
          ),
        tx
          .select({ id: directoryListingDocument.fileAssetId })
          .from(directoryListingDocument)
          .where(
            inArray(directoryListingDocument.fileAssetId, candidateFileAssetIds)
          ),
        tx
          .select({ id: entryFile.fileAssetId })
          .from(entryFile)
          .where(
            entryIds.length > 0
              ? and(
                  inArray(entryFile.fileAssetId, candidateFileAssetIds),
                  notInArray(entryFile.entryId, entryIds)
                )
              : inArray(entryFile.fileAssetId, candidateFileAssetIds)
          ),
        tx
          .select({ id: certificate.pdfFileId })
          .from(certificate)
          .where(
            certificateIds.length > 0
              ? and(
                  inArray(certificate.pdfFileId, candidateFileAssetIds),
                  notInArray(certificate.id, certificateIds)
                )
              : inArray(certificate.pdfFileId, candidateFileAssetIds)
          ),
        tx
          .select({ id: galleryItem.fileId })
          .from(galleryItem)
          .where(
            galleryItemIds.length > 0
              ? and(
                  inArray(galleryItem.fileId, candidateFileAssetIds),
                  notInArray(galleryItem.id, galleryItemIds)
                )
              : inArray(galleryItem.fileId, candidateFileAssetIds)
          ),
        tx
          .select({ id: socialExport.fileId })
          .from(socialExport)
          .where(
            socialExportIds.length > 0
              ? and(
                  inArray(socialExport.fileId, candidateFileAssetIds),
                  notInArray(socialExport.id, socialExportIds)
                )
              : inArray(socialExport.fileId, candidateFileAssetIds)
          ),
        tx
          .select({ id: consentForm.fileAssetId })
          .from(consentForm)
          .where(
            consentFormIds.length > 0
              ? and(
                  inArray(consentForm.fileAssetId, candidateFileAssetIds),
                  notInArray(consentForm.id, consentFormIds)
                )
              : inArray(consentForm.fileAssetId, candidateFileAssetIds)
          ),
      ]);
      for (const rows of [
        cmsImgs,
        donProofs,
        offProofs,
        adoptPhotos,
        dirDocs,
        otherEntryFiles,
        otherCerts,
        otherGallery,
        otherSocial,
        otherForms,
      ]) {
        for (const r of rows) {
          if (r.id) externalFileRefs.add(r.id);
        }
      }
      safeFileAssetIds = candidateFileAssetIds.filter(
        (id) => !externalFileRefs.has(id)
      );
    }

    // Outbox, message deliveries, and inbox items linked to target aggregates.
    const smokeAggregateIds = uniqueStrings([
      comp.id,
      inst.id,
      ...instRegIds,
      ...regIds,
      ...entryIds,
      ...schoolRoundIds,
      ...judgingRoundIds,
      ...releaseIds,
      ...certificateIds,
      ...certificateArchiveIds,
      ...galleryItemIds,
      ...socialExportIds,
      ...consentFormIds,
      ...consentLinkIds,
      ...announcementIds,
      ...surveyIds,
      ...reminderJobIds,
      ...institutionInvitationIds,
      ...judgeInvitationIds,
      ...physicalArtworkIds,
      ...instProfileIds,
      ...safeFileAssetIds,
    ]);

    const outboxRows =
      smokeAggregateIds.length > 0
        ? await tx
            .select({ id: outbox.id, eventId: outbox.eventId })
            .from(outbox)
            .where(inArray(outbox.aggregateId, smokeAggregateIds))
        : [];
    const outboxIds = outboxRows.map((r) => r.id);
    const outboxEventIds = uniqueStrings([
      ...outboxRows.map((r) => r.eventId),
      ...reminderJobIds,
    ]);

    const messageDeliveryIds =
      outboxEventIds.length > 0
        ? (
            await tx
              .select({ id: messageDelivery.id })
              .from(messageDelivery)
              .where(inArray(messageDelivery.eventId, outboxEventIds))
          ).map((r) => r.id)
        : [];

    // 6. Compute exact per-table counts (used identically for dry-run & apply).
    const counts: Record<string, number> = {};
    const recordCount = (tableName: string, n: number) => {
      if (n > 0) counts[tableName] = n;
    };

    // Judging & scoring counts.
    const assignmentConds = [];
    if (judgingRoundIds.length > 0) {
      assignmentConds.push(inArray(roundAssignment.roundId, judgingRoundIds));
    }
    if (entryIds.length > 0) {
      assignmentConds.push(inArray(roundAssignment.entryId, entryIds));
    }
    const assignmentWhere =
      assignmentConds.length > 0 ? or(...assignmentConds) : undefined;

    const scoreSheetConds = [];
    if (judgingRoundIds.length > 0) {
      scoreSheetConds.push(inArray(scoreSheet.roundId, judgingRoundIds));
    }
    if (entryIds.length > 0) {
      scoreSheetConds.push(inArray(scoreSheet.entryId, entryIds));
    }
    const scoreSheetIds =
      scoreSheetConds.length > 0
        ? (
            await tx
              .select({ id: scoreSheet.id })
              .from(scoreSheet)
              .where(or(...scoreSheetConds))
          ).map((r) => r.id)
        : [];

    const roundEntryConds = [];
    if (judgingRoundIds.length > 0) {
      roundEntryConds.push(inArray(roundEntry.roundId, judgingRoundIds));
    }
    if (entryIds.length > 0) {
      roundEntryConds.push(inArray(roundEntry.entryId, entryIds));
    }
    const roundEntryWhere =
      roundEntryConds.length > 0 ? or(...roundEntryConds) : undefined;

    const roundResultConds = [];
    if (judgingRoundIds.length > 0) {
      roundResultConds.push(inArray(roundResult.roundId, judgingRoundIds));
    }
    if (entryIds.length > 0) {
      roundResultConds.push(inArray(roundResult.entryId, entryIds));
    }

    const judgeConflictConds = [eq(judgeConflict.institutionId, inst.id)];
    if (judgingRoundIds.length > 0) {
      judgeConflictConds.push(inArray(judgeConflict.roundId, judgingRoundIds));
    }
    if (entryIds.length > 0) {
      judgeConflictConds.push(inArray(judgeConflict.entryId, entryIds));
    }
    const judgeConflictWhere = or(...judgeConflictConds);

    recordCount(
      "round_assignment",
      assignmentWhere
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(roundAssignment)
              .where(assignmentWhere)
          )
        : 0
    );
    recordCount("score_sheet", scoreSheetIds.length);
    recordCount(
      "criterion_score",
      scoreSheetIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(criterionScore)
              .where(inArray(criterionScore.scoreSheetId, scoreSheetIds))
          )
        : 0
    );
    recordCount(
      "judge_conflict",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(judgeConflict)
          .where(judgeConflictWhere)
      )
    );
    recordCount("judge_invitation", judgeInvitationIds.length);
    recordCount("judge_onboarding", judgeOnboardingRows.length);
    recordCount(
      "round_entry",
      roundEntryWhere
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(roundEntry)
              .where(roundEntryWhere)
          )
        : 0
    );
    recordCount(
      "round_result",
      roundResultConds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(roundResult)
              .where(or(...roundResultConds))
          )
        : 0
    );
    recordCount(
      "judging_round_rubric",
      judgingRoundIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(judgingRoundRubric)
              .where(inArray(judgingRoundRubric.roundId, judgingRoundIds))
          )
        : 0
    );

    // Certificates & archives.
    const certReadySchoolConds = [];
    if (releaseIds.length > 0) {
      certReadySchoolConds.push(
        inArray(certificateReadySchoolNotice.releaseId, releaseIds)
      );
    }
    if (instRegIds.length > 0) {
      certReadySchoolConds.push(
        inArray(
          certificateReadySchoolNotice.institutionRegistrationId,
          instRegIds
        )
      );
    }
    const certReadySchoolWhere =
      certReadySchoolConds.length > 0 ? or(...certReadySchoolConds) : undefined;

    const certReadyFamilyConds = [];
    if (releaseIds.length > 0) {
      certReadyFamilyConds.push(
        inArray(certificateReadyFamilyNotice.releaseId, releaseIds)
      );
    }
    if (regIds.length > 0) {
      certReadyFamilyConds.push(
        inArray(certificateReadyFamilyNotice.registrationId, regIds)
      );
    }
    const certReadyFamilyWhere =
      certReadyFamilyConds.length > 0 ? or(...certReadyFamilyConds) : undefined;

    recordCount("certificate_archive", certificateArchiveIds.length);
    recordCount(
      "certificate_ready_notice",
      releaseIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(certificateReadyNotice)
              .where(inArray(certificateReadyNotice.releaseId, releaseIds))
          )
        : 0
    );
    recordCount(
      "certificate_ready_school_notice",
      certReadySchoolWhere
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(certificateReadySchoolNotice)
              .where(certReadySchoolWhere)
          )
        : 0
    );
    recordCount(
      "certificate_ready_family_notice",
      certReadyFamilyWhere
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(certificateReadyFamilyNotice)
              .where(certReadyFamilyWhere)
          )
        : 0
    );
    recordCount("certificate", certificateIds.length);

    // Gallery & social exports.
    recordCount("social_export", socialExportIds.length);
    recordCount(
      "gallery_purge",
      galleryItemIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(galleryPurge)
              .where(inArray(galleryPurge.itemId, galleryItemIds))
          )
        : 0
    );
    recordCount(
      "gallery_report",
      galleryItemIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(galleryReport)
              .where(inArray(galleryReport.itemId, galleryItemIds))
          )
        : 0
    );
    recordCount("gallery_item", galleryItemIds.length);

    // Entries, verification, physical artwork & result awards.
    recordCount("entry_upload_grant", entryUploadGrantRows.length);
    const resultAwardConds = [];
    if (releaseIds.length > 0) {
      resultAwardConds.push(inArray(resultAward.releaseId, releaseIds));
    }
    if (entryIds.length > 0) {
      resultAwardConds.push(inArray(resultAward.entryId, entryIds));
    }
    recordCount(
      "result_award",
      resultAwardConds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(resultAward)
              .where(or(...resultAwardConds))
          )
        : 0
    );
    recordCount(
      "entry_verification",
      entryIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(entryVerification)
              .where(inArray(entryVerification.entryId, entryIds))
          )
        : 0
    );
    recordCount(
      "entry_transition",
      entryIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(entryTransition)
              .where(inArray(entryTransition.entryId, entryIds))
          )
        : 0
    );
    recordCount("entry_file", entryFileRows.length);

    const auctionLotIds =
      physicalArtworkIds.length > 0
        ? (
            await tx
              .select({ id: auctionLot.id })
              .from(auctionLot)
              .where(inArray(auctionLot.artworkId, physicalArtworkIds))
          ).map((r) => r.id)
        : [];
    recordCount(
      "auction_bid",
      auctionLotIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(auctionBid)
              .where(inArray(auctionBid.lotId, auctionLotIds))
          )
        : 0
    );
    recordCount("auction_lot", auctionLotIds.length);
    recordCount(
      "artwork_custody_event",
      physicalArtworkIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(artworkCustodyEvent)
              .where(inArray(artworkCustodyEvent.artworkId, physicalArtworkIds))
          )
        : 0
    );
    recordCount("artwork_photo", artworkPhotoRows.length);
    recordCount(
      "artwork_verification",
      physicalArtworkIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(artworkVerification)
              .where(inArray(artworkVerification.artworkId, physicalArtworkIds))
          )
        : 0
    );
    recordCount(
      "artwork_discrepancy",
      physicalArtworkIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(artworkDiscrepancy)
              .where(inArray(artworkDiscrepancy.artworkId, physicalArtworkIds))
          )
        : 0
    );
    recordCount(
      "artwork_return_request",
      physicalArtworkIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(artworkReturnRequest)
              .where(
                inArray(artworkReturnRequest.artworkId, physicalArtworkIds)
              )
          )
        : 0
    );
    recordCount("physical_artwork", physicalArtworkIds.length);

    const schoolDeclConds = [];
    if (entryIds.length > 0) {
      schoolDeclConds.push(inArray(schoolRoundDeclaration.entryId, entryIds));
    }
    if (schoolRoundIds.length > 0) {
      schoolDeclConds.push(
        inArray(schoolRoundDeclaration.roundId, schoolRoundIds)
      );
    }
    recordCount(
      "school_round_declaration",
      schoolDeclConds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(schoolRoundDeclaration)
              .where(or(...schoolDeclConds))
          )
        : 0
    );

    const schoolPickConds = [];
    if (entryIds.length > 0) {
      schoolPickConds.push(inArray(schoolRoundPick.entryId, entryIds));
    }
    if (schoolRoundIds.length > 0) {
      schoolPickConds.push(inArray(schoolRoundPick.roundId, schoolRoundIds));
    }
    recordCount(
      "school_round_pick",
      schoolPickConds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(schoolRoundPick)
              .where(or(...schoolPickConds))
          )
        : 0
    );
    recordCount("entry", entryIds.length);

    // Results, judging rounds, rubrics & school rounds.
    const compInvConds = [eq(competitionInvitation.competitionId, comp.id)];
    if (releaseIds.length > 0) {
      compInvConds.push(inArray(competitionInvitation.releaseId, releaseIds));
    }
    const compInvWhere = or(...compInvConds);
    recordCount(
      "competition_invitation",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionInvitation)
          .where(compInvWhere)
      )
    );
    recordCount("result_release", releaseIds.length);
    recordCount("judging_round", judgingRoundIds.length);
    recordCount(
      "rubric_criterion",
      rubricIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(rubricCriterion)
              .where(inArray(rubricCriterion.rubricId, rubricIds))
          )
        : 0
    );
    recordCount("rubric", rubricIds.length);
    recordCount(
      "school_round_panel_member",
      schoolRoundIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(schoolRoundPanelMember)
              .where(inArray(schoolRoundPanelMember.roundId, schoolRoundIds))
          )
        : 0
    );
    recordCount(
      "school_round_transition",
      schoolRoundIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(schoolRoundTransition)
              .where(inArray(schoolRoundTransition.roundId, schoolRoundIds))
          )
        : 0
    );
    const schoolFamConds = [];
    if (schoolRoundIds.length > 0) {
      schoolFamConds.push(
        inArray(schoolRoundFamilyNotice.roundId, schoolRoundIds)
      );
    }
    if (regIds.length > 0) {
      schoolFamConds.push(
        inArray(schoolRoundFamilyNotice.registrationId, regIds)
      );
    }
    recordCount(
      "school_round_family_notice",
      schoolFamConds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(schoolRoundFamilyNotice)
              .where(or(...schoolFamConds))
          )
        : 0
    );
    recordCount("school_round", schoolRoundIds.length);

    // Consents & forms.
    recordCount("consent_event", safeConsentEventIds.length);
    recordCount("consent_form_upload", consentFormUploadRows.length);
    recordCount("consent_form", consentFormIds.length);
    recordCount("consent_link", consentLinkIds.length);

    // Registrations, institution registrations & institution-managed profiles.
    recordCount(
      "conduct_certification",
      instRegIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(conductCertification)
              .where(
                inArray(
                  conductCertification.institutionRegistrationId,
                  instRegIds
                )
              )
          )
        : 0
    );
    recordCount("registration", regIds.length);
    recordCount("institution_registration", instRegIds.length);
    recordCount(
      "guardian_link",
      instProfileIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(guardianLink)
              .where(inArray(guardianLink.participantProfileId, instProfileIds))
          )
        : 0
    );
    recordCount(
      "guardian_invitation",
      instProfileIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(guardianInvitation)
              .where(
                inArray(guardianInvitation.participantProfileId, instProfileIds)
              )
          )
        : 0
    );
    recordCount(
      "community_member",
      instProfileIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(communityMember)
              .where(inArray(communityMember.subjectProfileId, instProfileIds))
          )
        : 0
    );
    recordCount(
      "event_registration",
      instProfileIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(eventRegistration)
              .where(
                inArray(eventRegistration.subjectProfileId, instProfileIds)
              )
          )
        : 0
    );

    const milestoneConds = [eq(engagementMilestone.competitionId, comp.id)];
    if (instProfileIds.length > 0) {
      milestoneConds.push(
        inArray(engagementMilestone.subjectProfileId, instProfileIds)
      );
    }
    const milestoneIds = (
      await tx
        .select({ id: engagementMilestone.id })
        .from(engagementMilestone)
        .where(or(...milestoneConds))
    ).map((r) => r.id);

    const timelineConds = [];
    if (milestoneIds.length > 0) {
      timelineConds.push(inArray(timelineEntry.milestoneId, milestoneIds));
    }
    if (instProfileIds.length > 0) {
      timelineConds.push(
        inArray(timelineEntry.subjectProfileId, instProfileIds)
      );
    }
    recordCount(
      "timeline_entry",
      timelineConds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(timelineEntry)
              .where(or(...timelineConds))
          )
        : 0
    );
    recordCount("engagement_milestone", milestoneIds.length);
    recordCount("participant_profile", instProfileIds.length);

    // Files.
    recordCount(
      "file_derivative",
      safeFileAssetIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(fileDerivative)
              .where(inArray(fileDerivative.fileAssetId, safeFileAssetIds))
          )
        : 0
    );
    recordCount(
      "file_processing",
      safeFileAssetIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(fileProcessing)
              .where(inArray(fileProcessing.fileAssetId, safeFileAssetIds))
          )
        : 0
    );
    recordCount("file_asset", safeFileAssetIds.length);

    // Other competition/institution children, roles & notifications.
    recordCount("announcement", announcementIds.length);
    recordCount(
      "competition_transition_block",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionTransitionBlock)
          .where(eq(competitionTransitionBlock.competitionId, comp.id))
      )
    );
    recordCount(
      "survey_invitation",
      surveyIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(surveyInvitation)
              .where(inArray(surveyInvitation.surveyId, surveyIds))
          )
        : 0
    );
    recordCount("survey", surveyIds.length);
    recordCount("reminder_job", reminderJobIds.length);
    recordCount("institution_invitation", institutionInvitationIds.length);

    const scopedRoleWhere = or(
      and(eq(userRole.scopeType, "competition"), eq(userRole.scopeId, comp.id)),
      and(eq(userRole.scopeType, "institution"), eq(userRole.scopeId, inst.id))
    );
    recordCount(
      "user_role",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(userRole)
          .where(scopedRoleWhere)
      )
    );

    recordCount(
      "inbox_item",
      messageDeliveryIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(inboxItem)
              .where(inArray(inboxItem.deliveryId, messageDeliveryIds))
          )
        : 0
    );
    recordCount("message_delivery", messageDeliveryIds.length);
    recordCount(
      "competition_cancellation_email",
      outboxIds.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(competitionCancellationEmail)
              .where(
                inArray(competitionCancellationEmail.deliveryId, outboxIds)
              )
          )
        : 0
    );
    recordCount("outbox", outboxIds.length);

    // Competition configuration children (cascaded by deleting competition).
    recordCount(
      "artwork_results_window",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(artworkResultsWindow)
          .where(eq(artworkResultsWindow.competitionId, comp.id))
      )
    );
    recordCount(
      "competition_award_scheme",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionAwardScheme)
          .where(eq(competitionAwardScheme.competitionId, comp.id))
      )
    );
    recordCount(
      "competition_consent_document",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionConsentDocument)
          .where(eq(competitionConsentDocument.competitionId, comp.id))
      )
    );
    recordCount(
      "competition_fee",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionFee)
          .where(eq(competitionFee.competitionId, comp.id))
      )
    );
    recordCount(
      "competition_key_date",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionKeyDate)
          .where(eq(competitionKeyDate.competitionId, comp.id))
      )
    );
    recordCount(
      "competition_category",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionCategory)
          .where(eq(competitionCategory.competitionId, comp.id))
      )
    );
    recordCount(
      "competition_age_group",
      await countQuery(
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(competitionAgeGroup)
          .where(eq(competitionAgeGroup.competitionId, comp.id))
      )
    );

    // Targets & temporary allowlist.
    recordCount("competition", 1);
    recordCount("institution", 1);
    recordCount(
      "signup_allowlist_entry",
      allowlistSignupHashes.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(signupAllowlistEntry)
              .where(
                inArray(signupAllowlistEntry.emailHash, allowlistSignupHashes)
              )
          )
        : 0
    );
    recordCount(
      "guardian_withdrawal_code",
      allowlistGuardianHashes.length > 0
        ? await countQuery(
            tx
              .select({ n: sql<number>`count(*)::int` })
              .from(guardianWithdrawalCode)
              .where(
                inArray(
                  guardianWithdrawalCode.emailHash,
                  allowlistGuardianHashes
                )
              )
          )
        : 0
    );

    const totalRows = Object.values(counts).reduce((sum, n) => sum + n, 0);

    const summaryBase = {
      ok: true as const,
      competition: {
        id: comp.id,
        slug: comp.slug,
        code: comp.code,
      },
      institution: {
        id: inst.id,
        slug: slugifyInstitutionName(inst.name),
        institutionCode: inst.institutionCode,
      },
      allowlistEmailCount: allowlistEmails.length,
      counts,
      totalRows,
    };

    if (!input.apply) {
      return { ...summaryBase, mode: "dry_run" };
    }

    // 7. Execute deletions in strict FK-safe and trigger-safe order inside
    //    this single transaction.

    // 7a. Judging & scoring (cascades score_sheet -> criterion_score, round_result).
    if (assignmentWhere) {
      await tx.delete(roundAssignment).where(assignmentWhere);
    }
    await tx.delete(judgeConflict).where(judgeConflictWhere);
    if (judgeInvitationIds.length > 0) {
      await tx
        .delete(judgeInvitation)
        .where(inArray(judgeInvitation.id, judgeInvitationIds));
    }
    if (judgingRoundIds.length > 0) {
      await tx
        .delete(judgeOnboarding)
        .where(inArray(judgeOnboarding.roundId, judgingRoundIds));
    }
    if (roundEntryWhere) {
      await tx.delete(roundEntry).where(roundEntryWhere);
    }
    if (judgingRoundIds.length > 0) {
      await tx
        .delete(judgingRoundRubric)
        .where(inArray(judgingRoundRubric.roundId, judgingRoundIds));
    }

    // 7b. Certificates & archives.
    if (certificateArchiveIds.length > 0) {
      await tx
        .delete(certificateArchive)
        .where(inArray(certificateArchive.id, certificateArchiveIds));
    }
    if (releaseIds.length > 0) {
      await tx
        .delete(certificateReadyNotice)
        .where(inArray(certificateReadyNotice.releaseId, releaseIds));
    }
    if (certReadySchoolWhere) {
      await tx.delete(certificateReadySchoolNotice).where(certReadySchoolWhere);
    }
    if (certReadyFamilyWhere) {
      await tx.delete(certificateReadyFamilyNotice).where(certReadyFamilyWhere);
    }
    if (certificateIds.length > 0) {
      await tx
        .delete(certificate)
        .where(inArray(certificate.id, certificateIds));
    }

    // 7c. Curated gallery items & social exports.
    if (socialExportIds.length > 0) {
      await tx
        .delete(socialExport)
        .where(inArray(socialExport.id, socialExportIds));
    }
    if (galleryItemIds.length > 0) {
      await tx
        .delete(galleryPurge)
        .where(inArray(galleryPurge.itemId, galleryItemIds));
      await tx
        .delete(galleryItem)
        .where(inArray(galleryItem.id, galleryItemIds));
    }

    // 7d. Entries & physical artwork (cascades entry_file, entry_transition,
    //     entry_verification, physical_artwork -> artwork_custody_event /
    //     artwork_photo / auction_lot -> auction_bid, result_award,
    //     school_round_declaration, school_round_pick).
    if (regIds.length > 0) {
      await tx
        .delete(entryUploadGrant)
        .where(inArray(entryUploadGrant.registrationId, regIds));
    }
    if (entryIds.length > 0) {
      await tx.delete(entry).where(inArray(entry.id, entryIds));
    }
    if (physicalArtworkIds.length > 0) {
      await tx
        .delete(physicalArtwork)
        .where(inArray(physicalArtwork.id, physicalArtworkIds));
    }

    // 7e. Results, judging rounds (leaf-first for self-FK), rubrics, school rounds.
    await tx.delete(competitionInvitation).where(compInvWhere);
    if (releaseIds.length > 0) {
      await tx
        .delete(resultRelease)
        .where(inArray(resultRelease.id, releaseIds));
    }
    if (judgingRoundIds.length > 0) {
      for (let step = 0; step <= judgingRoundIds.length; step++) {
        const parents = await tx
          .select({ sourceRoundId: judgingRound.sourceRoundId })
          .from(judgingRound)
          .where(
            and(
              eq(judgingRound.competitionId, comp.id),
              isNotNull(judgingRound.sourceRoundId)
            )
          );
        const parentIds = uniqueStrings(parents.map((r) => r.sourceRoundId));
        const deleted = await tx
          .delete(judgingRound)
          .where(
            parentIds.length > 0
              ? and(
                  eq(judgingRound.competitionId, comp.id),
                  notInArray(judgingRound.id, parentIds)
                )
              : eq(judgingRound.competitionId, comp.id)
          )
          .returning({ id: judgingRound.id });
        if (deleted.length === 0) break;
      }
    }
    if (rubricIds.length > 0) {
      // Published/superseded rubrics are protected by BEFORE DELETE triggers.
      // Temporarily disable both triggers inside this transaction and
      // immediately re-enable them; any failure rolls back DDL automatically.
      await tx.execute(
        sql`ALTER TABLE "rubric" DISABLE TRIGGER "rubric_frozen_once_published"`
      );
      await tx.execute(
        sql`ALTER TABLE "rubric_criterion" DISABLE TRIGGER "rubric_criterion_frozen_once_published"`
      );
      await tx.delete(rubric).where(inArray(rubric.id, rubricIds));
      await tx.execute(
        sql`ALTER TABLE "rubric_criterion" ENABLE TRIGGER "rubric_criterion_frozen_once_published"`
      );
      await tx.execute(
        sql`ALTER TABLE "rubric" ENABLE TRIGGER "rubric_frozen_once_published"`
      );
    }
    if (schoolRoundIds.length > 0) {
      await tx
        .delete(schoolRound)
        .where(inArray(schoolRound.id, schoolRoundIds));
    }

    // 7f. Consents & forms.
    if (safeConsentEventIds.length > 0) {
      await tx
        .delete(consentEvent)
        .where(inArray(consentEvent.id, safeConsentEventIds));
    }
    if (regIds.length > 0) {
      await tx
        .delete(consentFormUpload)
        .where(inArray(consentFormUpload.registrationId, regIds));
    }
    if (consentFormIds.length > 0) {
      await tx
        .delete(consentForm)
        .where(inArray(consentForm.id, consentFormIds));
    }
    if (consentLinkIds.length > 0) {
      await tx
        .delete(consentLink)
        .where(inArray(consentLink.id, consentLinkIds));
    }

    // 7g. Registrations, institution registrations & institution-managed profiles.
    if (instRegIds.length > 0) {
      await tx
        .delete(conductCertification)
        .where(
          inArray(conductCertification.institutionRegistrationId, instRegIds)
        );
    }
    if (regIds.length > 0) {
      await tx.delete(registration).where(inArray(registration.id, regIds));
    }
    if (instRegIds.length > 0) {
      await tx
        .delete(institutionRegistration)
        .where(inArray(institutionRegistration.id, instRegIds));
    }
    if (instProfileIds.length > 0) {
      await tx
        .delete(participantProfile)
        .where(inArray(participantProfile.id, instProfileIds));
    }

    // 7h. Files (derivatives & processing rows have ON DELETE RESTRICT).
    if (safeFileAssetIds.length > 0) {
      await tx
        .delete(fileDerivative)
        .where(inArray(fileDerivative.fileAssetId, safeFileAssetIds));
      await tx
        .delete(fileProcessing)
        .where(inArray(fileProcessing.fileAssetId, safeFileAssetIds));
      await tx.delete(fileAsset).where(inArray(fileAsset.id, safeFileAssetIds));
    }

    // 7i. Competition/institution children, scoped roles & outbox/notifications.
    if (announcementIds.length > 0) {
      await tx
        .delete(announcement)
        .where(inArray(announcement.id, announcementIds));
    }
    await tx
      .delete(competitionTransitionBlock)
      .where(eq(competitionTransitionBlock.competitionId, comp.id));
    if (surveyIds.length > 0) {
      await tx
        .delete(surveyInvitation)
        .where(inArray(surveyInvitation.surveyId, surveyIds));
      await tx.delete(survey).where(inArray(survey.id, surveyIds));
    }
    if (reminderJobIds.length > 0) {
      await tx
        .delete(reminderJob)
        .where(inArray(reminderJob.id, reminderJobIds));
    }
    if (institutionInvitationIds.length > 0) {
      await tx
        .delete(institutionInvitation)
        .where(inArray(institutionInvitation.id, institutionInvitationIds));
    }
    await tx.delete(userRole).where(scopedRoleWhere);

    if (messageDeliveryIds.length > 0) {
      await tx
        .delete(inboxItem)
        .where(inArray(inboxItem.deliveryId, messageDeliveryIds));
      await tx
        .delete(messageDelivery)
        .where(inArray(messageDelivery.id, messageDeliveryIds));
    }
    if (outboxIds.length > 0) {
      await tx.delete(outbox).where(inArray(outbox.id, outboxIds));
    }

    // 7j. Competition (cascades config tables), institution, & temporary allowlist.
    await tx.delete(competition).where(eq(competition.id, comp.id));
    await tx.delete(institution).where(eq(institution.id, inst.id));

    if (allowlistSignupHashes.length > 0) {
      await tx
        .delete(signupAllowlistEntry)
        .where(inArray(signupAllowlistEntry.emailHash, allowlistSignupHashes));
    }
    if (allowlistGuardianHashes.length > 0) {
      await tx
        .delete(guardianWithdrawalCode)
        .where(
          inArray(guardianWithdrawalCode.emailHash, allowlistGuardianHashes)
        );
    }

    return { ...summaryBase, mode: "applied" };
  });
}

/**
 * Formats a structured, PII-safe summary for CLI stdout/stderr.
 * Never prints unknown emails, personal names, or database credentials.
 */
export function formatCleanupSmokeTestReport(
  result: CleanupSmokeTestResult
): string {
  if (!result.ok) {
    return `${result.message}\n(Guard code: ${result.code}; no database rows were modified.)\n`;
  }

  const header =
    result.mode === "dry_run"
      ? "Mode: DRY RUN (no database rows were modified)"
      : "Mode: APPLIED (deleted inside a single transaction)";

  const lines = [
    header,
    `Competition: ${result.competition.slug} (code: ${result.competition.code})`,
    `Institution: ${result.institution.slug}${
      result.institution.institutionCode
        ? ` (code: ${result.institution.institutionCode})`
        : ""
    }`,
    `Allowlist emails supplied: ${result.allowlistEmailCount}`,
    "",
    result.mode === "dry_run"
      ? "Planned row deletions by table:"
      : "Deleted rows by table:",
  ];

  const entries = Object.entries(result.counts);
  for (const [tableName, count] of entries) {
    lines.push(`  ${tableName}: ${count}`);
  }
  lines.push(`Total rows: ${result.totalRows}`);
  lines.push("");
  return lines.join("\n");
}
