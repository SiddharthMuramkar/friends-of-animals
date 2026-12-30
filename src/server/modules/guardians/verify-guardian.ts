// The guardian's one-time code:
//
//   startGuardianVerification()            → a fresh code to the member's
//                                            own verified email, sent
//                                            straight through the email
//                                            port, not the outbox (
//                                            ruling for codes)
//   confirmGuardianVerification({ code })  → verified now, by email code,
//                                            with the global guardian role
//
// Code requests count against the sign-in limits for that address
// (src/server/identity/rate-limit.ts), and a code survives five wrong
// guesses, as sign-in codes do. The verification is separate from signing
// in, so the record shows the moment the declaration was confirmed.

import { eq } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { z } from "zod";

import guardianMessages from "../../../../messages/en-IN/guardian.json";
import { authorize } from "../../access/can";
import { grantGlobalRole } from "../../access/flow-grant";
import { recordAudit } from "../../audit/record";
import { guardian, user } from "../../db/schema";
import { signedInUser } from "../../identity/account";
import { takeCodeAllowance } from "../../identity/rate-limit";
import type { EmailMessage } from "../../ports/email";
import type { UseCaseContext } from "../../use-cases";
import { maskIdentifier } from "../institutions/domain/mask-identifier";
import { verifiedEmailOf } from "./account-contact";
import { guardianFlowsActive } from "./availability";
import { guardianOfUser } from "./guardian-record";
import {
  checkGuardianCode,
  issueGuardianCode,
  GUARDIAN_CODE,
} from "./verification-code";

type NotReady = {
  ok: false;
  error: "unavailable" | "not_registered" | "already_verified";
};

export type StartGuardianVerificationResult =
  | { ok: true; sentTo: string; expiresAt: Date }
  | NotReady
  | { ok: false; error: "no_verified_email" | "email_unavailable" }
  | { ok: false; error: "rate_limited"; retryAfterSeconds: number };

export type ConfirmGuardianVerificationResult =
  | { ok: true }
  | NotReady
  | {
      ok: false;
      error: "code_invalid" | "code_expired" | "too_many_attempts";
    };

const confirmInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

const t = createTranslator({
  locale: "en-IN",
  messages: guardianMessages,
  namespace: "guardian.codeEmail",
});

function codeEmail(to: string, code: string): EmailMessage {
  return {
    to,
    subject: t("subject"),
    text: t("text", { code, minutes: GUARDIAN_CODE.lifetimeMinutes }),
  };
}

export async function startGuardianVerification(
  ctx: UseCaseContext
): Promise<StartGuardianVerificationResult> {
  await authorize(ctx, "guardian.register");
  if (!(await guardianFlowsActive(ctx.db, ctx.appEnv))) {
    return { ok: false, error: "unavailable" };
  }
  const actor = signedInUser(ctx);
  const record = await guardianOfUser(ctx.db, actor.userId);
  if (!record) return { ok: false, error: "not_registered" };
  if (record.verifiedAt) return { ok: false, error: "already_verified" };
  const email = await verifiedEmailOf(ctx.db, actor.userId);
  if (email === null) return { ok: false, error: "no_verified_email" };
  if (!ctx.emailReady) return { ok: false, error: "email_unavailable" };

  const allowance = await takeCodeAllowance(ctx.db, {
    to: { channel: "email", key: email },
    ip: actor.meta.ip,
    now: ctx.clock.now(),
    secret: ctx.auth.secret,
    limits: ctx.codeRequestLimits,
    purpose: "guardian",
  });
  if (!allowance.ok) {
    return {
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: allowance.retryAfterSeconds,
    };
  }
  const { code, expiresAt } = await issueGuardianCode(ctx, record.id);
  // A failed send rejects, so the guardian is told; the stored code was
  // never seen, and expires.
  await ctx.email.send(codeEmail(email, code), {
    templateKey: "guardian.verification_code",
  });
  return { ok: true, sentTo: maskIdentifier("email", email), expiresAt };
}

export async function confirmGuardianVerification(
  ctx: UseCaseContext,
  input: { code: string }
): Promise<ConfirmGuardianVerificationResult> {
  const { role: actorRole } = await authorize(ctx, "guardian.register");
  if (!(await guardianFlowsActive(ctx.db, ctx.appEnv))) {
    return { ok: false, error: "unavailable" };
  }
  const { userId } = signedInUser(ctx);
  const parsed = confirmInput.safeParse(input);
  const now = ctx.clock.now();

  return ctx.db.transaction(
    async (tx): Promise<ConfirmGuardianVerificationResult> => {
      await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, userId))
        .for("no key update");
      if (!(await guardianFlowsActive(tx, ctx.appEnv, "share"))) {
        return { ok: false, error: "unavailable" };
      }
      const record = await guardianOfUser(tx, userId);
      if (!record) return { ok: false, error: "not_registered" };
      if (record.verifiedAt) return { ok: false, error: "already_verified" };
      // Anything that isn't six digits is a wrong guess like any other.
      const check = await checkGuardianCode(
        { ...ctx, db: tx },
        record.id,
        parsed.success ? parsed.data.code : "not-a-code"
      );
      if (check !== "ok") return { ok: false, error: check };

      await tx
        .update(guardian)
        .set({
          verifiedAt: now,
          verificationMethod: "email_otp",
          updatedAt: now,
        })
        .where(eq(guardian.id, record.id));
      await recordAudit(tx, ctx, {
        action: "guardian.verified",
        entity: { type: "guardian", id: record.id },
        before: { verifiedAt: null },
        after: { verifiedAt: now, verificationMethod: "email_otp" },
        actorRole,
      });
      await grantGlobalRole(tx, ctx, userId, "guardian");
      return { ok: true };
    }
  );
}
