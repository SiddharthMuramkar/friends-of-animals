import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../access/can";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import {
  competition,
  consentDocument,
  institution,
  institutionRegistration,
  participantProfile,
  registration,
} from "../../db/schema";
import { invalidInput } from "../../input";
import type { UseCaseContext } from "../../use-cases";
import { appendConsentEvent } from "../consent/consents";
import { currentConsent } from "../consent/domain/consent-state";
import { lockParticipationWithdrawal } from "../consent/participation-withdrawal";
import {
  latestDocument,
  lockProfileSubject,
  subjectEvents,
} from "../consent/repository";
import { SCHOOL_DECLARATION_PURPOSE } from "../consent/school-declaration-version";
import { parseInstitutionRegistrationReference } from "../registration/domain/institution-registration-reference";
import { isEnrolledMinor } from "./scope";

const lookupInput = z.object({
  schoolReference: z.string().trim().max(32),
  studentName: z.string().trim().min(1).max(120),
});

const recordInput = z.object({
  registrationId: z.uuid(),
  schoolReference: z.string().trim().max(32),
  purpose: z.enum(["participation", "public_display"]),
  verification: z.enum(["school_confirmed", "staff_verified"]),
});

/** School-route registrations with what a guardian withdrawal needs (#408 reuses it). */
export function eligibleSchoolRegistrations(db: AppDb) {
  return db
    .select({
      registrationId: registration.id,
      competitionId: registration.competitionId,
      profileId: participantProfile.id,
      dobCiphertext: participantProfile.dobCiphertext,
      createdAt: registration.createdAt,
      status: registration.status,
      declarationId: institutionRegistration.participationDeclarationDocumentId,
      schoolName: institution.name,
      competitionName: competition.name,
      fullName: participantProfile.fullName,
      rollNumber: participantProfile.studentRef,
      registrationNumber: registration.registrationNumber,
    })
    .from(registration)
    .innerJoin(
      institutionRegistration,
      and(
        eq(institutionRegistration.id, registration.institutionRegistrationId),
        eq(institutionRegistration.competitionId, registration.competitionId)
      )
    )
    .innerJoin(
      participantProfile,
      and(
        eq(participantProfile.id, registration.participantProfileId),
        eq(participantProfile.ownerKind, "institution"),
        eq(
          participantProfile.managingInstitutionId,
          institutionRegistration.institutionId
        )
      )
    )
    .innerJoin(
      institution,
      eq(institution.id, institutionRegistration.institutionId)
    )
    .innerJoin(competition, eq(competition.id, registration.competitionId));
}

function schoolScope(reference: string) {
  return and(
    eq(institutionRegistration.reference, reference),
    eq(registration.route, "institution"),
    inArray(registration.status, ["enrolled", "confirmed"])
  );
}

export async function findSchoolStudentsForWithdrawal(
  ctx: UseCaseContext,
  input: z.input<typeof lookupInput>
) {
  await authorize(ctx, "consent_form.guardian_withdrawal");
  const parsed = lookupInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const school = parseInstitutionRegistrationReference(
    parsed.data.schoolReference
  );
  if (!school) return { ok: false, error: "not_found" } as const;

  const rows = await eligibleSchoolRegistrations(ctx.db)
    .where(
      and(
        schoolScope(school.reference),
        sql`lower(${participantProfile.fullName}) = lower(${parsed.data.studentName.replace(/\s+/g, " ")})`
      )
    )
    .orderBy(registration.id)
    .limit(11);
  if (rows.length > 10) return { ok: false, error: "ambiguous" } as const;
  const students = rows.filter((student) => isEnrolledMinor(ctx, student));
  if (students.length > 1) {
    const identifiers = new Set(
      students.map(
        ({ registrationNumber, rollNumber }) => registrationNumber ?? rollNumber
      )
    );
    if (identifiers.has(null) || identifiers.size !== students.length) {
      return { ok: false, error: "ambiguous" } as const;
    }
  }
  if (students.length === 0) {
    return { ok: false, error: "not_found" } as const;
  }
  return {
    ok: true,
    schoolReference: school.reference,
    students: students.map(
      ({
        registrationId,
        fullName,
        rollNumber,
        schoolName,
        competitionName,
        registrationNumber,
      }) => ({
        registrationId,
        fullName,
        rollNumber,
        schoolName,
        competitionName,
        registrationNumber,
      })
    ),
  } as const;
}

