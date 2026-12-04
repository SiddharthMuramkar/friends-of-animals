// What the guardian withdrawal page shows (#408), from what its use cases
// answer. Kept apart from the Server Actions, so it is tested without a
// request. Every address gets the same answer to a code request: whether a
// child is recorded under it shows only after the code, to its inbox.

import { createFormatter, createTranslator } from "next-intl";

import { formats, LOCALE, TIME_ZONE } from "@/i18n/formats";
import { messages } from "@/i18n/messages";
import type { UseCases } from "@/server/app";
import type { RequestGuardianWithdrawalCodeResult } from "@/server/modules/guardian-withdrawal/request-code";
import type { VerifyGuardianWithdrawalCodeResult } from "@/server/modules/guardian-withdrawal/verify-code";
import type {
  ViewGuardianWithdrawalResult,
  WithdrawAsGuardianResult,
} from "@/server/modules/guardian-withdrawal/withdraw";

const t = createTranslator({
  locale: LOCALE,
  timeZone: TIME_ZONE,
  formats,
  messages: { guardianConsent: messages.guardianConsent },
  namespace: "guardianConsent.withdrawal.online",
});
const format = createFormatter({
  locale: LOCALE,
  timeZone: TIME_ZONE,
  formats,
});

/** The code form island's state: which step, and what to say. */
export type RequestView = {
  step: "email" | "code";
  /** The address as entered: the code step sends it with the code. */
  email: string;
  message?: string;
  /** Whether `message` reports a problem. */
  error?: true;
  /** Whether the human-check proof sent is still unspent. */
  keepsProof: boolean;
};

/**
 * After a code request, or "failed" when it threw. A refusal keeps the
 * step the guardian was on, so a failed resend leaves the code field.
 */
export function requestView(
  result: RequestGuardianWithdrawalCodeResult | "failed",
  email: string,
  previous: RequestView["step"]
): RequestView {
  if (result !== "failed" && result.ok) {
    return {
      step: "code",
      email,
      message: t("codeSent", { email }),
      keepsProof: false,
    };
  }
  const error = result === "failed" ? "failed" : result.error;
  const message =
    result !== "failed" && result.error === "rate_limited"
      ? t("errors.rate_limited", {
          retryTime: format.dateTime(result.retryAfter, "longDateTime"),
        })
      : t(`errors.${error as Exclude<typeof error, "rate_limited">}`);
  return {
    step: previous,
    email,
    error: true,
    message,
    // Refused before the check, or rolled back with it: still unspent.
    keepsProof: error === "invalid_email" || error === "rate_limited",
  };
}

type VerifyFailure = Extract<VerifyGuardianWithdrawalCodeResult, { ok: false }>;

/** Why a code didn't open a session: "invalid_code" when it can't be one. */
export function verifyMessage(
  result: VerifyFailure | "invalid_code" | "failed"
): string {
  if (typeof result === "string") return t(`errors.${result}`);
  return result.error === "wrong_code"
    ? t("errors.wrong_code", { attemptsLeft: result.attemptsLeft })
    : t(`errors.${result.error}`);
}

type WithdrawError =
  | Extract<WithdrawAsGuardianResult, { ok: false }>["error"]
  | "failed";

export function withdrawMessage(error: WithdrawError): string {
  return t(`errors.${error}`);
}

export type VerifiedChild = Extract<
  ViewGuardianWithdrawalResult,
  { ok: true }
>["children"][number];

/** The page's step: FOA contact facts, the code form, or the children. */
export type GuardianWithdrawalState =
  | { step: "unavailable" }
  | { step: "request" }
  | { step: "verified"; children: VerifiedChild[]; expiresAt: Date };

export async function loadGuardianWithdrawal(
  app: Pick<UseCases, "guardianWithdrawalAvailable" | "viewGuardianWithdrawal">,
  sessionToken: string | undefined
): Promise<GuardianWithdrawalState> {
  if (!(await app.guardianWithdrawalAvailable()))
    return { step: "unavailable" };
  if (!sessionToken) return { step: "request" };
  const view = await app.viewGuardianWithdrawal({ sessionToken });
  if (!view.ok) return { step: "request" };
  return {
    step: "verified",
    children: view.children,
    expiresAt: view.expiresAt,
  };
}
