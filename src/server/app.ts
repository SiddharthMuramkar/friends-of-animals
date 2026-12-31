// The unit-test entry point. Server actions and route handlers call
//
//   await as(actor).someUseCase(input)
//
// and unit-test tests call the same use cases through the harness
// (src/test/harness.ts), which builds the app over PGlite, a fake clock and
// in-memory fakes with `createApp(deps)`.
//
// Each module adds one entry to `useCases` below.

import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { headers } from "next/headers";
import { connection } from "next/server";

import { accessUseCases } from "./access";
import type { Actor } from "./actor";
import { auditUseCases } from "./audit";
import { assistantUseCases } from "./modules/assistant";
import { nextStepsUseCases } from "./modules/next-steps";
import { cmsUseCases } from "./modules/cms";
import { consentLinksUseCases } from "./modules/consent-links";
import { consentUseCases } from "./modules/consent";
import { consentFormUseCases } from "./modules/consent-forms";
import { guardianWithdrawalUseCases } from "./modules/guardian-withdrawal";
import { productionDeps, type Deps } from "./deps";
import { identityUseCases, resolveActor } from "./identity";
import { competitionsUseCases } from "./modules/competitions";
import { notificationsUseCases } from "./modules/notifications";
import { secondFactorUseCases } from "./modules/second-factor";
import { filesUseCases } from "./modules/files";
import { settingsUseCases } from "./modules/settings";
import { institutionUseCases } from "./modules/institutions";
import { coordinatorsUseCases } from "./modules/institutions/coordinators";
import { contactUseCases } from "./modules/contact";
import { publicFormUseCases } from "./modules/public-forms";
import { safeguardingUseCases } from "./modules/safeguarding";
import { eventsUseCases } from "./modules/events";
import { communityUseCases } from "./modules/community";
import { certificateUseCases } from "./modules/certificates";
import { resultsUseCases } from "./modules/results";
import { judgingUseCases } from "./modules/judging";
import { competitionTermsUseCases } from "./modules/competitions/terms";
import { registrationUseCases } from "./modules/registration";
import { paymentsUseCases } from "./modules/payments";
import { participantsUseCases } from "./modules/participants";
import { guardiansUseCases } from "./modules/guardians";
import { ledgerUseCases } from "./modules/ledger";
import { transparencyUseCases } from "./modules/transparency";
import { entriesUseCases } from "./modules/entries";
import { announcementsUseCases } from "./modules/announcements";
import { privacyUseCases } from "./modules/privacy";
import { breachesUseCases } from "./modules/breaches";
import { donationsUseCases } from "./modules/donations";
import { privacyRequestUseCases } from "./modules/privacy/requests";
import { institutionSubmissionsUseCases } from "./modules/institution-submissions";
import { directoryUseCases } from "./modules/directory";
import { adoptionUseCases } from "./modules/adoption";
import { adoptionApplicationsUseCases } from "./modules/adoption/applications";
import { volunteersUseCases } from "./modules/volunteers";
import { remindersUseCases } from "./modules/reminders";
import { campaignsUseCases } from "./modules/campaigns";
import { schoolRoundUseCases } from "./modules/school-round";
import { socialExportUseCases } from "./modules/social-export";
import { galleryUseCases } from "./modules/gallery";
import { auctionsUseCases } from "./modules/auctions";
import { physicalArtworkUseCases } from "./modules/physical-artwork";
import { verificationUseCases } from "./modules/verification";
import { invitationsUseCases } from "./modules/invitations";
import { surveysUseCases } from "./modules/surveys";
import { reportsUseCases } from "./modules/reports";
import { clubsUseCases } from "./modules/clubs";
import { composeUseCases } from "./use-cases";

// Keep each composition shallow enough for TypeScript's instantiation
// ceiling; composing the groups still checks duplicate names across them.
const coreUseCases = composeUseCases(
  identityUseCases,
  accessUseCases,
  auditUseCases,
  secondFactorUseCases,
  filesUseCases,
  settingsUseCases,
  consentUseCases,
  consentFormUseCases,
  consentLinksUseCases,
  guardianWithdrawalUseCases,
  competitionsUseCases,
  cmsUseCases,
  notificationsUseCases,
  institutionUseCases,
  coordinatorsUseCases,
  publicFormUseCases,
  contactUseCases,
  safeguardingUseCases,
  judgingUseCases,
  resultsUseCases,
  communityUseCases,
  clubsUseCases,
  eventsUseCases,
  certificateUseCases,
  competitionTermsUseCases,
  registrationUseCases,
  paymentsUseCases
);
const operationUseCases = composeUseCases(
  participantsUseCases,
  guardiansUseCases,
  ledgerUseCases,
  transparencyUseCases,
  entriesUseCases,
  announcementsUseCases,
  privacyUseCases,
  breachesUseCases,
  donationsUseCases,
  privacyRequestUseCases,
  directoryUseCases,
  adoptionUseCases,
  adoptionApplicationsUseCases,
  volunteersUseCases,
  remindersUseCases,
  campaignsUseCases,
  institutionSubmissionsUseCases,
  schoolRoundUseCases,
  verificationUseCases,
  physicalArtworkUseCases,
  auctionsUseCases,
  galleryUseCases,
  socialExportUseCases,
  surveysUseCases,
  invitationsUseCases,
  reportsUseCases,
  assistantUseCases,
  nextStepsUseCases
);
const useCases = composeUseCases(coreUseCases, operationUseCases);

/** Every use case, by name, bound to one actor. */
export type UseCases = ReturnType<typeof useCases>;

export type App = {
  /** The use cases, acting as `actor`. */
  as(actor: Actor): UseCases;
};

export function createApp(deps: Deps): App {
  return { as: (actor) => useCases({ ...deps, actor }) };
}

const scopedApp = new AsyncLocalStorage<App>();

/**
 * Runs `fn` with `as()` routed to `app` (such as a test harness) instead of
 * `productionDeps()`.
 */
export function runWithApp<T>(app: App, fn: () => T): T {
  return scopedApp.run(app, fn);
}

/** The production app's use cases, acting as `actor`. */
export function as(actor: Actor): UseCases {
  return (scopedApp.getStore() ?? createApp(productionDeps())).as(actor);
}

/**
 * Who is making the current request: the signed-in user or a visitor.
 * Reads the request's cookies, so a Server Component calls it under
 * <Suspense>, never at a layout's top level.
 */
export async function currentActor(): Promise<Actor> {
  // Runtime prefetch may read headers, but session validation needs the clock
  // and provider configuration of an actual request.
  await connection();
  return resolveActor(productionDeps(), await headers());
}
