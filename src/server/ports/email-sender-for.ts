// Which email adapter an environment uses. Shared by the website
// (src/server/deps.ts) and the Worker (src/worker/deps.ts), so both follow
// the same rule. WorkOS auth email uses its own adapter.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import type { Env } from "../../env.schema";
import type { DbWithClock } from "../db/app-db";
import {
  EmailTemplateNotAllowedError,
  unconfiguredEmailSender,
  type EmailSender,
} from "./email";
import { captureEmailSender } from "./email-capture";
import { resendEmailSender } from "./email-resend";

/** Production's sender address, on the domain verified in Resend.*/
export const PRODUCTION_EMAIL_FROM =
  "Friends of Animals <receipts@friendsofanimals.dev>";

/**
 * The message templates production delivers: the donor's
 * one-time donation messages. Every other template stays refused until
 *  approves it.
 */
export const PRODUCTION_EMAIL_TEMPLATES: ReadonlySet<string> = new Set([
  "donation.thank_you",
  "donation.receipt_link",
  "donation.refunded",
  "donation.foreign_refunded",
]);

/** RESEND_API_KEY and RESEND_REPLY_TO; the env schema takes both or none. */
export type ResendSettings = {
  apiKey?: string | undefined;
  replyTo?: string | undefined;
};

/**
 * Whether this environment accepts FOA's general application email (a
 * code, a notice). Production does not: it delivers only the
 * PRODUCTION_EMAIL_TEMPLATES, so flows that need general email stay closed.
 */
export function emailSenderReady(appEnv: Env["APP_ENV"]): boolean {
  return appEnv !== "production";
}

/**
 * Local and ci capture every message and never call Resend. Production
 * sends the PRODUCTION_EMAIL_TEMPLATES through Resend when it is
 * configured and refuses everything else.
 */
export function emailSenderFor(
  appEnv: Env["APP_ENV"],
  deps: DbWithClock,
  resend: ResendSettings = {},
  fetchImpl: typeof fetch = fetch
): EmailSender {
  if (appEnv !== "production") return captureEmailSender(deps);
  const sender =
    resend.apiKey && resend.replyTo
      ? resendEmailSender(
          {
            apiKey: resend.apiKey,
            from: PRODUCTION_EMAIL_FROM,
            replyTo: resend.replyTo,
          },
          fetchImpl
        )
      : unconfiguredEmailSender;
  return {
    send(message, options) {
      if (!PRODUCTION_EMAIL_TEMPLATES.has(options?.templateKey ?? "")) {
        return Promise.reject(new EmailTemplateNotAllowedError());
      }
      return sender.send(message, options);
    },
  };
}
