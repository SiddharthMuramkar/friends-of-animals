// certifyConduct({ institutionId, reference }): one of the
// institution's coordinators, or its authorised person, certifies that the
// competition was run in the school according to FOA's guidelines (the
// statement in ../domain/conduct-statement.ts). Once per institution
// registration, recorded with who and when, and audit-logged
// (`conduct.certified`, with the request's IP and user agent). A second
// certification, even at the same moment, answers already_certified and
// records nothing. Inside the transaction (with share locks on the
// registration, institution and competition), it re-checks that the
// institution is verified, the registration is active, the competition is
// in a certifiable stage (registration_open, registration_closed, or
// school_judging), and at least one student is confirmed.
//
// Loads under plain Node: relative imports only, no "server-only".

import { z } from "zod";

import { authorize } from "../../../access/can";
import { recordAudit } from "../../../audit/record";
import { conductCertification } from "../../../db/schema";
import { DomainError } from "../../../errors";
import { uuidv7 } from "../../../ids";
import { invalidInput, type InvalidInput } from "../../../input";
import type { UseCaseContext } from "../../../use-cases";
import type { CompetitionStatus } from "../../competitions/domain/vocabulary";
import { institutionResource } from "../../institutions/coordinators/policy";
import { CONDUCT_STATEMENT_VERSION } from "../domain/conduct-statement";
import { loadRegistrationScope } from "../registration-scope";

/**
 * Competition stages during which a verified school with an active
 * registration may certify conduct. Overdue school rounds hold the
 * competition in `school_judging` until every round finishes.
 */
const CERTIFIABLE_COMPETITION_STAGES: ReadonlySet<CompetitionStatus> = new Set([
  "registration_open",
  "registration_closed",
  "school_judging",
]);

export function canCertifyConductAtStage(status: CompetitionStatus): boolean {
  return CERTIFIABLE_COMPETITION_STAGES.has(status);
}

/** Whether a loaded registration scope can certify conduct right now. */
export function canCertifyConductScope(scope: {
  institutionStatus: string;
  registrationStatus: string;
  competitionStatus: CompetitionStatus;
  confirmedStudents: number;
}): boolean {
  return (
    scope.institutionStatus === "verified" &&
    scope.registrationStatus === "active" &&
    canCertifyConductAtStage(scope.competitionStatus) &&
    scope.confirmedStudents > 0
  );
}

export type CertifyConductResult =
  | { ok: true; certifiedAt: Date }
  | InvalidInput
  | {
      ok: false;
      error:
        | "not_found"
        | "already_certified"
        | "no_confirmed_students"
        | "competition_cancelled";
    };

export const registrationInput = z.object({
  institutionId: z.uuid(),
  reference: z.string().max(40),
});

export async function certifyConduct(
  ctx: UseCaseContext,
  input: { institutionId: string; reference: string }
): Promise<CertifyConductResult> {
  const parsed = registrationInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { role } = await authorize(
    ctx,
    "conduct.certify",
    institutionResource(parsed.data.institutionId)
  );
  if (ctx.actor.kind !== "user") throw new Error("unreachable");
  const userId = ctx.actor.userId;

  return ctx.db.transaction(async (tx): Promise<CertifyConductResult> => {
    const scope = await loadRegistrationScope(tx, parsed.data, { lock: true });
    if (!scope) return { ok: false, error: "not_found" };
    if (scope.institutionStatus !== "verified") {
      throw new DomainError("forbidden", "Institution is not verified");
    }
    if (scope.registrationStatus !== "active") {
      return { ok: false, error: "not_found" };
    }
    if (scope.competition.status === "cancelled") {
      return { ok: false, error: "competition_cancelled" };
    }
    if (!canCertifyConductAtStage(scope.competition.status)) {
      return { ok: false, error: "not_found" };
    }
    if (scope.confirmedStudents === 0) {
      return { ok: false, error: "no_confirmed_students" };
    }
    const now = ctx.clock.now();
    const [inserted] = await tx
      .insert(conductCertification)
      .values({
        id: uuidv7(now),
        institutionRegistrationId: scope.id,
        certifiedByUserId: userId,
        certifiedAt: now,
        statementVersion: CONDUCT_STATEMENT_VERSION,
      })
      .onConflictDoNothing({
        target: conductCertification.institutionRegistrationId,
      })
      .returning({ id: conductCertification.id });
    if (!inserted) return { ok: false, error: "already_certified" };
    await recordAudit(tx, ctx, {
      action: "conduct.certified",
      entity: { type: "institution_registration", id: scope.id },
      before: null,
      after: { statementVersion: CONDUCT_STATEMENT_VERSION },
      actorRole: role,
    });
    return { ok: true, certifiedAt: now };
  });
}
