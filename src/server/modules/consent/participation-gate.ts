// The participation gate (#82): a minor takes part only with their
// guardian's participation consent, given on the competition's attached
// version. A minor's registration is held (`pending_guardian`) until a
// verified guardian has given it; giving it releases the registration to
// wait for payment in the same transaction; and without it, paying refuses
// and the capture path confirms nothing (../registration/confirm.ts).
//
// A minor's registration here is an individual one on a profile a
// guardian keeps (#81), if the participant was under 18 at registration.
// A school's student takes part on the school route (#83).
//
// Not use cases: callers have authorized their actor and pass their
// transaction. Loads under plain Node: relative imports only.

import { and, eq, inArray } from "drizzle-orm";

import type { Role } from "../../access/domain/roles";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import {
  competition,
  competitionConsentDocument,
  institutionRegistration,
  participantProfile,
  registration,
} from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import { childRouteActive } from "./child-route-settings";
import { SCHOOL_CHILD_ROUTE } from "./domain/child-route-settings";
import { guardianFlowsActive } from "../guardians/availability";
import { hasVerifiedGuardian } from "../guardians/child-access";
import { childDateOfBirth } from "../guardians/child-view";
import { isAdultAt } from "../participants/domain/age";
import { canTransition } from "../registration/domain/registration-status";
import { appendConsentEvent } from "./consents";
import type { ConsentContext } from "./documents";
import { currentConsent } from "./domain/consent-state";
import { minorRegistrationHold } from "./domain/guardian-purposes";
import { participationWithdrawn } from "./participation-withdrawal";
import {
  latestDocument,
  lockProfileSubject,
  subjectEvents,
} from "./repository";
import {
  lockSchoolDeclarationVersion,
  SCHOOL_DECLARATION_PURPOSE,
} from "./school-declaration-version";

/** The participation version the competition has attached, if any. */
async function attachedParticipation(
  db: AppDb,
  competitionId: string
): Promise<string | null> {
  const [pinned] = await db
    .select({ id: competitionConsentDocument.consentDocumentId })
    .from(competitionConsentDocument)
    .where(
      and(
        eq(competitionConsentDocument.competitionId, competitionId),
        eq(competitionConsentDocument.purpose, "participation")
      )
    );
  return pinned?.id ?? null;
}

/**
 * Whether the child's participation in the competition is given on the
 * version it has attached now. With no participation document attached,
 * it never is: the safe side.
 */
export async function participationGiven(
  db: AppDb,
  profileId: string,
  competitionId: string
): Promise<boolean> {
  const attached = await attachedParticipation(db, competitionId);
  if (attached === null) return false;
  const state = currentConsent(
    await subjectEvents(
      db,
      { type: "participant_profile", id: profileId },
      "participation",
      competitionId
    ),
    "id"
  );
  return state.status === "given" && state.documentId === attached;
}

/** Hold individual registrations' pins stable before locking their rows. */
export async function lockParticipationPins(
  tx: AppDb,
  registrationIds: readonly string[]
): Promise<void> {
  if (registrationIds.length === 0) return;
  const competitions = tx
    .select({ id: registration.competitionId })
    .from(registration)
    .where(
      and(
        inArray(registration.id, [...registrationIds]),
        eq(registration.route, "individual")
      )
    );
  await tx
    .select({ id: competition.id })
    .from(competition)
    .where(inArray(competition.id, competitions))
    .orderBy(competition.id)
    .for("share");
}

/** Lock the pins first, then the registrations, as payment and withdrawal require. */
export async function lockRegistrationsForPayment(
  tx: AppDb,
  registrationIds: readonly string[]
) {
  await lockParticipationPins(tx, registrationIds);
  return tx
    .select({ id: registration.id, status: registration.status })
    .from(registration)
    .where(inArray(registration.id, [...registrationIds]))
    .orderBy(registration.id)
    .for("no key update");
}

/**
 * Releases the profile's registrations held for a guardian (in one
 * competition, or in all), each whose guardian has verified and given
 * participation: they wait for payment now, each with its audit entry.
 * Returns their ids.
 */
export async function releaseHeldRegistrations(
  tx: AppDb,
  ctx: Pick<UseCaseContext, "clock" | "actor">,
  input: { profileId: string; competitionId?: string; actorRole: Role | null }
): Promise<string[]> {
  if (!canTransition("pending_guardian", "pending_payment", "guardian")) {
    throw new Error("The registration machine no longer releases held ones");
  }
  const held = await tx
    .select({ id: registration.id, competitionId: registration.competitionId })
    .from(registration)
    .where(
      and(
        eq(registration.participantProfileId, input.profileId),
        eq(registration.status, "pending_guardian"),
        ...(input.competitionId
          ? [eq(registration.competitionId, input.competitionId)]
          : [])
      )
    )
    .orderBy(registration.id)
    .for("update");
  if (held.length === 0) return [];
  const verified = await hasVerifiedGuardian(tx, input.profileId);
  const released: string[] = [];
  for (const row of held) {
    const hold = minorRegistrationHold({
      minor: true,
      guardianVerified: verified,
      participationGiven: await participationGiven(
        tx,
        input.profileId,
        row.competitionId
      ),
    });
    if (hold === null) released.push(row.id);
  }
  if (released.length === 0) return [];
  await tx
    .update(registration)
    .set({ status: "pending_payment", updatedAt: ctx.clock.now() })
    .where(inArray(registration.id, released));
  for (const id of released) {
    await recordAudit(tx, ctx, {
      action: "registration.status_changed",
      entity: { type: "registration", id },
      before: { status: "pending_guardian" },
      after: { status: "pending_payment", cause: "guardian" },
      actorRole: input.actorRole,
    });
  }
  return released;
}

