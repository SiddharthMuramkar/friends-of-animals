// Shared by the website and Worker. WorkOS auth email uses its own adapter.
import type { Env } from "../../env.schema";
import type { DbWithClock } from "../db/app-db";
import { unconfiguredEmailSender, type EmailSender } from "./email";
import { captureEmailSender } from "./email-capture";

/** Whether this environment can accept FOA application email. */
export function emailSenderReady(appEnv: Env["APP_ENV"]): boolean {
  return appEnv !== "production";
}

export function emailSenderFor(
  appEnv: Env["APP_ENV"],
  deps: DbWithClock
): EmailSender {
  return emailSenderReady(appEnv)
    ? captureEmailSender(deps)
    : unconfiguredEmailSender;
}
