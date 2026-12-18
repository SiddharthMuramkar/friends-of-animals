import type { Delivery, OutboxDeps } from "../../outbox/handlers";
import {
  FAMILY_AUDIENCE,
  familyContactEmail,
} from "../registration/confirmation-message";
import { and, asc, desc, eq, isNotNull, not } from "drizzle-orm";
import type { AppDb } from "../../db/app-db";
import type { FieldCipher } from "../../crypto/field-cipher";
import {
  certificate,
  competition,
  consentLink,
  institution,
  institutionRegistration,
  messageRoute,
  messageTemplate,
  participantProfile,
  registration,
} from "../../db/schema";
import type { EventOf } from "../../outbox/events";
import {
  EmailTemplateNotAllowedError,
  oneLineSubject,
} from "../../ports/email";
import { participationWithdrawn } from "../consent/participation-withdrawal";
import { LINK_CONTACT } from "../consent-links/repository";
import { guardianLinksByProfile } from "../guardians/participant-audience";
import {
  renderEmailHtml,
  renderTemplate,
} from "../notifications/domain/template";
import { DEFAULT_LOCALE } from "../notifications/locale";
import { isAdultAt } from "../participants/domain/age";
import { parseIsoDate } from "../registration/domain/calendar-date";
import { PROFILE_PURPOSE } from "../registration/student-profile";
type ReadyPayload = EventOf<"certificates.ready">["payload"];
type SchoolReadyPayload = EventOf<"certificates.school_ready">["payload"];
type FamilyReadyPayload = EventOf<"certificates.family_ready">["payload"];
export const CERTIFICATE_READY_VARIABLES = ["competition.name"] as const;
export const CERTIFICATE_SCHOOL_READY_VARIABLES = [
  "institution.name",
  "competition.name",
  "certificates.link",
] as const;
export const CERTIFICATE_FAMILY_READY_VARIABLES = [
  "participant.name",
  "competition.name",
  "institution.name",
] as const;
export async function certificateReadyValues(
  db: AppDb,
  p: ReadyPayload
): Promise<Record<string, string>> {
  const [comp] = await db
    .select({ name: competition.name })
    .from(competition)
    .where(eq(competition.id, p.competitionId));
  return comp ? { "competition.name": comp.name } : {};
}
/** Readiness groups every active certificate in the release by its current
 * eligible recipient. One guardian with two children receives one notice. */
export async function readyCertificateRecipients(
  db: AppDb,
  releaseId: string,
  cipher: FieldCipher
) {
  const rows = await db
    .select({
      profileId: participantProfile.id,
      dob: participantProfile.dobCiphertext,
      ownerKind: participantProfile.ownerKind,
      ownerUserId: participantProfile.ownerUserId,
      registeredAt: registration.createdAt,
      renderStatus: certificate.renderStatus,
    })
    .from(certificate)
    .innerJoin(registration, eq(certificate.registrationId, registration.id))
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, certificate.participantProfileId)
    )
    .where(
      and(
        eq(certificate.sourceReleaseId, releaseId),
        eq(certificate.status, "issued"),
        eq(registration.status, "confirmed")
      )
    );
  const links = await guardianLinksByProfile(
    db,
    rows.map((r) => r.profileId)
  );
  const readiness = new Map<string, boolean>();
  for (const row of rows) {
    if (!row.dob) continue;
    const dob = parseIsoDate(cipher.decrypt(PROFILE_PURPOSE.dob, row.dob));
    if (!dob) continue;
    const recipients =
      isAdultAt(dob, row.registeredAt) &&
      row.ownerKind === "self" &&
      row.ownerUserId
        ? [row.ownerUserId]
        : (links.get(row.profileId) ?? [])
            .filter((l) => l.verified && !l.revoked)
            .map((l) => l.userId);
    for (const id of recipients)
      readiness.set(
        id,
        (readiness.get(id) ?? true) && row.renderStatus === "rendered"
      );
  }
  return [...readiness].flatMap(([id, ready]) => (ready ? [id] : []));
}
export async function certificateReadyRecipients(
  db: AppDb,
  p: ReadyPayload,
  cipher: FieldCipher
) {
  return (await readyCertificateRecipients(db, p.releaseId, cipher)).includes(
    p.recipientUserId
  )
    ? [p.recipientUserId]
    : [];
}