/** Giving participation releases the child's registration held for it. */
export function releaseOnParticipation(
  tx: AppDb,
  ctx: Pick<UseCaseContext, "clock" | "actor">,
  input: { profileId: string; competitionId: string; actorRole: Role | null }
): Promise<string[]> {
  return releaseHeldRegistrations(tx, ctx, input);
}

export type SchoolParticipationRefusal =
  | "school_consent_paused"
  | "school_declaration_required"
  | "participation_withdrawn";

export type ParticipationRefusal =
  | "unavailable"
  | "participation_consent_required"
  | SchoolParticipationRefusal;

/** The #82 decision shared by checkout and confirmation. */
export async function participationRefusals(
  db: AppDb,
  ctx: Pick<UseCaseContext, "appEnv" | "cipher">,
  registrationIds: readonly string[]
): Promise<Map<string, ParticipationRefusal>> {
  const refusals = new Map<string, ParticipationRefusal>();
  if (registrationIds.length === 0) return refusals;
  const rows = await db
    .select({
      id: registration.id,
      profileId: registration.participantProfileId,
      competitionId: registration.competitionId,
      createdAt: registration.createdAt,
      dobCiphertext: participantProfile.dobCiphertext,
      route: registration.route,
      ownerKind: participantProfile.ownerKind,
      declarationId: institutionRegistration.participationDeclarationDocumentId,
      declaredAt: institutionRegistration.participationDeclaredAt,
      withdrawn: participationWithdrawn(
        registration.participantProfileId,
        registration.competitionId
      ),
    })
    .from(registration)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .leftJoin(
      institutionRegistration,
      eq(institutionRegistration.id, registration.institutionRegistrationId)
    )
    .where(inArray(registration.id, [...registrationIds]));
  if (rows.length === 0) return refusals;
  const schoolRows = rows.filter(({ route }) => route === "institution");
  if (schoolRows.length > 0) {
    const active = await childRouteActive(
      db,
      ctx.appEnv,
      SCHOOL_CHILD_ROUTE,
      "share"
    );
    if (active) await lockSchoolDeclarationVersion(db, "read");
    const document = active
      ? await latestDocument(db, SCHOOL_DECLARATION_PURPOSE)
      : null;
    for (const row of schoolRows) {
      if (row.withdrawn) refusals.set(row.id, "participation_withdrawn");
      else if (!active) refusals.set(row.id, "school_consent_paused");
      else if (
        !document ||
        row.declarationId !== document.id ||
        !row.declaredAt
      )
        refusals.set(row.id, "school_declaration_required");
    }
  }
  const individualRows = rows.filter(
    ({ route, ownerKind }) => route === "individual" && ownerKind === "guardian"
  );
  if (individualRows.length === 0) return refusals;
  const active = await guardianFlowsActive(db, ctx.appEnv, "share");
  for (const row of individualRows) {
    if (isAdultAt(childDateOfBirth(ctx, row).date, row.createdAt)) continue;
    if (!active) {
      refusals.set(row.id, "unavailable");
    } else if (
      row.withdrawn ||
      !(await participationGiven(db, row.profileId, row.competitionId))
    ) {
      refusals.set(row.id, "participation_consent_required");
    }
  }
  return refusals;
}

export async function submissionParticipationRefusal(
  db: AppDb,
  ctx: Pick<UseCaseContext, "appEnv" | "cipher">,
  registrationId: string
): Promise<
  "participation_consent_required" | SchoolParticipationRefusal | undefined
> {
  const refusal = (await participationRefusals(db, ctx, [registrationId])).get(
    registrationId
  );
  return refusal === "unavailable" ? "participation_consent_required" : refusal;
}

/**
 * Records the participation consent a verified guardian gave on their
 * child's registration form, in the registration's transaction
 * (registerAsIndividual has authorized them as the child's guardian):
 * given by web form to the competition's attached version, which the
 * caller passes. Given on that version already, it records nothing.
 */
export async function recordChildParticipation(
  tx: AppDb,
  ctx: ConsentContext,
  input: {
    profileId: string;
    competitionId: string;
    guardianUserId: string;
    documentId: string;
    actorRole: Role | null;
  }
): Promise<void> {
  const subject = { type: "participant_profile", id: input.profileId } as const;
  await lockProfileSubject(tx, input.profileId);
  const state = currentConsent(
    await subjectEvents(tx, subject, "participation", input.competitionId),
    "id"
  );
  if (state.status === "given" && state.documentId === input.documentId) {
    return;
  }
  await appendConsentEvent(tx, ctx, state, {
    subject,
    giverUserId: input.guardianUserId,
    purpose: "participation",
    action: "given",
    documentId: input.documentId,
    method: "web_form",
    competitionId: input.competitionId,
    actorRole: input.actorRole,
  });
}
