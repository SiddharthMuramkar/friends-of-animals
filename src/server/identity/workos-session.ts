import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { sessionNetworkAddress } from "@/lib/ip-network";

import type { RequestMeta } from "../actor";
import type { AppDb, DbWithClock } from "../db/app-db";
import { session, user } from "../db/schema";
import { uuidv7 } from "../ids";
import { SECOND_FACTOR_SETTINGS } from "../modules/second-factor/settings";
import { emit } from "../outbox/emit";
import { normaliseEmailAddress } from "../ports/email";
import type {
  IdentityMaintenance,
  IdentitySession,
} from "../ports/identity-provider";
import type { UseCaseContext } from "../use-cases";
import { createAccount, type NewAccount } from "./create-account";
import { cappedSessionExpiry, isLiveSession } from "./session-lifetimes";
import { endSessions } from "./session-mutations";
import { reportIdentityUnavailable } from "./sign-in-shared";
import { isSignupAllowed } from "./signup-eligibility";
import { isSuspended } from "./suspension";
import {
  erasedAccountIsRetained,
  lockWorkOSIdentity,
  workosDeletionRecorded,
} from "./workos-erasure-lock";
import { saveWorkosSessionCookie } from "./workos-session-cookie";

/** A WorkOS session the identity adapter has already authenticated. */
export type VerifiedWorkOSSession = {
  providerUserId: string;
  providerSessionId: string;
  email: string;
  externalId: string | null;
};

export type LinkedSession = {
  userId: string;
  sessionId: string;
  expiresAt: Date;
};

/** Thrown when signing in to an account FOA has suspended. */
export class AccountSuspended extends Error {}

export async function revokeUnusedWorkOSSession(
  ctx: Pick<UseCaseContext, "db" | "clock" | "errors">,
  provider: IdentityMaintenance,
  providerSessionId: string
): Promise<void> {
  try {
    await provider.revokeSession(providerSessionId);
  } catch {
    await ctx.db.transaction((tx) =>
      emit(tx, ctx.clock, {
        type: "identity.session_ended",
        aggregate: { type: "session", id: uuidv7(ctx.clock.now()) },
        payload: { providerSessionId },
      })
    );
    reportIdentityUnavailable(ctx, "identity.revoke_unused_session");
  }
}

export async function saveLinkedWorkOSSession(
  ctx: Pick<UseCaseContext, "appEnv" | "clock" | "cookies" | "db" | "errors">,
  provider: IdentityMaintenance,
  identity: IdentitySession,
  { userId, sessionId, expiresAt }: LinkedSession
): Promise<void> {
  if (!identity.externalId) {
    try {
      await provider.setExternalId(identity.providerUserId, userId);
    } catch {
      // The local link remains authoritative. A later sign-in can repair
      // the provider's opaque reference.
      reportIdentityUnavailable(ctx, "identity.repair_external_id");
    }
  }
  try {
    await saveWorkosSessionCookie(
      ctx.cookies,
      ctx.appEnv,
      identity.sealedSession,
      expiresAt
    );
  } catch {
    await ctx.db.transaction((tx) =>
      endSessions(tx, ctx.clock, { userIds: [userId], sessionId })
    );
    throw new Error("Could not save the authenticated session cookie");
  }
}

