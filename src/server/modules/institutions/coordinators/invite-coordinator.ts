// inviteCoordinator({ institutionId, identifier }): the authorised
// person of a verified institution invites a teacher, by email, to
// coordinate for it. The invitation and its outbox event commit together;
// the message goes out when the outbox delivers the event
// (./invitation-message.ts), so the link's token is never in the outbox.
//
// Inviting the same person again withdraws the earlier link, so only the
// newest one works. Someone who already coordinates there, or the
// authorised person themselves, can't be invited.

import { eq } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../../access/can";
import { grantRow } from "../../../access/grants";
import type { Actor } from "../../../actor";
import { recordAudit } from "../../../audit/record";
import type { AppDb } from "../../../db/app-db";
import {
  institution,
  institutionInvitation,
  user,
  userRole,
} from "../../../db/schema";
import { uuidv7 } from "../../../ids";
import { invalidInput, type InvalidInput } from "../../../input";
import { emit } from "../../../outbox";
import { createLinkToken } from "../../../crypto/link-token";
import type { UseCaseContext } from "../../../use-cases";
import {
  memberWriteLimit,
  type MemberRateLimited,
} from "../../public-forms/member-limits";
import { invitationExpiresAt } from "../domain/invitation";
import {
  INVITATION_TOKEN,
  parseInvitee,
  storedInvitee,
  type Invitee,
} from "./invitee";
import { withdrawPendingInvitations } from "./pending-invitations";
import { institutionResource } from "./policy";

export type InviteCoordinatorInput = {
  institutionId: string;
  /** An email address, as typed. */
  identifier: string;
};

export type InviteCoordinatorResult =
  | { ok: true; invitationId: string; expiresAt: Date }
  | InvalidInput
  | MemberRateLimited
  | {
      ok: false;
      error:
        | "institution_not_verified"
        | "already_coordinator"
        | "cannot_invite_self";
    };

const inviteInput = z.object({
  institutionId: z.uuid(),
  identifier: z.string().max(320),
});

/** The account the invitee would accept with, if one exists already. */
async function existingAccount(
  tx: AppDb,
  invitee: Invitee
): Promise<string | undefined> {
  const [found] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, invitee.address));
  return found?.id;
}

async function isCoordinator(
  tx: AppDb,
  userId: string,
  institutionId: string
): Promise<boolean> {
  const [held] = await tx
    .select({ id: userRole.id })
    .from(userRole)
    .where(
      grantRow(userId, {
        role: "institution_coordinator",
        scope: { type: "institution", id: institutionId },
      })
    );
  return held !== undefined;
}

function actingUserId(actor: Actor): string | null {
  return actor.kind === "user" ? actor.userId : null;
}

export async function inviteCoordinator(
  ctx: UseCaseContext,
  input: InviteCoordinatorInput
): Promise<InviteCoordinatorResult> {
  const resource = institutionResource(input.institutionId);
  await authorize(ctx, "institution.coordinators.manage", resource);
  const parsed = inviteInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { institutionId } = parsed.data;
  const invitee = parseInvitee(parsed.data.identifier);
  if (!invitee) {
    return { ok: false, error: "invalid_input", fields: ["identifier"] };
  }
  const limited = await memberWriteLimit(ctx, "institution.coordinator_invite");
  if (limited) return limited;
  const now = ctx.clock.now();
  const inviterId = actingUserId(ctx.actor);

  return ctx.db.transaction(async (tx) => {
    // Shared lock: a status change waits for this invite, or it sees it.
    const [target] = await tx
      .select({ status: institution.status })
      .from(institution)
      .where(eq(institution.id, institutionId))
      .for("share");
    // Again inside the transaction: a role revoked since the first check
    // counts.
    const { role: actorRole } = await authorize(
      { db: tx, clock: ctx.clock, actor: ctx.actor },
      "institution.coordinators.manage",
      resource
    );
    if (target?.status !== "verified") {
      return { ok: false, error: "institution_not_verified" } as const;
    }

    const accountId = await existingAccount(tx, invitee);
    if (accountId !== undefined && accountId === inviterId) {
      return { ok: false, error: "cannot_invite_self" } as const;
    }
    if (
      accountId !== undefined &&
      (await isCoordinator(tx, accountId, institutionId))
    ) {
      return { ok: false, error: "already_coordinator" } as const;
    }

    const stored = storedInvitee(ctx, invitee);
    await withdrawPendingInvitations(tx, ctx, {
      institutionId,
      identifierHashes: [stored.identifierHash],
      reason: "superseded",
      actorRole,
    });

    const { token, tokenHash } = createLinkToken();
    const invitationId = uuidv7(now);
    const expiresAt = invitationExpiresAt(now);
    await tx.insert(institutionInvitation).values({
      id: invitationId,
      institutionId,
      ...stored,
      tokenHash,
      tokenCiphertext: ctx.cipher.encrypt(INVITATION_TOKEN, token),
      invitedByUserId: inviterId,
      createdAt: now,
      expiresAt,
    });
    await emit(tx, ctx.clock, {
      type: "institution.coordinator_invited",
      aggregate: { type: "institution_invitation", id: invitationId },
      payload: { invitationId },
    });
    await recordAudit(tx, ctx, {
      action: "institution.coordinator_invited",
      entity: { type: "institution", id: institutionId },
      before: null,
      after: { invitationId, channel: invitee.channel, expiresAt },
      actorRole,
    });
    return { ok: true, invitationId, expiresAt } as const;
  });
}
