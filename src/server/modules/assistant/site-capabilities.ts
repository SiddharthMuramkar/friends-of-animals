import type { SiteCapabilities } from "../../../content/help/types";
import { authorize } from "../../access/can";
import { signupAccessMode } from "../../identity/signup-eligibility";
import type { UseCaseContext } from "../../use-cases";
import { listPublishedCompetitions } from "../competitions/read-model";
import { childRouteActive } from "../consent/child-route-settings";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "../consent/domain/child-route-settings";
import { CONTACT_FORM_ENABLED_KEY } from "../contact/domain/form-setting";
import { canProcess } from "../files/domain/capabilities";
import { registrationWindow } from "../registration/domain/registration-window";

/**
 * What the site offers right now, for the help page and the helper: text
 * that describes a feature must not send anyone to a closed door.
 */
export async function siteCapabilities(
  ctx: UseCaseContext
): Promise<SiteCapabilities> {
  await authorize(ctx, "assistant.read-access");
  const now = ctx.clock.now();
  const [
    signUp,
    schoolStudents,
    childAccounts,
    donations,
    recurring,
    volunteering,
    clubs,
    auctions,
    contactForm,
    competitions,
  ] = await Promise.all([
    signupAccessMode(ctx.db, { appEnv: ctx.appEnv, now }),
    childRouteActive(ctx.db, ctx.appEnv, SCHOOL_CHILD_ROUTE),
    childRouteActive(ctx.db, ctx.appEnv, INDIVIDUAL_CHILD_ROUTE),
    ctx.settings.get("donations.enabled"),
    ctx.settings.get("donations.recurringEnabled"),
    ctx.settings.get("volunteers.applicationsOpen"),
    ctx.settings.get("clubs.enabled"),
    ctx.settings.get("auctions.enabled"),
    ctx.settings.get(CONTACT_FORM_ENABLED_KEY),
    listPublishedCompetitions(ctx),
  ]);
  return {
    signUp: signUp === "open",
    schoolStudents,
    childAccounts,
    donations,
    monthlyDonations: donations && recurring,
    volunteering,
    clubs,
    auctions,
    contactForm,
    competitionOpen: competitions.some(
      ({ status, keyDates }) =>
        registrationWindow(
          {
            status,
            registrationClosesAt:
              keyDates.find(({ kind }) => kind === "registration_closes")?.at ??
              null,
          },
          now
        ) === "open"
    ),
    emails: ctx.emailReady,
    uploads: canProcess(ctx.files, "pictures"),
    consentUploads: canProcess(ctx.files, "consent_uploads"),
  };
}
