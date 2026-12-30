// Which email adapter an environment uses. Shared by the website
// (src/server/deps.ts) and the Worker (src/worker/deps.ts), so both follow
// the same rule. WorkOS auth email uses its own adapter.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import { z } from "zod";

import type { AppEnv } from "../../lib/site";
import type { DbWithClock } from "../db/app-db";
import {
  EmailTemplateNotAllowedError,
  unconfiguredEmailSender,
  type EmailSender,
} from "./email";
import { captureEmailSender } from "./email-capture";
import { resendEmailSender } from "./email-resend";

/** Production's default sender address, on the domain verified in Resend. */
export const PRODUCTION_EMAIL_FROM =
  "Friends of Animals <receipts@friendsofanimals.dev>";

/** Ordered production email scopes; each higher scope is a superset. */
export const RESEND_EMAIL_SCOPES = ["donations", "contests", "all"] as const;

export type ResendEmailScope = (typeof RESEND_EMAIL_SCOPES)[number];

/** Fail-closed default in production when RESEND_EMAIL_SCOPE is unset. */
export const DEFAULT_RESEND_EMAIL_SCOPE: ResendEmailScope = "donations";

const SCOPE_RANK: Record<ResendEmailScope, number> = {
  donations: 0,
  contests: 1,
  all: 2,
};

const HEADER_CONTROL_CHARS = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const DISPLAY_NAME_ADDRESS = /^([^<>]+?)\s*<([^<>\s]+)>$/;
const emailAddressSchema = z.email();

/**
 * Validates an optional RESEND_FROM override: either a plain email address or
 * `"Display Name <email@domain>"` with no line breaks or control characters.
 */
export function isValidResendFrom(value: string): boolean {
  if (HEADER_CONTROL_CHARS.test(value)) return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value) return false;
  if (emailAddressSchema.safeParse(trimmed).success) return true;
  const match = DISPLAY_NAME_ADDRESS.exec(trimmed);
  if (!match) return false;
  const displayName = match[1]?.trim() ?? "";
  const address = match[2] ?? "";
  if (!displayName) return false;
  const hasListSeparator =
    displayName.includes(",") || displayName.includes(";");
  const isQuotedDisplayName =
    displayName.startsWith('"') &&
    displayName.endsWith('"') &&
    displayName.length > 2;
  if (hasListSeparator && !isQuotedDisplayName) return false;
  return emailAddressSchema.safeParse(address).success;
}

/**
 * The message templates production delivers under the default `"donations"`
 * scope: the donor's one-time donation messages. Every other template stays
 * refused until `RESEND_EMAIL_SCOPE` opens it.
 */
export const PRODUCTION_EMAIL_TEMPLATES: ReadonlySet<string> = new Set([
  "donation.thank_you",
  "donation.receipt_link",
  "donation.refunded",
  "donation.foreign_refunded",
]);

/**
 * Direct (non-DB / i18n) template keys used by contest, guardian, judging,
 * consent, and withdrawal flows.
 */
export const DIRECT_CONTEST_EMAIL_TEMPLATES: ReadonlySet<string> = new Set([
  "registration.principal_notice",
  "registration.coordinator_notice",
  "institution.coordinator_invitation",
  "approvals.waiting",
  "judging.invitation",
  "guardian.verification_code",
  "guardian.guardian_request",
  "guardian.teen_invitation",
  "guardian_withdrawal.verification_code",
  "consent_link.verification_code",
]);

/**
 * The message templates production delivers under `RESEND_EMAIL_SCOPE=contests`:
 * donations plus contest, guardian, judging, consent, withdrawal, certificate,
 * results, notification, safeguarding, privacy, and ops messages. Contact,
 * breach, and post-pilot templates require `RESEND_EMAIL_SCOPE=all`.
 */
