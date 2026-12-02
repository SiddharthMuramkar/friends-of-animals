import { DASHBOARD_INVITATIONS } from "./app-routes";
import { judgeInvitationNext } from "./judge-invitation-next";
import { safeNext } from "./second-factor-routes";
import { ROUTES } from "./routes";

/** The sign-in flow only returns to recognised exact local routes. */
export function signInNext(raw: unknown): string | null {
  const next = safeNext(raw);
  return (
    judgeInvitationNext(next) ??
    (next === "/account/auctions" ? next : null) ??
    (next === DASHBOARD_INVITATIONS ? next : null) ??
    (next && /^\/events\/[a-z0-9-]{3,80}$/.test(next) ? next : null) ??
    (next &&
    /^\/(?:account\/)?auctions\/LOT-\d{2}-[0-9A-HJKMNP-TV-Z]{5}$/.test(next)
      ? next
      : null)
  );
}

/** Build a method or intent switch without propagating an unapproved next. */
export function authIntentPath(
  intent: "sign-in" | "sign-up",
  channel: "email" | "phone",
  rawNext?: unknown
): string {
  const path =
    intent === "sign-in"
      ? channel === "phone"
        ? ROUTES.signInPhone.path
        : ROUTES.signIn.path
      : channel === "phone"
        ? ROUTES.signUpPhone.path
        : ROUTES.signUp.path;
  const next = signInNext(rawNext);
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