// Reissued notices resolve the current owner or family contact rather than
// carrying any personal details or email addresses in the outbox.
async function replacementFacts(db: AppDb, id: string) {
  const [row] = await db
    .select({
      registrationId: registration.id,
      route: registration.route,
      profileId: participantProfile.id,
      dob: participantProfile.dobCiphertext,
      ownerKind: participantProfile.ownerKind,
      ownerUserId: participantProfile.ownerUserId,
      guardianName: participantProfile.guardianNameCiphertext,
      guardianEmail: participantProfile.guardianEmailCiphertext,
      registeredAt: registration.createdAt,
    })
    .from(certificate)
    .innerJoin(registration, eq(registration.id, certificate.registrationId))
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, certificate.participantProfileId)
    )
    .where(
      and(
        eq(certificate.id, id),
        eq(certificate.status, "issued"),
        eq(registration.status, "confirmed")
      )
    );
  return row;
}
export async function reissueRecipients(
  db: AppDb,
  id: string,
  cipher: FieldCipher
) {
  const row = await replacementFacts(db, id);
  if (!row || !row.dob) return [];
  const dob = parseIsoDate(cipher.decrypt(PROFILE_PURPOSE.dob, row.dob));
  if (!dob) return [];
  if (
    isAdultAt(dob, row.registeredAt) &&
    row.ownerKind === "self" &&
    row.ownerUserId
  )
    return [row.ownerUserId];
  const links =
    (await guardianLinksByProfile(db, [row.profileId])).get(row.profileId) ??
    [];
  return [
    ...new Set(
      links.filter((l) => l.verified && !l.revoked).map((l) => l.userId)
    ),
  ];
}
export async function sendFamilyReissue(
  deps: OutboxDeps,
  delivery: Delivery<"certificate.reissued">
) {
  const row = await replacementFacts(deps.db, delivery.payload.certificateId);
  if (!row || row.route !== "institution" || !row.dob) return;
  if (
    (
      await reissueRecipients(
        deps.db,
        delivery.payload.certificateId,
        deps.cipher
      )
    ).length
  )
    return;
  const dob = parseIsoDate(deps.cipher.decrypt(PROFILE_PURPOSE.dob, row.dob));
  if (
    !dob ||
    (!isAdultAt(dob, row.registeredAt) &&
      (!row.guardianName || !row.guardianEmail))
  )
    return;
  const rendered = await familyContactEmail(deps, {
    eventType: delivery.eventType,
    registrationId: row.registrationId,
    sendWhile: (status) => status === "confirmed",
    values: async () => ({}),
  });
  if (rendered) {
    await deps.email.send(rendered.message, {
      deliveryId: delivery.id,
      templateKey: rendered.templateKey,
    });
  }
}

export async function certificateSchoolReadyValues(
  db: AppDb,
  p: SchoolReadyPayload
): Promise<Record<string, string>> {
  const [row] = await db
    .select({
      institutionName: institution.name,
      competitionName: competition.name,
    })
    .from(institutionRegistration)
    .innerJoin(
      institution,
      eq(institution.id, institutionRegistration.institutionId)
    )
    .innerJoin(
      competition,
      eq(competition.id, institutionRegistration.competitionId)
    )
    .where(
      and(
        eq(institutionRegistration.id, p.institutionRegistrationId),
        eq(competition.id, p.competitionId)
      )
    );
  if (!row) return {};
  return {
    "institution.name": row.institutionName,
    "competition.name": row.competitionName,
    "certificates.link": "/institution/certificates",
  };
}

export async function certificateFamilyReadyValues(
  db: AppDb,
  p: FamilyReadyPayload
): Promise<Record<string, string>> {
  const [row] = await db
    .select({
      participantName: participantProfile.fullName,
      competitionName: competition.name,
      institutionName: institution.name,
    })
    .from(registration)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .innerJoin(competition, eq(competition.id, registration.competitionId))
    .leftJoin(
      institutionRegistration,
      eq(institutionRegistration.id, registration.institutionRegistrationId)
    )
    .leftJoin(
      institution,
      eq(institution.id, institutionRegistration.institutionId)
    )
    .where(
      and(
        eq(registration.id, p.registrationId),
        eq(competition.id, p.competitionId)
      )
    );
  if (!row) return {};
  return {
    "participant.name": row.participantName,
    "competition.name": row.competitionName,
    "institution.name": row.institutionName ?? "",
  };
}

