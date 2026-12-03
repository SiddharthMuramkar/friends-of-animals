// Which email adapter an environment uses. Shared by the app
// (src/server/deps.ts) and the Worker (src/worker), so both send the
// same way.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import type { Env } from "../../env.schema";
import type { DbWithClock } from "../db/app-db";
import { unconfiguredEmailSender, type EmailSender } from "./email";
import { captureEmailSender } from "./email-capture";
import { sesEmailSender, type SesConfig, type SesTransport } from "./email-ses";

/** SES's variables (src/env.schema.ts), any of them unset. */
export type SesVariables = {
  SES_REGION?: string | undefined;
  SES_ACCESS_KEY_ID?: string | undefined;
  SES_SECRET_ACCESS_KEY?: string | undefined;
  SES_FROM?: string | undefined;
  SES_CONFIGURATION_SET?: string | undefined;
  SES_PRODUCTION_ACCESS?: boolean | undefined;
};

/** FOA's SES region, as in the env schema's default. */
const DEFAULT_SES_REGION = "ap-south-1";

/**
 * The SES adapter's production config. All sends require the runtime
 * credentials, sender, event publishing configuration set and owner approval.
 */
function sesConfigOf(env: SesVariables): SesConfig | null {
  const {
    SES_ACCESS_KEY_ID,
    SES_SECRET_ACCESS_KEY,
    SES_FROM,
    SES_CONFIGURATION_SET,
    SES_PRODUCTION_ACCESS,
  } = env;
  if (
    !SES_ACCESS_KEY_ID ||
    !SES_SECRET_ACCESS_KEY?.trim() ||
    !SES_FROM ||
    !SES_CONFIGURATION_SET ||
    SES_PRODUCTION_ACCESS !== true
  ) {
    return null;
  }
  return {
    region: env.SES_REGION ?? DEFAULT_SES_REGION,
    accessKeyId: SES_ACCESS_KEY_ID,
    secretAccessKey: SES_SECRET_ACCESS_KEY,
    from: SES_FROM,
    configurationSet: SES_CONFIGURATION_SET,
  };
}

type EmailSelection =
  | { kind: "capture" }
  | { kind: "ses"; config: SesConfig }
  | { kind: "unconfigured" };

/** One selection rule for both the website and the Worker. */
function selectEmailSender(
  appEnv: Env["APP_ENV"],
  env: SesVariables
): EmailSelection {
  if (appEnv !== "production") return { kind: "capture" };
  const config = sesConfigOf(env);
  return config ? { kind: "ses", config } : { kind: "unconfigured" };
}

/** Whether email can be sent here, including Capture on local/CI runs. */
export function emailSenderReady(
  appEnv: Env["APP_ENV"],
  env: SesVariables
): boolean {
  return selectEmailSender(appEnv, env).kind !== "unconfigured";
}

/** Local/CI always captures; production never captures. Only a complete,
 * owner-approved sender can send production email. The transport is for tests.
 */
export function emailSenderFor(
  appEnv: Env["APP_ENV"],
  deps: DbWithClock,
  ses: SesVariables,
  transport?: SesTransport
): EmailSender {
  const selected = selectEmailSender(appEnv, ses);
  switch (selected.kind) {
    case "capture":
      return captureEmailSender(deps);
    case "ses":
      return sesEmailSender(selected.config, transport);
    case "unconfigured":
      return unconfiguredEmailSender;
  }
}
