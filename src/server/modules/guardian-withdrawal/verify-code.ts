import { and, eq, gt } from "drizzle-orm";

import { authorize } from "../../access/can";
import {
  createLinkToken,
  hashLinkToken,
  isWellFormedLinkToken,
} from "../../crypto/link-token";
import type { AppDb } from "../../db/app-db";
import { guardianWithdrawalCode } from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import { guardianEmailHash } from "../registration/student-profile";
import {
  decideVerify,
  SESSION_TTL_MS,
  withdrawalCodeMatches,
} from "./domain/code";
import { guardianAddress } from "./request-code";

export type VerifyGuardianWithdrawalCodeInput = { email: string; code: string };

export type VerifyGuardianWithdrawalCodeResult =
  | { ok: true; sessionToken: string; expiresAt: Date }
  | { ok: false; error: "no_code" | "code_expired" | "code_locked" }
  | { ok: false; error: "wrong_code"; attemptsLeft: number };

export async function verifyGuardianWithdrawalCode(
  ctx: UseCaseContext,
  input: VerifyGuardianWithdrawalCodeInput
): Promise<VerifyGuardianWithdrawalCodeResult> {
  await authorize(ctx, "guardian_withdrawal.verify");
  const email = guardianAddress(input?.email);
  if (!email) return { ok: false, error: "no_code" };
  const emailHash = guardianEmailHash(ctx.blindIndex, email);
  const now = ctx.clock.now();

  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(guardianWithdrawalCode)
      .where(eq(guardianWithdrawalCode.emailHash, emailHash))
      .for("update");
    const matches =
      row !== undefined &&
      withdrawalCodeMatches(
        ctx.auth.secret,
        emailHash,
        input.code,
        row.codeHash
      );
    const decision = decideVerify(row, now, matches);
    if (!decision.ok) {
      if (decision.reason === "wrong_code") {
        await tx
          .update(guardianWithdrawalCode)
          .set({ codeAttempts: row!.codeAttempts + 1, updatedAt: now })
          .where(eq(guardianWithdrawalCode.emailHash, emailHash));
        return {
          ok: false,
          error: "wrong_code",
          attemptsLeft: decision.attemptsLeft,
        };
      }
      return { ok: false, error: decision.reason };
    }
    // A right code is spent at once: it can't open a second session.
    const session = createLinkToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await tx
      .update(guardianWithdrawalCode)
      .set({
        codeHash: null,
        codeExpiresAt: null,
        codeAttempts: 0,
        sessionTokenHash: session.tokenHash,
        expiresAt,
        updatedAt: now,
      })
      .where(eq(guardianWithdrawalCode.emailHash, emailHash));
    return { ok: true, sessionToken: session.token, expiresAt };
  });
}

/** The verified session `sessionToken` names, while it lasts. */
export async function verifiedSession(
  db: AppDb,
  sessionToken: unknown,
  now: Date,
  lock?: "share"
) {
  if (typeof sessionToken !== "string" || !isWellFormedLinkToken(sessionToken))
    return null;
  const query = db
    .select({
      emailHash: guardianWithdrawalCode.emailHash,
      contactHash: guardianWithdrawalCode.contactHash,
      expiresAt: guardianWithdrawalCode.expiresAt,
    })
    .from(guardianWithdrawalCode)
    .where(
      and(
        eq(
          guardianWithdrawalCode.sessionTokenHash,
          hashLinkToken(sessionToken)
        ),
        gt(guardianWithdrawalCode.expiresAt, now)
      )
    );
  const [row] = lock ? await query.for(lock) : await query;
  return row ?? null;
}