/** Every school registration whose confirmed students' issued certificates
 * in this release have all finished rendering. */
export async function readyCertificateSchools(
  db: AppDb,
  releaseId: string
): Promise<string[]> {
  const rows = await db
    .select({
      institutionRegistrationId: registration.institutionRegistrationId,
      renderStatus: certificate.renderStatus,
    })
    .from(certificate)
    .innerJoin(registration, eq(certificate.registrationId, registration.id))
    .where(
      and(
        eq(certificate.sourceReleaseId, releaseId),
        eq(certificate.status, "issued"),
        eq(registration.status, "confirmed"),
        eq(registration.route, "institution"),
        isNotNull(registration.institutionRegistrationId)
      )
    );
  const readiness = new Map<string, boolean>();
  for (const row of rows) {
    const schoolRegId = row.institutionRegistrationId;
    if (!schoolRegId) continue;
    readiness.set(
      schoolRegId,
      (readiness.get(schoolRegId) ?? true) && row.renderStatus === "rendered"
    );
  }
  return [...readiness].flatMap(([id, ready]) => (ready ? [id] : []));
}

/** Confirmed school student registrations without a linked account recipient
 * whose issued certificates in this release have all finished rendering. */
export async function readyCertificateSchoolFamilies(
  db: AppDb,
  releaseId: string,
  cipher: FieldCipher
): Promise<string[]> {
  const rows = await db
    .select({
      registrationId: registration.id,
      profileId: participantProfile.id,
      dob: participantProfile.dobCiphertext,
      ownerKind: participantProfile.ownerKind,
      ownerUserId: participantProfile.ownerUserId,
      registeredAt: registration.createdAt,
      renderStatus: certificate.renderStatus,
    })
    .from(certificate)
    .innerJoin(registration, eq(certificate.registrationId, registration.id))
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, certificate.participantProfileId)
    )
    .where(
      and(
        eq(certificate.sourceReleaseId, releaseId),
        eq(certificate.status, "issued"),
        eq(registration.status, "confirmed"),
        eq(registration.route, "institution"),
        not(
          participationWithdrawn(
            registration.participantProfileId,
            registration.competitionId
          )
        )
      )
    );
  const links = await guardianLinksByProfile(
    db,
    rows.map((r) => r.profileId)
  );
  const readiness = new Map<string, boolean>();
  for (const row of rows) {
    if (!row.dob) continue;
    const dob = parseIsoDate(cipher.decrypt(PROFILE_PURPOSE.dob, row.dob));
    if (!dob) continue;
    const hasAccountRecipient =
      (isAdultAt(dob, row.registeredAt) &&
        row.ownerKind === "self" &&
        row.ownerUserId !== null) ||
      (links.get(row.profileId) ?? []).some((l) => l.verified && !l.revoked);
    if (hasAccountRecipient) continue;
    readiness.set(
      row.registrationId,
      (readiness.get(row.registrationId) ?? true) &&
        row.renderStatus === "rendered"
    );
  }
  return [...readiness].flatMap(([id, ready]) => (ready ? [id] : []));
}

/** Notifies a school student's family once their certificates are rendered,
 * preferring an OTP-verified consent-link email and falling back to the
 * stored guardian contact (or adult student email). Skips families with none
 * and never falls back to a minor's own email address. */
