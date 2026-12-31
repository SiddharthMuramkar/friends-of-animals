import { describe, expect, expectTypeOf, it } from "vitest";

import type { AppDb } from "../../db/app-db";
import { isSettingKey, SETTING_KEYS, SETTINGS } from "./catalogue";
import { readSetting } from "./read";

describe("the settings catalogue", () => {
  it("holds the first settings with their documented defaults", () => {
    //  and: SMS off, 80G off, FCRA off, staff sessions 12 hours,
    // and the ceiling on sign-in texts: 200 an hour, 1,000 a day.
    // email sign-in on (production also waits for WorkOS). 10
    // safeguarding reports an hour from one IP. retention off until
    // a super admin turns it on, and each policy's period in days (the
    // financial records' is their 8-year floor). submission reminders
    // 72 and 24 hours before the deadline. manual entries
    // over Rs 50,000 wait for a second approver, requests expire after 7
    // days, and the accountant's export stays off until.
    expect(
      Object.fromEntries(
        SETTING_KEYS.map((key) => [key, SETTINGS[key].default])
      )
    ).toEqual({
      "ambassadors.minMembershipDays": 90,
      "ambassadors.minAgeYears": 18,
      "ambassadors.qualifyingMilestones": "foa_finalist,volunteer",
      "auth.staffSessionHours": 12,
      "auth.emailSignIn": true,
      "auth.signupMode": "listed",
      "auth.googleSignIn": true,
      "children.individualEnabled": false,
      "children.schoolConsentEnabled": false,
      "accounts.suspensionEnabled": false,
      "assistant.access": "off",
      "assistant.monthlyBudgetDollars": 50,
      "assistant.personMonthlyDollars": 4,
      "assistant.dailyShares": 3,
      "sms.enabled": false,
      "org.has80G": false,
      "org.fcraEnabled": false,
      "org.legalName": "",
      "org.registrationType": "",
      "org.registrationNumber": "",
      "org.pan": "",
      // donations off until and; amounts and expiry
      // wait on.
      "donations.enabled": false,
      "donations.recurringEnabled": false,
      "donations.allowGuest": true,
      "donations.minAmountRupees": 100,
      "donations.maxAmountRupees": 100_000,
      "donations.pendingExpiryHours": 24,
      "safeguarding.reportsPerIpPerHour": 10,
      "safeguarding.reportFormApproved": false,
      "safeguarding.publicEmail": "",
      "contact.formEnabled": false,
      "breach.authorityEmail": "",
      "ledger.manualEntryApprovalThresholdRupees": 50_000,
      "ledger.approvalExpiryDays": 7,
      "ledger.accountantExport": false,
      "privacy.requestDueDays": 30,
      "privacy.erasureDueDays": 30,
      "privacy.exportLinkHours": 72,
      "privacy.erasureEnabled": false,
      "privacy.erasureKeepsPayerAccount": true,
      "clubs.enabled": false,
      "clubs.maxPerInstitution": 1,
      "surveys.enabled": false,
      "invitations.enabled": false,
      "volunteers.applicationsOpen": false,
      "volunteers.minAgeYears": 14,
      "volunteers.guardianApprovalBelowAgeYears": 18,
      "adoption.minAdopterAgeYears": 18,
      "reminders.entrySubmissionDueFirstHours": 72,
      "reminders.entrySubmissionDueSecondHours": 24,
      "reminders.schoolRoundShortlistDueFirstHours": 72,
      "reminders.schoolRoundShortlistDueSecondHours": 24,
      "reminders.eventStartsFirstHours": 24,
      "reminders.eventStartsSecondHours": 2,
      "artwork.dispatchDays": 14,
      "gallery.withdrawalPurgeMinutes": 15,
      "gallery.reportsPerIpPerHour": 10,
      "auctions.enabled": false,
      "auctions.minIncrementPaise": 5000,
      "auctions.antiSnipingWindowMinutes": 5,
      "auctions.paymentWindowHours": 72,
      "auctions.maxPaymentOffers": 3,
      "artwork.returnWindowDays": 30,
      "artwork.dispatchReminderLeadHours": 72,
      "artwork.packagingInstructions":
        "Protect the original work with suitable packaging and mark it with the Artwork ID.",
      "artwork.shippingPayer": false,
      "org.foaFacilityAddress": "",
      "entries.resubmissionDays": 7,
      "entries.minArtworkShortEdgePx": 0,
      "retention.enforce": false,
      "retention.workosUnusedIdentityHours": 24,
      "retention.expiredVerificationsDays": 1,
      "retention.expiredSessionsDays": 30,
      "retention.capturedMessagesDays": 30,
      "retention.messageDeliveriesDays": 365,
      "retention.readInboxItemsDays": 365,
      "retention.quarantinedFilesDays": 30,
      "retention.dispatchedOutboxDays": 30,
      "retention.coordinatorInvitationLinksDays": 1,
      "retention.guardianInvitationLinksDays": 1,
      "retention.coordinatorInvitationsDays": 90,
      "retention.guardianInvitationsDays": 30,
      "retention.contactMessagesMonths": 24,
      "retention.volunteerApplicationsDays": 365,
      "retention.ambassadorApplicationsDays": 365,
      "retention.clubMembershipsDays": 730,
      "retention.clubApplicationsDays": 730,
      "retention.surveyResponsesDays": 365,
      "retention.communityMembersDays": 365,
      "retention.adoptionApplicationsDays": 730,
      "retention.releasedLegalHoldsDays": 365,
      "retention.financialRecordsDays": 2922,
      "retention.privacyRequestsDays": 1095,
    });
  });

  it("names every key <group>.<name>, so it doubles as a message path", () => {
    for (const key of SETTING_KEYS) {
      expect(key).toMatch(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/);
    }
  });

  it("gives every setting a default that passes its own schema", () => {
    for (const key of SETTING_KEYS) {
      const def = SETTINGS[key];
      expect(def.schema.safeParse(def.default).success, key).toBe(true);
      if ("defaultFor" in def && def.defaultFor) {
        expect(def.defaultFor("production"), `${key} production default`).toBe(
          def.default
        );
        for (const appEnv of ["local", "ci", "production"] as const) {
          expect(
            def.schema.safeParse(def.defaultFor(appEnv)).success,
            `${key} (${appEnv})`
          ).toBe(true);
        }
      }
      if ("invalidFallback" in def && def.invalidFallback !== undefined) {
        expect(
          def.schema.safeParse(def.invalidFallback).success,
          `${key} invalidFallback`
        ).toBe(true);
      }
    }
  });

  it("declares env-dependent defaults and fail-closed fallbacks on the catalogue definitions", () => {
    expect(SETTINGS["auth.signupMode"].defaultFor?.("local")).toBe("open");
    expect(SETTINGS["auth.signupMode"].defaultFor?.("production")).toBe(
      "listed"
    );
    expect(SETTINGS["auth.signupMode"].invalidFallback).toBe("closed");

    for (const key of [
      "children.individualEnabled",
      "children.schoolConsentEnabled",
    ] as const) {
      expect(SETTINGS[key].defaultFor?.("local")).toBe(true);
      expect(SETTINGS[key].defaultFor?.("ci")).toBe(false);
      expect(SETTINGS[key].defaultFor?.("production")).toBe(false);
      expect(SETTINGS[key].invalidFallback).toBe(false);
    }

    expect(SETTINGS["contact.formEnabled"].defaultFor?.("local")).toBe(true);
    expect(SETTINGS["contact.formEnabled"].defaultFor?.("ci")).toBe(true);
    expect(SETTINGS["contact.formEnabled"].defaultFor?.("production")).toBe(
      false
    );
    expect(SETTINGS["contact.formEnabled"].invalidFallback).toBe(false);
  });

  it("recognises only catalogue keys", () => {
    expect(isSettingKey("sms.enabled")).toBe(true);
    expect(isSettingKey("sms.disabled")).toBe(false);
    expect(isSettingKey("toString")).toBe(false);
    expect(isSettingKey("__proto__")).toBe(false);
  });

  it("types app code's reads: catalogue keys only, each with its own value type", () => {
    // pnpm typecheck is the assertion: nothing here reads a database.
    expectTypeOf(
      readSetting<"auth.staffSessionHours">
    ).returns.resolves.toEqualTypeOf<number>();
    expectTypeOf(
      readSetting<"sms.enabled">
    ).returns.resolves.toEqualTypeOf<boolean>();
    expectTypeOf(
      readSetting<"contact.formEnabled">
    ).returns.resolves.toEqualTypeOf<boolean>();
    expectTypeOf(
      readSetting<"entries.minArtworkShortEdgePx">
    ).returns.resolves.toEqualTypeOf<number>();
    const readUnknown = (db: AppDb) =>
      // @ts-expect-error "org.unknown" isn't in the catalogue
      readSetting(db, "org.unknown");
    expectTypeOf(readUnknown).toBeFunction();
  });
});