export const CONTEST_EMAIL_TEMPLATES: ReadonlySet<string> = new Set([
  ...PRODUCTION_EMAIL_TEMPLATES,
  // Accounts & schools
  "identity.welcome",
  "institution.verified",
  "institution.rejected",
  "institution.suspended",
  "institution.reinstated",
  // Registrations & cancellations
  "registration.confirmed",
  "registration.confirmed_self",
  "registration.confirmed_guardian",
  "registration.competition_cancelled",
  "registration.competition_cancelled_self",
  "institution_registration.competition_cancelled",
  // Paid contest payments & refunds
  "payment.receipt",
  "payment.receipt_individual",
  "refund.processed",
  "refund.failed",
  // Announcements & contest reminders
  "announcements.announcement",
  "reminders.entry_submission_due",
  "reminders.school_round_shortlist_due",
  "reminders.artwork_dispatch_due",
  // Entries, school round & verification
  "entry.received",
  "entry.received.guardian",
  "entry.received.family",
  "entry.file_rejected",
  "entry.file_rejected.guardian",
  "entry.processing_failed",
  "entry.processing_failed.guardian",
  "entry.foa_verified",
  "entry.sent_back",
  "entry.school_shortlisted.family",
  "entry.not_shortlisted.family",
  "registration.not_shortlisted.family",
  "school_round.overdue",
  // Judging & physical artwork
  "judging.entry_advanced_self",
  "judging.entry_advanced_guardian",
  "judging.entry_advanced_family",
  "judging.school_entries_advanced",
  "artwork.requested",
  "artwork.received",
  // Results & certificates
  "results.prize",
  "results.published_self",
  "results.published_guardian",
  "results.published_family",
  "results.published_institution",
  "certificates.ready",
  "certificates.school_ready",
  "certificates.family_ready",
  "certificate.reissued",
  // Consent, safeguarding, privacy & ops
  "guardian_consent_link",
  "consent.withdrawal_receipt",
  "consent_form_reviewed",
  "competition.transition_blocked",
  "gallery.report_alert",
  "gallery.purge_failed",
  "gallery.purge_overdue",
  "safeguarding.report_alert",
  "privacy_request.new",
  "privacy_request.received",
  "privacy_request.completed",
  "privacy_request.rejected",
  "privacy_request.erased",
  "privacy_request.overdue_digest",
  // Direct (non-DB / i18n) contest, guardian, judging & consent callers
  ...DIRECT_CONTEST_EMAIL_TEMPLATES,
]);

/**
 * Resend settings from the environment: credentials (`apiKey` + `replyTo`,
 * both or neither), optional sender override (`from`), and optional production
 * delivery scope (`scope`, defaulting to `"donations"`).
 */
export type ResendSettings = {
  apiKey?: string | undefined;
  replyTo?: string | undefined;
  from?: string | undefined;
  scope?: ResendEmailScope | undefined;
};

/**
 * Whether `scope` covers `requiredScope` in `appEnv`. Non-production always
 * captures every email; production defaults to `"donations"`.
 */
export function emailScopeCovers(
  appEnv: AppEnv,
  scope: ResendEmailScope | undefined = DEFAULT_RESEND_EMAIL_SCOPE,
  requiredScope: ResendEmailScope = "contests"
): boolean {
  if (appEnv !== "production") return true;
  const effectiveScope = scope ?? DEFAULT_RESEND_EMAIL_SCOPE;
  return SCOPE_RANK[effectiveScope] >= SCOPE_RANK[requiredScope];
}

/**
 * Whether a send with `templateKey` is allowed by production's active
 * `RESEND_EMAIL_SCOPE`. A missing or empty `templateKey` is always refused,
 * even under `"all"`.
 */
export function templateAllowedForScope(
  templateKey: string | undefined,
  scope: ResendEmailScope = DEFAULT_RESEND_EMAIL_SCOPE
): boolean {
  const key = templateKey?.trim() ?? "";
  if (!key) return false;
  switch (scope) {
    case "donations":
      return PRODUCTION_EMAIL_TEMPLATES.has(key);
    case "contests":
      return CONTEST_EMAIL_TEMPLATES.has(key);
    case "all":
      return true;
  }
}

/**
 * Whether this environment accepts FOA's application email for `requiredScope`
 * (defaults to `"contests"`, covering verification codes, invitations, and
 * contest notices). Production returns `true` only when both Resend
 * credentials are configured and `RESEND_EMAIL_SCOPE` covers `requiredScope`.
 */
export function emailSenderReady(
  appEnv: AppEnv,
  resend: ResendSettings = {},
  requiredScope: ResendEmailScope = "contests"
): boolean {
  if (appEnv !== "production") return true;
  return Boolean(
    resend.apiKey &&
    resend.replyTo &&
    emailScopeCovers(appEnv, resend.scope, requiredScope)
  );
}

/**
 * Local and ci capture every message and never call Resend. Production
 * enforces `RESEND_EMAIL_SCOPE` (default `"donations"`), sends allowed
 * templates through Resend when configured (using `RESEND_FROM` or
 * `PRODUCTION_EMAIL_FROM`), and refuses everything else.
 */
export function emailSenderFor(
  appEnv: AppEnv,
  deps: DbWithClock,
  resend: ResendSettings = {},
  fetchImpl: typeof fetch = fetch
): EmailSender {
  if (appEnv !== "production") return captureEmailSender(deps);
  const scope = resend.scope ?? DEFAULT_RESEND_EMAIL_SCOPE;
  const from = resend.from?.trim() || PRODUCTION_EMAIL_FROM;
  const sender =
    resend.apiKey && resend.replyTo
      ? resendEmailSender(
          {
            apiKey: resend.apiKey,
            from,
            replyTo: resend.replyTo,
          },
          fetchImpl
        )
      : unconfiguredEmailSender;
  return {
    send(message, options) {
      if (!templateAllowedForScope(options?.templateKey, scope)) {
        return Promise.reject(new EmailTemplateNotAllowedError());
      }
      return sender.send(message, options);
    },
  };
}