export async function sendFamilyCertificateReady(
  deps: OutboxDeps,
  delivery: Delivery<"certificates.family_ready">
): Promise<void> {
  const { competitionId, registrationId } = delivery.payload;
  const [row] = await deps.db
    .select({
      profileId: participantProfile.id,
      fullName: participantProfile.fullName,
      dob: participantProfile.dobCiphertext,
      ownerKind: participantProfile.ownerKind,
      ownerUserId: participantProfile.ownerUserId,
      emailCiphertext: participantProfile.emailCiphertext,
      guardianNameCiphertext: participantProfile.guardianNameCiphertext,
      guardianEmailCiphertext: participantProfile.guardianEmailCiphertext,
      registeredAt: registration.createdAt,
      competitionName: competition.name,
      institutionName: institution.name,
    })
    .from(registration)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .innerJoin(competition, eq(competition.id, registration.competitionId))
    .leftJoin(
      institutionRegistration,
      eq(institutionRegistration.id, registration.institutionRegistrationId)
    )
    .leftJoin(
      institution,
      eq(institution.id, institutionRegistration.institutionId)
    )
    .where(
      and(
        eq(registration.id, registrationId),
        eq(registration.competitionId, competitionId),
        eq(registration.route, "institution"),
        eq(registration.status, "confirmed"),
        not(
          participationWithdrawn(
            registration.participantProfileId,
            registration.competitionId
          )
        )
      )
    );
  if (!row || !row.dob) return;
  const dob = parseIsoDate(deps.cipher.decrypt(PROFILE_PURPOSE.dob, row.dob));
  if (!dob) return;

  // Avoid duplicating if the student now has a verified guardian or adult login.
  const adult = isAdultAt(dob, row.registeredAt);
  if (adult && row.ownerKind === "self" && row.ownerUserId) return;
  const links =
    (await guardianLinksByProfile(deps.db, [row.profileId])).get(
      row.profileId
    ) ?? [];
  if (links.some((l) => l.verified && !l.revoked)) return;

  const [route] = await deps.db
    .select({
      templateKey: messageRoute.templateKey,
      channels: messageRoute.channels,
    })
    .from(messageRoute)
    .where(
      and(
        eq(messageRoute.eventType, delivery.eventType),
        eq(messageRoute.audience, FAMILY_AUDIENCE),
        eq(messageRoute.enabled, true)
      )
    )
    .orderBy(asc(messageRoute.createdAt))
    .limit(1);
  if (!route?.channels.includes("email")) return;

  // 1. Prefer an OTP-verified guardian consent-link email stored for this enrolment.
  const [verifiedLink] = await deps.db
    .select({ contact: consentLink.contactCiphertext })
    .from(consentLink)
    .where(
      and(
        eq(consentLink.studentRegistrationId, registrationId),
        eq(consentLink.status, "used"),
        eq(consentLink.channel, "email"),
        isNotNull(consentLink.verifiedAt)
      )
    )
    .orderBy(desc(consentLink.id))
    .limit(1);

  let to: string | null = null;
  let recipientName = "Parent or guardian";
  if (verifiedLink) {
    to = deps.cipher.decrypt(LINK_CONTACT, verifiedLink.contact);
    if (row.guardianNameCiphertext) {
      recipientName = deps.cipher.decrypt(
        PROFILE_PURPOSE.guardianName,
        row.guardianNameCiphertext
      );
    }
  } else if (!adult) {
    // Minor without verified link: require stored guardian name + email; never email a minor directly.
    if (!row.guardianNameCiphertext || !row.guardianEmailCiphertext) return;
    to = deps.cipher.decrypt(
      PROFILE_PURPOSE.guardianEmail,
      row.guardianEmailCiphertext
    );
    recipientName = deps.cipher.decrypt(
      PROFILE_PURPOSE.guardianName,
      row.guardianNameCiphertext
    );
  } else if (row.emailCiphertext) {
    to = deps.cipher.decrypt(PROFILE_PURPOSE.email, row.emailCiphertext);
    recipientName = row.fullName;
  }
  if (!to) return;

  const [template] = await deps.db
    .select({ subject: messageTemplate.subject, body: messageTemplate.body })
    .from(messageTemplate)
    .where(
      and(
        eq(messageTemplate.key, route.templateKey),
        eq(messageTemplate.channel, "email"),
        eq(messageTemplate.locale, DEFAULT_LOCALE)
      )
    );
  if (!template) {
    throw new Error(`Template ${route.templateKey} has no email`);
  }

  const values: Record<string, string> = {
    "recipient.name": recipientName,
    "participant.name": row.fullName,
    "competition.name": row.competitionName,
    "institution.name": row.institutionName ?? "",
  };
  const text = renderTemplate(template.body, values);
  const message = {
    to,
    subject: oneLineSubject(renderTemplate(template.subject ?? "", values)),
    text,
    html: renderEmailHtml(text),
  };
  try {
    await deps.email.send(message, {
      deliveryId: delivery.id,
      templateKey: route.templateKey,
    });
  } catch (error) {
    if (error instanceof EmailTemplateNotAllowedError) return;
    throw error;
  }
}
