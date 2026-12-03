// Which email adapter an environment uses. Shared by the app
// (src/server/deps.ts) and the Worker (src/worker), so both send the
// same way.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import type { Env } from "../../env.schema";
import type { DbWithClock } from "../db/app-db";
import { unconfiguredEmailSender, type EmailSender } from "./email";
import { captureEmailSender } from "./email-capture";
import {
  resendConfigOf,
  resendEmailSender,
  type ResendConfig,
  type ResendVariables,
} from "./email-resend";

type EmailSelection =
  | { kind: "capture" }
  | { kind: "resend"; config: ResendConfig }
  | { kind: "unconfigured" };

/** One selection rule for both the website and the Worker. */
function selectEmailSender(
  appEnv: Env["APP_ENV"],
  env: ResendVariables
): EmailSelection {
  if (appEnv !== "production") return { kind: "capture" };
  const config = resendConfigOf(env);
  return config ? { kind: "resend", config } : { kind: "unconfigured" };
}

/** Whether email can be sent here, including Capture on local/CI runs. */
export function emailSenderReady(
  appEnv: Env["APP_ENV"],
  env: ResendVariables
): boolean {
  return selectEmailSender(appEnv, env).kind !== "unconfigured";
}

/** Local/CI always captures; production never captures. Only a complete,
 * owner-approved sender can send production email. The transport is for tests.
 */
export function emailSenderFor(
  appEnv: Env["APP_ENV"],
  deps: DbWithClock,
  env: ResendVariables,
  transport?: typeof fetch
): EmailSender {
  const selected = selectEmailSender(appEnv, env);
  switch (selected.kind) {
    case "capture":
      return captureEmailSender(deps);
    case "resend":
      return resendEmailSender(selected.config, transport);
    case "unconfigured":
      return unconfiguredEmailSender;
  }
}
