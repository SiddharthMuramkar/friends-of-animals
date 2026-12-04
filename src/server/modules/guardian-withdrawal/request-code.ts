import { lt } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { z } from "zod";

import { formats, LOCALE } from "@/i18n/formats";
import { ipNetwork } from "@/lib/ip-network";

import deliveryWords from "../../../../messages/en-IN/guardianConsentDelivery.json";
import { guardianWithdrawalCode } from "../../db/schema";
import { normaliseEmailAddress, oneLineSubject } from "../../ports/email";
import type { UseCaseContext } from "../../use-cases";
import { createOneTimeCode } from "../consent-links/domain/one-time-code";
import { LINK_CONTACT } from "../consent-links/repository";
import {
  formKeyedHash,
  publicSender,
  takeFormAllowance,
  type HumanCheckProof,
} from "../public-forms";
import { guardianEmailHash } from "../registration/student-profile";
import { CODE_TTL_MS, hashWithdrawalCode } from "./domain/code";

/**
 * The code email's own template id. Production delivers only the
 * templates #388 approves, and this is not one of them yet.
 */
export const GUARDIAN_WITHDRAWAL_CODE_TEMPLATE = "guardian_withdrawal.code";

const HOUR_MS = 60 * 60 * 1000;
/** Codes per address, and per network, in an hour. */
export const CODES_PER_ADDRESS = 5;
export const CODES_PER_NETWORK = 10;

export type RequestGuardianWithdrawalCodeInput = {
  email: string;
  humanCheck?: HumanCheckProof;
};

export type RequestGuardianWithdrawalCodeResult =
  | { ok: true }
  | {
      ok: false;
      error: "email_unavailable" | "invalid_email" | "human_check_failed";
    }
  | { ok: false; error: "rate_limited"; retryAfter: Date };

const proofSchema = z.object({
  token: z.string().max(200),
  nonce: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

const codeWords = createTranslator({
  locale: LOCALE,
  messages: deliveryWords,
  namespace: "guardianConsentDelivery.withdrawalCode",
});
const codeExpiryFormat = new Intl.DateTimeFormat(LOCALE, {
  ...formats.dateTime.longDateTime,
  second: "2-digit",
});

/** Ends the transaction, rolling it back, with what to answer. */
class Answer extends Error {
  constructor(readonly result: RequestGuardianWithdrawalCodeResult) {
    super("answered early");
  }
}

/** A well-formed address, trimmed and lower-cased, or null. */
export function guardianAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = normaliseEmailAddress(raw);
  return email.length <= 254 && z.email().safeParse(email).success
    ? email
    : null;
}

/**
 * Sends a code to any well-formed address, whether or not a child is
 * recorded under it, and answers the same either way, even when sending
 * fails: only the inbox's owner learns, after the code, what it holds.
 */
export async function requestGuardianWithdrawalCode(
  ctx: UseCaseContext,
  input: RequestGuardianWithdrawalCodeInput
): Promise<RequestGuardianWithdrawalCodeResult> {
  const sender = await publicSender(ctx, "guardian_withdrawal.request_code");
  if (!ctx.emailReady) return { ok: false, error: "email_unavailable" };
  const email = guardianAddress(input?.email);
  if (!email) return { ok: false, error: "invalid_email" };
  const proof = proofSchema.safeParse(input?.humanCheck);
  if (!proof.success) return { ok: false, error: "human_check_failed" };
  const now = ctx.clock.now();
  const emailHash = guardianEmailHash(ctx.blindIndex, email);

  let code: string;
  let codeExpiresAt: Date;
  try {
    ({ code, codeExpiresAt } = await ctx.db.transaction(async (tx) => {
      const check = await ctx.humanCheck.redeem(tx, proof.data, now);
      if (!check.ok)
        throw new Answer({ ok: false, error: "human_check_failed" });
      const allowance = await takeFormAllowance(tx, {
        form: "guardian_withdrawal",
        rules: [
          {
            scope: "email",
            key: email,
            max: CODES_PER_ADDRESS,
            windowMs: HOUR_MS,
          },
          {
            scope: "ip",
            key: ipNetwork(sender.ip),
            max: CODES_PER_NETWORK,
            windowMs: HOUR_MS,
          },
        ],
        now,
        hash: formKeyedHash(ctx),
      });
      if (!allowance.ok) {
        throw new Answer({
          ok: false,
          error: "rate_limited",
          retryAfter: allowance.retryAfter,
        });
      }

      // Rows past their life go first: no job sweeps them.
      await tx
        .delete(guardianWithdrawalCode)
        .where(lt(guardianWithdrawalCode.expiresAt, now));
      const code = createOneTimeCode();
      const codeExpiresAt = new Date(now.getTime() + CODE_TTL_MS);
      // A new code replaces the last one, its tries and any session.
      const fresh = {
        codeHash: hashWithdrawalCode(ctx.auth.secret, emailHash, code),
        codeExpiresAt,
        codeAttempts: 0,
        sessionTokenHash: null,
        expiresAt: codeExpiresAt,
        updatedAt: now,
      };
      await tx
        .insert(guardianWithdrawalCode)
        .values({
          emailHash,
          contactHash: ctx.blindIndex.of(LINK_CONTACT, email),
          createdAt: now,
          ...fresh,
        })
        .onConflictDoUpdate({
          target: guardianWithdrawalCode.emailHash,
          set: fresh,
        });
      return { code, codeExpiresAt };
    }));
  } catch (error) {
    if (error instanceof Answer) return error.result;
    throw error;
  }

  try {
    await ctx.email.send({
      to: email,
      subject: oneLineSubject(codeWords("subject")),
      text: codeWords("text", {
        code,
        expiresAt: codeExpiryFormat.format(codeExpiresAt),
      }),
    });
  } catch {
    // Providers can include the recipient in their error; say only what.
    ctx.errors.report(
      new Error("A guardian withdrawal code could not be delivered"),
      { where: "requestGuardianWithdrawalCode" }
    );
  }
  return { ok: true };
}
