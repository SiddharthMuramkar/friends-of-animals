import { eq } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../access/can";
import { recordAudit } from "../../audit/record";
import { hashLinkToken, isWellFormedLinkToken } from "../../crypto/link-token";
import { guardianWithdrawalCode } from "../../db/schema";
import { invalidInput, type InvalidInput } from "../../input";
import type { UseCaseContext } from "../../use-cases";
import { declarationEvidence } from "../consent-forms/staff-guardian-withdrawal";
import { appendConsentEvent } from "../consent/consents";
import { currentConsent } from "../consent/domain/consent-state";
import { lockProfileSubject, subjectEvents } from "../consent/repository";
import { publicSender } from "../public-forms";
import { guardianChildren } from "./children";
import { verifiedSession } from "./verify-code";

export type GuardianSessionInput = { sessionToken?: string };

export type ViewGuardianWithdrawalResult =
  | {
      ok: true;
      children: {
        childId: string;
        firstName: string;
        schoolName: string;
        /** Whether a school enrolment can still be withdrawn. */
        participation: boolean;
        /** Whether link-given public display consent can be withdrawn. */
        publicDisplay: boolean;
      }[];
      expiresAt: Date;
    }
  | { ok: false; error: "not_verified" };

/** The children a verified guardian email may withdraw for. */
export async function viewGuardianWithdrawal(
  ctx: UseCaseContext,
  input: GuardianSessionInput
): Promise<ViewGuardianWithdrawalResult> {
  await authorize(ctx, "guardian_withdrawal.view");
  const session = await verifiedSession(
    ctx.db,
    input?.sessionToken,
    ctx.clock.now()
  );
  if (!session) return { ok: false, error: "not_verified" };
  const children = await guardianChildren(ctx, ctx.db, session);
  return {
    ok: true,
    children: children.map(
      ({ childId, firstName, schoolName, participation, publicDisplay }) => ({
        childId,
        firstName,
        schoolName,
        participation: participation.length > 0,
        publicDisplay: publicDisplay.length > 0,
      })
    ),
    expiresAt: session.expiresAt,
  };
}

const withdrawInput = z.object({
  sessionToken: z.string().max(64),
  childId: z.uuid(),
  purpose: z.enum(["participation", "public_display"]),
});

/** As the page's form sends it; the use case parses it. */
export type WithdrawAsGuardianInput = {
  sessionToken: string;
  childId: string;
  purpose: string;
};

export type WithdrawAsGuardianResult =
  | { ok: true; changed: boolean }
  | { ok: false; error: "not_verified" | "not_found" | "no_declaration" }
  | InvalidInput;

/**
 * Withdraws one child's participation in every school enrolment under
 * the verified email, or the public display consent that address gave
 * through a link. Withdrawing again changes nothing.
 */
export async function withdrawAsGuardian(
  ctx: UseCaseContext,
  input: WithdrawAsGuardianInput
): Promise<WithdrawAsGuardianResult> {
  const meta = await publicSender(ctx, "guardian_withdrawal.withdraw");
  const parsed = withdrawInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { sessionToken, childId, purpose } = parsed.data;
  // The verified contact is the giver even when the browser is signed in.
  const evidence = {
    clock: ctx.clock,
    actor: { kind: "visitor", meta } as const,
  };

  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.now();
    const session = await verifiedSession(tx, sessionToken, now, "share");
    if (!session) return { ok: false, error: "not_verified" } as const;
    // Who the address may act for is read only after the child's lock.
    await lockProfileSubject(tx, childId);
    const [child] = await guardianChildren(ctx, tx, session, childId);
    if (!child) return { ok: false, error: "not_found" } as const;

    const subject = { type: "participant_profile", id: childId } as const;
    const open =
      purpose === "participation"
        ? await Promise.all(
            child.participation.map(async (each) => ({
              competitionId: each.competitionId,
              document: await declarationEvidence(tx, each.declarationId),
            }))
          )
        : child.publicDisplay.map((each) => ({
            competitionId: each.competitionId,
            document: { id: each.documentId, version: each.documentVersion },
          }));
    if (open.some(({ document }) => !document)) {
      return { ok: false, error: "no_declaration" } as const;
    }
    let changed = false;
    for (const { competitionId, document } of open) {
      const state = currentConsent(
        await subjectEvents(tx, subject, purpose, competitionId),
        "id"
      );
      if (state.status === "withdrawn") continue;
      changed = true;
      const id = await appendConsentEvent(tx, { ...evidence, db: tx }, state, {
        subject,
        purpose,
        competitionId,
        action: "withdrawn",
        documentId: document!.id,
        method: "email_code",
        giver: { kind: "guardian_email", contactHash: session.contactHash },
      });
      await recordAudit(
        tx,
        evidence,
        {
          action: "consent.guardian_email_withdrawal_recorded",
          entity: { type: "consent_event", id },
          before: null,
          after: {
            competitionId,
            documentId: document!.id,
            documentVersion: document!.version,
            purpose,
            method: "email_code",
          },
          actorRole: null,
        },
        { withoutRequestMeta: true }
      );
    }
    return { ok: true, changed } as const;
  });
}

/**
 * Ends a verified session before its 15 minutes: the row goes, so its
 * token withdraws nothing more. Unknown or ended sessions change nothing.
 */
export async function endGuardianWithdrawalSession(
  ctx: UseCaseContext,
  input: GuardianSessionInput
): Promise<{ ok: true }> {
  await authorize(ctx, "guardian_withdrawal.view");
  const token = input?.sessionToken;
  if (typeof token === "string" && isWellFormedLinkToken(token)) {
    await ctx.db
      .delete(guardianWithdrawalCode)
      .where(eq(guardianWithdrawalCode.sessionTokenHash, hashLinkToken(token)));
  }
  return { ok: true };
}
