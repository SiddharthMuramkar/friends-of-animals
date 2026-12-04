import { ROUTES } from "@/lib/routes";
import { appEnv } from "@/lib/site";

/**
 * The verified withdrawal session (#408): kept from scripts, sent only to
 * this page, and set to end with the session itself.
 */
export const SESSION_COOKIE = "foa-guardian-withdrawal";

export function sessionCookieOptions() {
  return {
    path: ROUTES.guardianWithdrawal.path,
    sameSite: "strict",
    httpOnly: true,
    secure: appEnv() !== "local",
  } as const;
}
