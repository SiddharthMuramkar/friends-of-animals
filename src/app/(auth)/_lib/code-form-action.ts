// The email sign-up and sign-in flow: send/check a code and turn the
// result into the translated form state.
import "server-only";

import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { signInNext } from "@/lib/sign-in-next";
import { APP_ROUTES } from "@/lib/app-routes";
import type { Actor } from "@/server/actor";
import { currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import type {
  RequestEmailCodeResult,
  VerifyEmailCodeResult,
} from "@/server/identity";
import { CODE_REQUEST_LIMITS, SIGN_IN_CODE } from "@/server/identity/settings";
import type { HumanCheckProof } from "@/server/ports/human-check";

import {
  afterFailure,
  afterRequest,
  afterVerify,
  START,
  waitFor,
  type CodeChannel,
  type CodeFormState,
  type CodeFormView,
} from "./code-form-state";

/**
 * What the visitor sent: the contact, and their name to sign up. Sign-up's
 * optional messages consent box sends the id of the document it
 * showed, only when ticked; only the email form has that box.
 */
export type Entered = {
  intent: "sign-up" | "sign-in";
  contact: string;
  name: string;
  messagesConsent?: string;
};

export type CodeFormChannel = {
  /** Also the name of the form's contact field. */
  channel: CodeChannel;
  messages: "auth.form";
  /** Names the form in the server log. */
  label: string;
  request: (
    actor: Actor,
    entered: Entered,
    /** Absent when the browser sent none: without JavaScript, say. */
    humanCheck: HumanCheckProof | undefined
  ) => Promise<RequestEmailCodeResult>;
  verify: (
    actor: Actor,
    entered: Entered,
    code: string
  ) => Promise<VerifyEmailCodeResult>;
  /** The contact as the form's messages show it. */
  shown: (contact: string) => string;
};

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function humanCheckFrom(formData: FormData): HumanCheckProof | undefined {
  const token = field(formData, "humanCheckToken");
  const nonce = Number(field(formData, "humanCheckNonce"));
  return token && Number.isSafeInteger(nonce) && nonce >= 0
    ? { token, nonce }
    : undefined;
}

/** The state plus its words, translated here on the server. */
export async function withText(
  {
    channel,
    messages,
    shown,
  }: Pick<CodeFormChannel, "channel" | "messages" | "shown">,
  state: CodeFormState,
  intent: Entered["intent"]
): Promise<CodeFormView> {
  const t = await getTranslations(messages);
  const errors: CodeFormView["text"]["errors"] = {};
  if (state.fieldErrors?.contact) errors.contact = t(`${channel}.error`);
  if (state.fieldErrors?.name) errors.name = t("name.error");
  if (state.fieldErrors?.code) errors.code = t("code.error");
  let alert: string | undefined;
  if (state.alert === "rate_limited") {
    const wait = waitFor(state.retryAfterMinutes);
    alert =
      "hours" in wait
        ? t("alerts.rate_limited_hours", wait)
        : t("alerts.rate_limited", wait);
  } else if (state.alert === "wrong_codes") {
    alert = t("alerts.wrong_codes", {
      minutes: state.retryAfterMinutes ?? CODE_REQUEST_LIMITS.windowMinutes,
    });
  } else if (state.alert) {
    alert = t(`alerts.${state.alert}`);
  }
  const contact = shown(state.contact);
  const signUp = intent === "sign-up";
  return {
    ...state,
    text: {
      alert,
      sent: state.sent
        ? t(signUp ? "signUpSent" : "sent", { contact })
        : undefined,
      codeHint:
        state.step === "code"
          ? signUp
            ? t("code.signUpHint", {
                minutes: SIGN_IN_CODE.lifetimeMinutes,
              })
            : state.sent
              ? t("code.sentHint", {
                  minutes: SIGN_IN_CODE.lifetimeMinutes,
                })
              : t("code.hint", {
                  contact,
                  minutes: SIGN_IN_CODE.lifetimeMinutes,
                })
          : undefined,
      errors,
    },
  };
}

/**
 * One step of a code form. `step` (from the pressed button) says what to
 * do: send a code, check the code, or start again. Signed in, the visitor
 * goes to their dashboard, or to their consents when the messages consent
 * box was ticked on a version that is no longer the current one.
 */
export async function runCodeForm(
  channel: CodeFormChannel,
  formData: FormData
): Promise<CodeFormView> {
  const intent =
    field(formData, "intent") === "sign-up" ? "sign-up" : "sign-in";
  const messagesConsent =
    intent === "sign-up" ? field(formData, "messagesConsent") : "";
  const typed = {
    contact: field(formData, channel.channel),
    name: field(formData, "name"),
    ...(messagesConsent ? { messagesConsent } : {}),
  };
  const entered: Entered = { intent, ...typed };
  const step = field(formData, "step");
  // The step the form was showing; "Send a new code" asks for a code from
  // the code step.
  const from = field(formData, "from") === "code" ? "code" : "contact";

  const actor = await currentActor();
  const next = signInNext(field(formData, "next"));
  if (actor.kind !== "visitor") redirect(next ?? APP_ROUTES.dashboard);
  if (step === "restart") {
    return withText(channel, { ...START, name: entered.name }, intent);
  }

  let consentNotRecorded = false;
  try {
    if (step === "code") {
      const code = field(formData, "code");
      const result = await channel.verify(actor, entered, code);
      if (!result.ok) {
        return withText(
          channel,
          afterVerify(channel.channel, result, { step: "code", ...typed }),
          intent
        );
      }
      // The box was ticked, but staff published a new version meanwhile:
      // the account exists, and the consents page shows the new text.
      const consent =
        "messagesConsent" in result ? result.messagesConsent : undefined;
      consentNotRecorded = consent !== undefined && consent !== "given";
    } else {
      const result = await channel.request(
        actor,
        entered,
        humanCheckFrom(formData)
      );
      return withText(
        channel,
        afterRequest(channel.channel, result, typed, from),
        intent
      );
    }
  } catch (error) {
    // Only the error's class and Postgres code: its message can hold the
    // address, the number or the code.
    console.error(
      `${channel.label}: the use case failed: ${errorSummaryForLogs(error)}`
    );
    return withText(
      channel,
      afterFailure(step === "code" ? "code" : from, typed),
      intent
    );
  }
  // Signed in: the session cookie is set. Outside the try, because
  // redirect() works by throwing.
  redirect(
    consentNotRecorded
      ? APP_ROUTES.accountConsents
      : (next ?? APP_ROUTES.dashboard)
  );
}