async function lookupLinkedSession(
  db: AppDb,
  identity: VerifiedWorkOSSession,
  address: string,
  now: Date
): Promise<LinkedSession | null> {
  const [stored] = await db
    .select({
      userId: session.userId,
      sessionId: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(
      and(
        eq(session.workosSessionId, identity.providerSessionId),
        eq(user.workosUserId, identity.providerUserId),
        eq(user.email, address),
        eq(user.emailVerified, true)
      )
    );
  if (
    !stored ||
    (identity.externalId && identity.externalId !== stored.userId)
  ) {
    return null;
  }
  if (!(await isLiveSession(db, stored, now))) return null;
  return {
    userId: stored.userId,
    sessionId: stored.sessionId,
    expiresAt: stored.expiresAt,
  };
}

/** Resolve an existing session only. A deleted local session stays invalid. */
export function readLinkedWorkOSSession(
  deps: DbWithClock,
  identity: VerifiedWorkOSSession
): Promise<LinkedSession | null> {
  return lookupLinkedSession(
    deps.db,
    identity,
    normaliseEmailAddress(identity.email),
    deps.clock.now()
  );
}

/**
 * Called only after verifying a fresh code with WorkOS. Sign-in links an
 * existing verified FOA account and starts a local, role-capped session.
 * Neither reading a cookie nor signing in may create an account. Throws
 * AccountSuspended when FOA has suspended it.
 */
export async function openLinkedWorkOSSession(
  deps: DbWithClock,
  identity: VerifiedWorkOSSession,
  requestedEmail: string,
  meta: RequestMeta
): Promise<LinkedSession | null> {
  const address = normaliseEmailAddress(identity.email);
  if (address !== normaliseEmailAddress(requestedEmail)) return null;
  return deps.db.transaction(async (tx) => {
    await lockWorkOSIdentity(tx, identity.providerUserId);
    return linkWorkOSSession(tx, identity, address, deps.clock.now(), meta);
  });
}

async function linkWorkOSSession(
  tx: AppDb,
  identity: VerifiedWorkOSSession,
  address: string,
  now: Date,
  meta: RequestMeta
): Promise<LinkedSession | null> {
  const [account] = await tx
    .select({ id: user.id, workosUserId: user.workosUserId })
    .from(user)
    .where(and(eq(user.email, address), eq(user.emailVerified, true)))
    .for("update");
  if (
    !account ||
    (account.workosUserId &&
      account.workosUserId !== identity.providerUserId) ||
    (identity.externalId && identity.externalId !== account.id)
  ) {
    return null;
  }
  if (!account.workosUserId) {
    if (
      (await workosDeletionRecorded(tx, identity.providerUserId)) ||
      (await erasedAccountIsRetained(tx, account.id))
    )
      return null;
    const [alreadyLinked] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.workosUserId, identity.providerUserId));
    if (alreadyLinked) return null;
  }
  if (await isSuspended(tx, account.id)) throw new AccountSuspended();

  const limitedExpiry = await cappedSessionExpiry(tx, {
    userId: account.id,
    createdAt: now,
    expiresAt: new Date(
      now.getTime() + SECOND_FACTOR_SETTINGS.sessionLifetimes.memberMs
    ),
  });
  const [created] = await tx
    .insert(session)
    .values({
      id: uuidv7(now),
      userId: account.id,
      // Required by the pre-cutover schema. Never issued to a browser.
      token: randomBytes(32).toString("hex"),
      workosSessionId: identity.providerSessionId,
      expiresAt: limitedExpiry,
      ipAddress: sessionNetworkAddress(meta.ip),
      userAgent: meta.userAgent || null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: session.workosSessionId })
    .returning({ sessionId: session.id });
  if (!created) return lookupLinkedSession(tx, identity, address, now);

  if (!account.workosUserId) {
    await tx
      .update(user)
      .set({ workosUserId: identity.providerUserId, updatedAt: now })
      .where(eq(user.id, account.id));
  }
  return {
    userId: account.id,
    sessionId: created.sessionId,
    expiresAt: limitedExpiry,
  };
}

class SignUpLinkRefused extends Error {}

/** Sign-up: account, consent, welcome, link and session commit together. */
export async function registerLinkedWorkOSAccount(
  ctx: Pick<UseCaseContext, "db" | "clock" | "actor" | "appEnv" | "blindIndex">,
  identity: VerifiedWorkOSSession,
  {
    hasNativeInvitation,
    ...input
  }: NewAccount & { hasNativeInvitation: boolean },
  meta: RequestMeta
) {
  const address = normaliseEmailAddress(identity.email);
  if (address !== normaliseEmailAddress(input.email)) return null;
  try {
    return await ctx.db.transaction(async (tx) => {
      await lockWorkOSIdentity(tx, identity.providerUserId);
      if (await workosDeletionRecorded(tx, identity.providerUserId))
        return null;
      const allowed = await isSignupAllowed(tx, address, {
        appEnv: ctx.appEnv,
        blindIndex: ctx.blindIndex,
        now: ctx.clock.now(),
        hasNativeInvitation,
        forAccountCreation: true,
      });
      if (!allowed) return null;
      const account = await createAccount(tx, ctx, {
        ...input,
        email: address,
      });
      const linked = await linkWorkOSSession(
        tx,
        identity,
        address,
        ctx.clock.now(),
        meta
      );
      if (!linked) throw new SignUpLinkRefused();
      return {
        ...linked,
        createdAccount: account.created,
        ...(account.created && account.messagesConsent
          ? { messagesConsent: account.messagesConsent }
          : {}),
      };
    });
  } catch (error) {
    if (error instanceof SignUpLinkRefused) return null;
    throw error;
  }
}
