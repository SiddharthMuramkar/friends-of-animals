import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { sessionNetworkAddress } from "@/lib/ip-network";

import type { RequestMeta } from "../actor";
import type { AppDb, DbWithClock } from "../db/app-db";
import { session, user } from "../db/schema";
import { uuidv7 } from "../ids";
import { SECOND_FACTOR_SETTINGS } from "../modules/second-factor/settings";
import { normaliseEmailAddress } from "../ports/email";
import type { UseCaseContext } from "../use-cases";
import { createAccount, type NewAccount } from "./create-account";
import { cappedSessionExpiry, isLiveSession } from "./session-lifetimes";
import { isSignupAllowed } from "./signup-eligibility";
import {
  erasedAccountIsRetained,
  lockWorkOSIdentity,
  workosDeletionRecorded,
} from "./workos-erasure-lock";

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
 * Called only after verifying a fresh code with WorkOS. Login links an
 * existing verified FOA account and starts a local, role-capped session.
 * Neither reading a cookie nor signing in may create an account.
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
