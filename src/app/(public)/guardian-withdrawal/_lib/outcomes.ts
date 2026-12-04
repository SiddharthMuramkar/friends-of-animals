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

/** Anything the code request, code check or withdrawal refused. */
export type Refusal =
  | Extract<RequestGuardianWithdrawalCodeResult, { ok: false }>
  | Extract<VerifyGuardianWithdrawalCodeResult, { ok: false }>
  | Extract<WithdrawAsGuardianResult, { ok: false }>;

/**
 * What a malformed field tells the guardian. The page fills the hidden
 * fields itself, so one malformed there means the page is stale.
 */
const INVALID_FIELD = {
  email: "invalid_email",
  code: "invalid_code",
  humanCheck: "human_check_failed",
  sessionToken: "not_verified",
  childId: "not_found",
  purpose: "not_found",
} as const;

/** What to say for a refusal, or for "failed" when a use case threw. */
export function refusalMessage(refusal: Refusal | "failed"): string {
  if (refusal === "failed") return t("errors.failed");
  switch (refusal.error) {
    case "rate_limited":
      return t("errors.rate_limited", {
        retryTime: format.dateTime(refusal.retryAfter, "longDateTime"),
      });
    case "wrong_code":
      return t("errors.wrong_code", { attemptsLeft: refusal.attemptsLeft });
    case "invalid_input": {
      const field = refusal.fields.find((name) => name in INVALID_FIELD);
      return field
        ? t(`errors.${INVALID_FIELD[field as keyof typeof INVALID_FIELD]}`)
        : t("errors.failed");
    }
    default:
      return t(`errors.${refusal.error}`);
  }
}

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
  // Refused before the check, or rolled back with it: still unspent.
  const keepsProof =
    result !== "failed" &&
    (result.error === "rate_limited" ||
      (result.error === "invalid_input" &&
        !result.fields.includes("humanCheck")));
  return {
    step: previous,
    email,
    error: true,
    message: refusalMessage(result),
    keepsProof,
  };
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
