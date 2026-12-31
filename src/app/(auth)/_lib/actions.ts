"use server";

import { as } from "@/server/app";

import { runCodeForm, type CodeFormChannel } from "./code-form-action";
import type { CodeFormView } from "./code-form-state";
import {
  clearRequestInvitation,
  readRequestInvitation,
} from "./invitation-cookie";

const EMAIL: CodeFormChannel = {
  channel: "email",
  messages: "auth.form",
  label: "Email code form",
  request: async (actor, { intent, contact: email, name }, humanCheck) => {
    const scope = as(actor);
    if (intent === "sign-in") {
      return scope.requestEmailCode({ intent, email, humanCheck });
    }
    const invitationToken = await readRequestInvitation();
    return scope.requestEmailCode({
      intent,
      email,
      name,
      humanCheck,
      ...(invitationToken ? { invitationToken } : {}),
    });
  },
  // Sign-up also forwards any messages consent and a private invitation.
  verify: async (
    actor,
    { intent, contact: email, name, messagesConsent },
    code
  ) => {
    const scope = as(actor);
    if (intent === "sign-in")
      return scope.verifyEmailCode({ intent, email, code });
    const invitationToken = await readRequestInvitation();
    const result = await scope.verifyEmailCode({
      intent,
      email,
      name,
      code,
      messagesConsent,
      invitationToken,
    });
    if (result.ok && invitationToken) await clearRequestInvitation();
    return result;
  },
  shown: (email) => email,
};

/** Send or verify an emailed code via the server-only form action. */
export async function emailCodeAction(
  _previous: CodeFormView,
  formData: FormData
): Promise<CodeFormView> {
  return runCodeForm(EMAIL, formData);
}
