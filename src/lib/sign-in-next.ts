import {
  APP_ROUTES,
  applyToAdoptPath,
  CLUB_APPLY,
  DASHBOARD_INVITATIONS,
  DASHBOARD_VOLUNTEER,
  individualRegisterPath,
  NGO_REGISTER,
} from "./app-routes";
import { judgeInvitationNext } from "./judge-invitation-next";
import { safeNext } from "./second-factor-routes";
import { ROUTES } from "./routes";

/** Pages with nothing in their address but the page itself. */
const EXACT: ReadonlySet<string> = new Set([
  "/account/auctions",
  DASHBOARD_INVITATIONS,
  APP_ROUTES.institutionRegister,
  NGO_REGISTER,
  APP_ROUTES.guardianRegister,
  CLUB_APPLY,
  DASHBOARD_VOLUNTEER,
  ROUTES.help.path,
  ROUTES.hurtAnimal.path,
]);

/** Pages about one event, competition or animal, named by its slug. */
const WITH_SLUG = [
  "/events/",
  individualRegisterPath(""),
  applyToAdoptPath(""),
];
const SLUG = /^[a-z0-9-]{3,80}$/;

const LOT = /^\/(?:account\/)?auctions\/LOT-\d{2}-[0-9A-HJKMNP-TV-Z]{5}$/;

/** The sign-in flow only returns to recognised exact local routes. */
export function signInNext(raw: unknown): string | null {
  const next = safeNext(raw);
  if (next === null) return null;
  const recognised =
    judgeInvitationNext(next) !== null ||
    EXACT.has(next) ||
    LOT.test(next) ||
    WITH_SLUG.some(
      (prefix) =>
        next.startsWith(prefix) && SLUG.test(next.slice(prefix.length))
    );
  return recognised ? next : null;
}

/** What a newcomer came to do. */
export type FirstForm =
  | "school"
  | "organisation"
  | "child"
  | "competition"
  | "adoption";

/** The forms people meet before they have an account. */
const FIRST_FORMS: readonly [prefix: string, form: FirstForm][] = [
  [APP_ROUTES.institutionRegister, "school"],
  [NGO_REGISTER, "organisation"],
  [APP_ROUTES.guardianRegister, "child"],
  [individualRegisterPath(""), "competition"],
  [applyToAdoptPath(""), "adoption"],
];

export function firstFormAt(next: string | null): FirstForm | null {
  return FIRST_FORMS.find(([prefix]) => next?.startsWith(prefix))?.[1] ?? null;
}

/**
 * Where someone without a session goes from `path`. Most who open one of
 * those forms have no account yet, and making one signs in whoever has.
 */
export const signedOutPath = (path: string): string =>
  authIntentPath(firstFormAt(path) ? "sign-up" : "sign-in", path);

/** Build a intent switch without propagating an unapproved next. */
export function authIntentPath(
  intent: "sign-in" | "sign-up",
  rawNext?: unknown
): string {
  const path = intent === "sign-in" ? ROUTES.signIn.path : ROUTES.signUp.path;
  const next = signInNext(rawNext);
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
