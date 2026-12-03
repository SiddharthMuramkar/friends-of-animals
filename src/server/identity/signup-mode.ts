import { z } from "zod";

import type { AppEnv } from "../../lib/site";

export const SIGNUP_MODE_KEY = "auth.signupMode" as const;
export const SIGNUP_MODES = ["closed", "listed", "open"] as const;
export const signupModeSchema = z.enum(SIGNUP_MODES);
export type SignupMode = z.infer<typeof signupModeSchema>;

export function defaultSignupMode(appEnv: AppEnv): SignupMode {
  return appEnv === "production" ? "listed" : "open";
}

/** A corrupt stored setting fails closed, even if this environment defaults open. */
export function signupMode(value: unknown, appEnv: AppEnv): SignupMode {
  return value === undefined
    ? defaultSignupMode(appEnv)
    : (signupModeSchema.safeParse(value).data ?? "closed");
}
