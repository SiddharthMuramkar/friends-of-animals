"use server";

import { cookies } from "next/headers";

import { env } from "@/env";
import { as } from "@/server/app";
import { DEVELOPMENT_AUTH_SECRET } from "@/server/identity/settings";
import {
  readWorkosInvitation,
  workosInvitationCookieName,
  workosInvitationCookieOptions,
} from "@/server/identity/workos-invitation-cookie";

import { runCodeForm, type CodeFormChannel } from "./code-form-action";
import type { CodeFormView } from "./code-form-state";

async function invitationFromRequest() {
  const config = env();
  const cookie = await cookies();
  return readWorkosInvitation(
    cookie.get(workosInvitationCookieName(config.APP_ENV))?.value,
    new Date(),
    config.BETTER_AUTH_SECRET ?? DEVELOPMENT_AUTH_SECRET
  );
}

async function clearInvitation() {
  const config = env();
  const cookie = await cookies();
  cookie.set(workosInvitationCookieName(config.APP_ENV), "", {
    ...workosInvitationCookieOptions(config.APP_ENV),
    maxAge: 0,
  });
}

const EMAIL: CodeFormChannel = {
  channel: "email",
  messages: "auth.form",
  label: "Email code form",
  request: async (actor, { intent, contact: email, name }) => {
    const scope = as(actor);
    if (intent === "sign-in") return scope.requestEmailCode({ intent, email });
    const invitationToken = await invitationFromRequest();
    return scope.requestEmailCode({
      intent,
      email,
      name,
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
    const invitationToken = await invitationFromRequest();
    const result = await scope.verifyEmailCode({
      intent,
      email,
      name,
      code,
      messagesConsent,
      invitationToken,
    });
    if (result.ok && invitationToken) await clearInvitation();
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
