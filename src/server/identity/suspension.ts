// Suspending an account, and lifting it.
//
//   suspendAccount({ userId, reason })   → super admin, after step-up
//   liftSuspension({ userId })           → super admin, after step-up
//   getAccountSuspension({ userId })     → a super or staff admin
//
// Suspending ends the person's sessions; then signing in refuses them and
// what they list is left out of public reads. Nothing here may touch
// `account_suspension` while `accounts.suspensionEnabled` is off: a
// deployment goes live before its migration runs.
//
// Loads under plain Node: relative imports only.

import { and, eq, isNull, notExists, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import { authorize } from "../access/can";
import { recordAudit } from "../audit/record";
import type { AppDb } from "../db/app-db";
import { accountSuspension, user } from "../db/schema";
import { uuidv7 } from "../ids";
import { invalidInput, type InvalidInput } from "../input";
import {
  lockLiveSession,
  lockUsers,
  signedInUser,
} from "../modules/second-factor/session-factor";
import { readSetting } from "../modules/settings/read";
import type { UseCaseContext } from "../use-cases";
import { endSessions } from "./session-mutations";
import { SUSPENSION_KEY, SUSPENSION_REASON } from "./suspension-fields";

export const SUSPENSION_REASON_MAX = 1000;

const suspendInput = z.object({
  userId: z.uuid(),
  reason: z.string().trim().min(1).max(SUSPENSION_REASON_MAX),
});
const targetInput = suspendInput.pick({ userId: true });

const suspensionOn = (db: AppDb) => readSetting(db, SUSPENSION_KEY);

/** `userId`'s suspension that hasn't been lifted; at most one. */
const currentFor = (userId: string | AnyPgColumn) =>
  and(eq(accountSuspension.userId, userId), isNull(accountSuspension.liftedAt));

export async function isSuspended(
  db: AppDb,
  userId: string | null
): Promise<boolean> {
  if (userId === null || !(await suspensionOn(db))) return false;
  const [row] = await db
    .select({ id: accountSuspension.id })
    .from(accountSuspension)
    .where(currentFor(userId));
  return row !== undefined;
}

/**
 * A condition that leaves out rows whose `owner` is suspended, or undefined
 * while suspending is off (`and()` skips it).
 */
export async function ownerNotSuspended(
  db: AppDb,
  owner: AnyPgColumn
): Promise<SQL | undefined> {
  if (!(await suspensionOn(db))) return undefined;
  return notExists(
    db
      .select({ one: sql`1` })
      .from(accountSuspension)
      .where(currentFor(owner))
  );
}

/**
 * For when suspending is switched on again: suspended people could sign in
 * while it was off.
 */
export async function endSuspendedSessions(
  tx: AppDb,
  clock: UseCaseContext["clock"]
): Promise<void> {
  const rows = await tx
    .select({ userId: accountSuspension.userId })
    .from(accountSuspension)
    .where(isNull(accountSuspension.liftedAt));
  const userIds = rows.map(({ userId }) => userId);
  // Signing in locks the same rows: one under way finishes first and ends
  // here, and a later one waits and finds suspending on.
  await lockUsers(tx, userIds);
  await endSessions(tx, clock, { userIds });
}

const NOT_OPEN = { ok: false, error: "suspension_off" } as const;

export type SuspendAccountResult =
  | { ok: true }
  | InvalidInput
  | {
      ok: false;
      error:
        | "suspension_off"
        | "not_found"
        | "cannot_suspend_self"
        | "already_suspended";
    };

/**
 * Nobody can suspend themselves, so the last super admin can't be
 * suspended: whoever is asking is a super admin who stays.
 */
export async function suspendAccount(
  ctx: UseCaseContext,
  input: { userId: string; reason: string }
): Promise<SuspendAccountResult> {
  await authorize(ctx, "account.suspend");
  if (!(await suspensionOn(ctx.db))) return NOT_OPEN;
  const parsed = suspendInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { reason } = parsed.data;
  const userId = parsed.data.userId.toLowerCase();
  const actor = signedInUser(ctx.actor);
  if (userId === actor.userId) {
    return { ok: false, error: "cannot_suspend_self" };
  }

  return ctx.db.transaction(async (tx) => {
    // Signing in locks the same row, so it finishes first and its session
    // ends here, or waits and finds the suspension.
    const found = await lockUsers(tx, [actor.userId, userId]);
    await lockLiveSession(tx, actor, ctx.clock);
    const { role } = await authorize({ ...ctx, db: tx }, "account.suspend");
    if (!found.has(userId)) return { ok: false, error: "not_found" } as const;

    const now = ctx.clock.now();
    const [created] = await tx
      .insert(accountSuspension)
      .values({
        id: uuidv7(now),
        userId,
        reasonCiphertext: ctx.cipher.encrypt(SUSPENSION_REASON, reason),
        suspendedAt: now,
        suspendedByUserId: actor.userId,
      })
      .onConflictDoNothing()
      .returning({ id: accountSuspension.id });
    if (!created) return { ok: false, error: "already_suspended" } as const;
    await endSessions(tx, ctx.clock, { userIds: [userId] });
    await recordAudit(tx, ctx, {
      action: "account.suspended",
      entity: { type: "user", id: userId },
      before: null,
      after: { suspensionId: created.id },
      actorRole: role,
    });
    return { ok: true } as const;
  });
}

export type LiftSuspensionResult =
  | { ok: true }
  | InvalidInput
  | { ok: false; error: "suspension_off" | "not_suspended" };

/** Lets the person sign in again, and shows what they list. */
export async function liftSuspension(
  ctx: UseCaseContext,
  input: { userId: string }
): Promise<LiftSuspensionResult> {
  await authorize(ctx, "account.suspend");
  if (!(await suspensionOn(ctx.db))) return NOT_OPEN;
  const parsed = targetInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { userId } = parsed.data;
  const actor = signedInUser(ctx.actor);

  return ctx.db.transaction(async (tx) => {
    await lockUsers(tx, [actor.userId, userId]);
    await lockLiveSession(tx, actor, ctx.clock);
    const { role } = await authorize({ ...ctx, db: tx }, "account.suspend");
    const [lifted] = await tx
      .update(accountSuspension)
      .set({ liftedAt: ctx.clock.now(), liftedByUserId: actor.userId })
      .where(currentFor(userId))
      .returning({ id: accountSuspension.id });
    if (!lifted) return { ok: false, error: "not_suspended" } as const;
    await recordAudit(tx, ctx, {
      action: "account.suspension_lifted",
      entity: { type: "user", id: userId },
      before: { suspensionId: lifted.id },
      after: null,
      actorRole: role,
    });
    return { ok: true } as const;
  });
}

export type AccountSuspensionView = {
  /** Suspending is switched on. */
  open: boolean;
  current: {
    reason: string;
    suspendedAt: Date;
    /** Null once that account is deleted. */
    suspendedBy: string | null;
  } | null;
};

/** The suspension `userId` is under, for the staff screen. */
export async function getAccountSuspension(
  ctx: UseCaseContext,
  input: { userId: string }
): Promise<AccountSuspensionView> {
  await authorize(ctx, "account.suspension.view");
  if (!(await suspensionOn(ctx.db))) return { open: false, current: null };
  const parsed = targetInput.safeParse(input);
  if (!parsed.success) return { open: true, current: null };
  const [row] = await ctx.db
    .select({
      reason: accountSuspension.reasonCiphertext,
      suspendedAt: accountSuspension.suspendedAt,
      suspendedBy: user.name,
    })
    .from(accountSuspension)
    .leftJoin(user, eq(user.id, accountSuspension.suspendedByUserId))
    .where(currentFor(parsed.data.userId));
  return {
    open: true,
    current: row
      ? { ...row, reason: ctx.cipher.decrypt(SUSPENSION_REASON, row.reason) }
      : null,
  };
}
