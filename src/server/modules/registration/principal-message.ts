// The registration reference emails, sent by the outbox handler
// registration.notify_principal after registration.institution_registered:
// an email to the institution's principal and to the registering coordinator
// plus the school's institution_coordinator / institution_admin users
// (deduped by email address), naming the institution, the competition, the
// reference and who registered. The principal is a contact on the
// institution, not a user, so the route rows can't name them; the event
// carries only the registration's id, and the principal's address is
// decrypted here, at send time. Email only: SMS waits for registered DLT
// templates.
//
// Loads under plain Node (the worker): relative imports only, no
// "server-only", no Next imports (next-intl's createTranslator is plain).

import { and, asc, eq, inArray } from "drizzle-orm";
import { createTranslator } from "next-intl";

import institutionRegistrationMessages from "../../../../messages/en-IN/institutionRegistration.json";
import type { FieldCipher } from "../../crypto/field-cipher";
import type { AppDb } from "../../db/app-db";
import {
  competition,
  institution,
  institutionRegistration,
  user,
  userRole,
} from "../../db/schema";
import { normaliseEmailAddress, type EmailSender } from "../../ports/email";
import { PRINCIPAL_EMAIL } from "../institutions/principal-contact";

export type PrincipalMessageDeps = {
  db: AppDb;
  email: EmailSender;
  cipher: FieldCipher;
};

const t = createTranslator({
  locale: "en-IN",
  messages: institutionRegistrationMessages,
  namespace: "institutionRegistration.principalMessage",
});

const tc = createTranslator({
  locale: "en-IN",
  messages: institutionRegistrationMessages,
  namespace: "institutionRegistration.coordinatorMessage",
});

/**
 * Emails the principal, the registering coordinator, and the school's
 * institution_coordinator and institution_admin users about one registration,
 * deduplicated by normalised email address. A retried delivery sends the same
 * messages again; a registration that no longer exists gets none.
 */
export async function notifyPrincipal(
  deps: PrincipalMessageDeps,
  payload: { institutionRegistrationId: string }
): Promise<void> {
  const [row] = await deps.db
    .select({
      institutionId: institutionRegistration.institutionId,
      reference: institutionRegistration.reference,
      institutionName: institution.name,
      principalName: institution.principalName,
      principalEmailCiphertext: institution.principalEmailCiphertext,
      competitionName: competition.name,
      registeredByName: user.name,
      registeredByEmail: user.email,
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
    .leftJoin(user, eq(user.id, institutionRegistration.registeredBy))
    .where(eq(institutionRegistration.id, payload.institutionRegistrationId));
  if (!row) return;

  const principalAddress = deps.cipher.decrypt(
    PRINCIPAL_EMAIL,
    row.principalEmailCiphertext
  );
  const sent = new Set<string>();

  const principalValues = {
    principal: row.principalName,
    institution: row.institutionName,
    competition: row.competitionName,
    reference: row.reference,
    coordinator: row.registeredByName ?? t("someone"),
  };
  await deps.email.send(
    {
      to: principalAddress,
      subject: t("subject", principalValues),
      text: t("email", principalValues),
    },
    { templateKey: "registration.principal_notice" }
  );
  sent.add(normaliseEmailAddress(principalAddress));

  const institutionUsers = await deps.db
    .select({
      name: user.name,
      email: user.email,
    })
    .from(userRole)
    .innerJoin(user, eq(user.id, userRole.userId))
    .where(
      and(
        inArray(userRole.role, [
          "institution_coordinator",
          "institution_admin",
        ]),
        eq(userRole.scopeType, "institution"),
        eq(userRole.scopeId, row.institutionId)
      )
    )
    .orderBy(asc(user.id));

  const candidates = [
    ...(row.registeredByEmail
      ? [{ name: row.registeredByName, email: row.registeredByEmail }]
      : []),
    ...institutionUsers,
  ];

  for (const recipient of candidates) {
    if (!recipient.email) continue;
    const normalised = normaliseEmailAddress(recipient.email);
    if (!normalised || sent.has(normalised)) continue;
    sent.add(normalised);

    const coordinatorValues = {
      recipient: recipient.name ?? tc("recipientFallback"),
      institution: row.institutionName,
      competition: row.competitionName,
      reference: row.reference,
      coordinator: row.registeredByName ?? tc("someone"),
    };
    await deps.email.send(
      {
        to: recipient.email,
        subject: tc("subject", coordinatorValues),
        text: tc("email", coordinatorValues),
      },
      { templateKey: "registration.coordinator_notice" }
    );
  }
}
