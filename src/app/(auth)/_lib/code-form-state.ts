// The email code form's state, from the identity use cases' results.
import type {
  RequestEmailCodeResult,
  VerifyEmailCodeResult,
} from "@/server/identity";

/** How the code travels; the use cases name the contact field after it. */
export type CodeChannel = "email";

export type CodeFormAlert =
  | "rate_limited"
  | "code_expired"
  | "too_many_attempts"
  | "wrong_codes"
  | "human_check_failed"
  | "blocked"
  | "email_challenge"
  | "sms_challenge"
  | "account_suspended"
  | "no_account"
  | "email_disabled"
  | "failed";

/** Problems the visitor can't fix here, so the message says to write to us. */
export const NEEDS_US: readonly string[] = [
  "blocked",
  "email_challenge",
  "sms_challenge",
  "account_suspended",
];

export type CodeFormField = "contact" | "name" | "code";

export type CodeFormState = {
  step: "contact" | "code";
  /** The email address, as typed. */
  contact: string;
  name: string;
  /**
   * Sign-up by email only: the messages consent document whose box was
   * ticked, so the code step can send it on. Absent when the box wasn't
   * ticked.
   */
  messagesConsent?: string;
  /** A code was just sent to `contact`. */
  sent?: boolean;
  /** A problem for the whole form. */
  alert?: CodeFormAlert;
  retryAfterMinutes?: number;
  /** Fields to mark invalid; each has its own message. */
  fieldErrors?: Partial<Record<CodeFormField, true>>;
};

export const START: CodeFormState = { step: "contact", contact: "", name: "" };

/** The state plus its words, translated by the action on the server. */
export type CodeFormView = CodeFormState & {
  text: {
    alert?: string;
    sent?: string;
    codeHint?: string;
    errors: Partial<Record<CodeFormField, string>>;
  };
};

export const START_VIEW: CodeFormView = { ...START, text: { errors: {} } };

type Entered = { contact: string; name: string; messagesConsent?: string };
type Step = CodeFormState["step"];

function fieldErrors(
  channel: CodeChannel,
  fields: string[]
): CodeFormState["fieldErrors"] {
  const names: Record<CodeFormField, string> = {
    contact: channel,
    name: "name",
    code: "code",
  };
  return Object.fromEntries(
    (Object.keys(names) as CodeFormField[])
      .filter((field) => fields.includes(names[field]))
      .map((field) => [field, true])
  );
}

/**
 * After asking for a code, from the first step or ("Send a new code") from
 * the code step. A refused new code keeps the code step: the last code
 * still works. Fields to fix, a number from another country and SMS
 * switched off go back to the first step.
 */
export function afterRequest(
  channel: CodeChannel,
  result: RequestEmailCodeResult,
  entered: Entered,
  from: Step = "contact"
): CodeFormState {
  if (result.ok) return { step: "code", ...entered, sent: true };
  switch (result.error) {
    case "invalid_input":
      return {
        step: "contact",
        ...entered,
        fieldErrors: fieldErrors(channel, result.fields),
      };
    case "rate_limited":
      return {
        step: from,
        ...entered,
        alert: "rate_limited",
        retryAfterMinutes: Math.ceil(result.retryAfterSeconds / 60),
      };
    case "provider_unavailable":
      return afterFailure(from, entered);
    case "email_disabled":
      return { step: "contact", ...entered, alert: result.error };
    default:
      return { step: from, ...entered, alert: result.error };
  }
}

/** When a use case fails outright: stay where the form was, and say so. */
export function afterFailure(from: Step, entered: Entered): CodeFormState {
  return { step: from, ...entered, alert: "failed" };
}

/** For a failed verification; success redirects instead. */
export function afterVerify(
  channel: CodeChannel,
  result: Exclude<VerifyEmailCodeResult, { ok: true }>,
  previous: CodeFormState
): CodeFormState {
  const { contact, name, messagesConsent } = previous;
  const entered = {
    contact,
    name,
    ...(messagesConsent ? { messagesConsent } : {}),
  };
  switch (result.error) {
    case "invalid_input":
      return {
        step: "code",
        ...entered,
        fieldErrors: fieldErrors(channel, result.fields),
      };
    case "code_invalid":
      return { step: "code", ...entered, fieldErrors: { code: true } };
    case "email_disabled":
      return { step: "contact", ...entered, alert: result.error };
    case "provider_unavailable":
      return afterFailure("code", entered);
    case "rate_limited":
      return {
        step: "code",
        ...entered,
        alert: "wrong_codes",
        retryAfterMinutes: Math.ceil(result.retryAfterSeconds / 60),
      };
    default:
      return { step: "code", ...entered, alert: result.error };
  }
}

/**
 * How long a rate-limited visitor waits, as the alert says it: in minutes,
 * or in hours when the day's limit means a long wait. Unknown means one
 * 15-minute window.
 */
export function waitFor(
  minutes: number | undefined
): { minutes: number } | { hours: number } {
  const wait = minutes ?? 15;
  return wait > 60 ? { hours: Math.ceil(wait / 60) } : { minutes: wait };
}
