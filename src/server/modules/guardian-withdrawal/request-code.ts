import { lt } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { z } from "zod";

import { formats, LOCALE } from "@/i18n/formats";
import { ipNetwork } from "@/lib/ip-network";

import deliveryWords from "../../../../messages/en-IN/guardianConsentDelivery.json";
import { guardianWithdrawalCode } from "../../db/schema";
import { invalidInput, type InvalidInput } from "../../input";
import { oneLineSubject } from "../../ports/email";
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
import { guardianAddress } from "./input";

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
  | { ok: false; error: "email_unavailable" | "human_check_failed" }
  | { ok: false; error: "rate_limited"; retryAfter: Date }
  | InvalidInput;

const requestInput = z.object({
  email: guardianAddress,
  // Absent until the island has solved it: a refusal, not bad input.
  humanCheck: z
    .object({
      token: z.string().max(200),
      nonce: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    })
    .optional(),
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
  const parsed = requestInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { email, humanCheck } = parsed.data;
  if (!humanCheck) return { ok: false, error: "human_check_failed" };
  const now = ctx.clock.now();
  const emailHash = guardianEmailHash(ctx.blindIndex, email);

  let code: string;
  let codeExpiresAt: Date;
  try {
    ({ code, codeExpiresAt } = await ctx.db.transaction(async (tx) => {
      const check = await ctx.humanCheck.redeem(tx, humanCheck, now);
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

      // No job sweeps this table: each request first deletes every
      // expired row, for any address, so one outlives its 10 or 15
      // minutes only until somebody next asks for a code.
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

  // Sent now, not through the outbox: a code is useful only while the guardian
  // waits, like a guardian's verification code. Production permits this only
  // once `RESEND_EMAIL_SCOPE` covers `"contests"` (checked above via
  // `ctx.emailReady` and enforced by `emailSenderFor`).
  try {
    await ctx.email.send(
      {
        to: email,
        subject: oneLineSubject(codeWords("subject")),
        text: codeWords("text", {
          code,
          expiresAt: codeExpiryFormat.format(codeExpiresAt),
        }),
      },
      { templateKey: "guardian_withdrawal.verification_code" }
    );
  } catch {
    // Providers can include the recipient in their error; say only what.
    ctx.errors.report(
      new Error("A guardian withdrawal code could not be delivered"),
      { where: "requestGuardianWithdrawalCode" }
    );
  }
  return { ok: true };
}