/** The declaration version a school enrolment was made under, else the latest. */
export async function declarationEvidence(db: AppDb, id: string | null) {
  if (id === null) return latestDocument(db, SCHOOL_DECLARATION_PURPOSE);
  const [document] = await db
    .select({ id: consentDocument.id, version: consentDocument.version })
    .from(consentDocument)
    .where(
      and(
        eq(consentDocument.id, id),
        eq(consentDocument.purpose, SCHOOL_DECLARATION_PURPOSE)
      )
    );
  return document ?? null;
}

/** Staff stop a scoped school enrolment on a guardian's verified request. */
export async function recordSchoolGuardianWithdrawal(
  ctx: UseCaseContext,
  input: z.input<typeof recordInput>
) {
  await authorize(ctx, "consent_form.guardian_withdrawal");
  const parsed = recordInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { registrationId, schoolReference, purpose, verification } =
    parsed.data;
  const school = parseInstitutionRegistrationReference(schoolReference);
  if (!school) return { ok: false, error: "not_found" } as const;
  if (ctx.actor.kind !== "user") throw new Error("Expected a staff account");
  const staffId = ctx.actor.userId;

  return ctx.db.transaction(async (tx) => {
    const scoped = () =>
      eligibleSchoolRegistrations(tx).where(
        and(schoolScope(school.reference), eq(registration.id, registrationId))
      );
    const [target] = await scoped();
    if (!target) return { ok: false, error: "not_found" } as const;

    await lockProfileSubject(tx, target.profileId);
    if (purpose === "participation") {
      await lockParticipationWithdrawal(
        tx,
        target.profileId,
        target.competitionId
      );
    }
    const { role } = await authorize(
      { ...ctx, db: tx },
      "consent_form.guardian_withdrawal"
    );
    const [student] = await scoped();
    if (
      !student ||
      student.profileId !== target.profileId ||
      !isEnrolledMinor(ctx, student)
    ) {
      return { ok: false, error: "not_found" } as const;
    }

    const subject = {
      type: "participant_profile",
      id: student.profileId,
    } as const;
    const events = await subjectEvents(
      tx,
      subject,
      purpose,
      student.competitionId
    );
    const state = currentConsent(events, "id");
    if (state.status === "withdrawn")
      return { ok: true, changed: false } as const;
    const [latest] = events;
    if (purpose === "public_display" && latest?.method !== "otp_link") {
      return { ok: false, error: "no_link_grant" } as const;
    }

    const document =
      purpose === "public_display" && latest
        ? { id: latest.documentId, version: latest.documentVersion }
        : await declarationEvidence(tx, student.declarationId);
    if (!document) return { ok: false, error: "no_declaration" } as const;

    const id = await appendConsentEvent(tx, ctx, state, {
      subject,
      giverUserId: staffId,
      purpose,
      action: "withdrawn",
      documentId: document.id,
      method: "staff_recorded",
      competitionId: student.competitionId,
      actorRole: role,
    });
    await recordAudit(tx, ctx, {
      action: "consent.staff_guardian_withdrawal_recorded",
      entity: { type: "consent_event", id },
      before: null,
      after: {
        registrationId,
        documentId: document.id,
        documentVersion: document.version,
        purpose,
        method: "staff_recorded",
        verification,
      },
      actorRole: role,
    });
    return { ok: true, changed: true } as const;
  });
}
