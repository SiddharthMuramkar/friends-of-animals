// What an erasure does with each kind of record (#115b). The officer
// previews this plan, approves it by its fingerprint, and the worker
// carries out the same plan or nothing.
//
// Every kind of record is deleted, anonymised, kept, or (consents)
// withdrawn:
//
// - Consents still given are withdrawn, always, even under a legal hold.
// - The consent log, signed forms and code links stay as proof of what was
//   consented to (consent_proof), and the audit log stays: it is
//   append-only and only the database owner can change it (HR-30).
// - Payments stay under their 8-year floor (financial_floor), and so do
//   the registrations they paid for (financial_record), with their profile
//   anonymised rather than deleted.
// - The account stays, with nothing but its name and contact, while the
//   law needs it: a payment it made is under its floor (when the setting
//   privacy.erasureKeepsPayerAccount says so), or a record that can't lose
//   it names it (an institution it registered, consent evidence it handled,
//   an upload another record keeps).
// - A guardian's children are their own people: their records stay until
//   someone files an erasure for them.
// - A legal hold keeps evidence (but still withdraws consents and pauses
//   directory/donor publication and recurring mandates).
//
// The fingerprint covers every kind's action and basis, whether the person
// has any of it or not, plus the stable donor and mandate counts: a message delivered
// between preview and run doesn't change it, but a new payment (which
// keeps the account) or a legal hold does.
//
// Pure, and loads under plain Node.

import { createHash } from "node:crypto";

export type ErasureAction = "withdraw" | "delete" | "anonymise" | "retain";

export type RetentionBasis =
  | "financial_floor"
  | "financial_record"
  | "consent_proof"
  | "audit_log"
  | "legal_hold"
  | "linked_records"
  | "institution_record"
  | "separate_subject"
  | "rights_record";

export const ERASURE_CATEGORIES = [
  "consents",
  "sign_in",
  "workos_identity",
  "roles",
  "messages",
  "guardian_record",
  "uploads",
  "entries",
  "community_history",
  "survey_feedback",
  "volunteer_service",
  "auction_bids",
  "registrations",
  "guardian_links",
  "directory_listings",
  "directory_publication",
  "profile",
  "account",
  "kept_profile",
  "paid_registrations",
  "payments",
  "donor_recognition",
  "recurring_mandates",
  "donation_records",
  "children",
  "consent_records",
  "audit_log",
  "privacy_requests",
] as const;

export type ErasureCategoryKey = (typeof ERASURE_CATEGORIES)[number];

export type ErasureCategory = {
  key: ErasureCategoryKey;
  action: ErasureAction;
  basis: RetentionBasis | null;
  /** When the basis lapses; null when it has no end date. */
  until: Date | null;
  count: number;
};

/** Why the account must stay, if it must. */
export type AccountKeeper = {
  basis:
    | "financial_floor"
    | "linked_records"
    | "consent_proof"
    | "institution_record";
  until: Date | null;
};

/** How many records of each kind the person has, and what binds them. */
export type ErasureFacts = {
  onLegalHold: boolean;
  givenConsents: number;
  accounts: number;
  /** Null when every account in scope can go. */
  accountKeeper: AccountKeeper | null;
  signIn: number;
  workosLinks?: readonly { formerUserId: string; providerUserId: string }[];
  roles: number;
  messages: number;
  guardianRecords: number;
  uploads: number;
  entries: number;
  communityHistory: number;
  surveyFeedback: number;
  volunteerService: number;
  auctionBids: number;
  freeRegistrations: number;
  keptRegistrations: number;
  guardianLinks: number;
  directoryListings: number;
  directoryPublications: number;
  deletableProfiles: number;
  keptProfiles: number;
  keptProfileBasis: "financial_record" | "consent_proof";
  payments: number;
  paymentsUntil: Date | null;
  donorRecognition: number;
  recurringMandates: number;
  donationRecords: number;
  children: number;
  consentRecords: number;
  auditEntries: number;
  privacyRequests: number;
};

export type ErasurePlan = {
  categories: ErasureCategory[];
  outcome: "completed" | "partially_completed";
  fingerprint: string;
};

function category(
  key: ErasureCategoryKey,
  action: ErasureAction,
  count: number,
  basis: RetentionBasis | null = null,
  until: Date | null = null
): ErasureCategory {
  return { key, action, basis, until, count };
}

export function planErasure(facts: ErasureFacts): ErasurePlan {
  const kept = facts.accountKeeper;
  const planned: ErasureCategory[] = [
    category("consents", "withdraw", facts.givenConsents),
    category("sign_in", "delete", facts.signIn),
    ...(facts.workosLinks?.length
      ? [category("workos_identity", "delete", facts.workosLinks.length)]
      : []),
    category("roles", "delete", facts.roles),
    category("messages", "delete", facts.messages),
    category("guardian_record", "delete", facts.guardianRecords),
    category("uploads", "delete", facts.uploads),
    category("entries", "delete", facts.entries),
    category("community_history", "delete", facts.communityHistory),
    category("survey_feedback", "delete", facts.surveyFeedback),
    category("volunteer_service", "delete", facts.volunteerService),
    category("auction_bids", "anonymise", facts.auctionBids),
    category("registrations", "delete", facts.freeRegistrations),
    category("guardian_links", "delete", facts.guardianLinks),
    category("directory_publication", "withdraw", facts.directoryPublications),
    category("directory_listings", "anonymise", facts.directoryListings),
    category("profile", "delete", facts.deletableProfiles),
    kept
      ? category("account", "retain", facts.accounts, kept.basis, kept.until)
      : category("account", "delete", facts.accounts),
    category(
      "kept_profile",
      "anonymise",
      facts.keptProfiles,
      facts.keptProfileBasis
    ),
    category(
      "paid_registrations",
      "retain",
      facts.keptRegistrations,
      "financial_record"
    ),
    category(
      "payments",
      "retain",
      facts.payments,
      "financial_floor",
      facts.paymentsUntil
    ),
    category("donor_recognition", "withdraw", facts.donorRecognition),
    category("recurring_mandates", "withdraw", facts.recurringMandates),
    category(
      "donation_records",
      "retain",
      facts.donationRecords,
      "financial_record"
    ),
    category("children", "retain", facts.children, "separate_subject"),
    category(
      "consent_records",
      "retain",
      facts.consentRecords,
      "consent_proof"
    ),
    category("audit_log", "retain", facts.auditEntries, "audit_log"),
    category(
      "privacy_requests",
      "retain",
      facts.privacyRequests,
      "rights_record"
    ),
  ];
  // Under a legal hold information stays; consent and publication are withdrawn.
  const decided = planned.map((each) =>
    facts.onLegalHold && each.action !== "withdraw"
      ? {
          ...each,
          action: "retain" as const,
          basis: "legal_hold" as const,
          until: null,
        }
      : each
  );
  const categories = decided.filter((each) => each.count > 0);
  const outcome = categories.some((each) => each.action === "retain")
    ? "partially_completed"
    : "completed";
  // Every kind's decision, present or not: a record appearing between the
  // preview and the run (a message delivered) doesn't change the plan.
  return {
    categories,
    outcome,
    fingerprint: fingerprintOf(decided, facts.workosLinks),
  };
}

/** A hash of each kind's action and basis: what the officer approved. */
export function fingerprintOf(
  categories: readonly ErasureCategory[],
  links: NonNullable<ErasureFacts["workosLinks"]> = []
): string {
  const decisions = categories.map((each) => [
    each.key,
    each.action,
    each.basis,
    // Stable through cancellation retries and charges reconciled during the
    // erasure, but a new donor/mandate calls for a fresh approval.
    each.key === "donor_recognition" || each.key === "recurring_mandates"
      ? each.count
      : null,
  ]);
  const fingerprint =
    links.length === 0
      ? decisions
      : [
          decisions,
          links
            .map(({ formerUserId, providerUserId }) => [
              formerUserId,
              providerUserId,
            ])
            .sort((left, right) => {
              // Preserve the ordering used by existing approval fingerprints.
              const leftKey = left.join(",");
              const rightKey = right.join(",");
              if (leftKey === rightKey) return 0;
              return leftKey < rightKey ? -1 : 1;
            }),
        ];
  return createHash("sha256")
    .update(JSON.stringify(fingerprint))
    .digest("hex")
    .slice(0, 32);
}

/** The kept kinds, as the request records them for the requester. */
export function retainedCategories(plan: ErasurePlan) {
  return plan.categories
    .filter((each) => each.action === "retain")
    .map((each) => ({
      category: each.key,
      basis: each.basis ?? "legal_hold",
      until: each.until?.toISOString() ?? null,
    }));
}

/** The latest date any kept kind's basis lapses; null if none ever does. */
export function retainedUntil(plan: ErasurePlan): Date | null {
  const dates = plan.categories
    .filter((each) => each.action === "retain" && each.until !== null)
    .map((each) => each.until!.getTime());
  return dates.length === 0 ? null : new Date(Math.max(...dates));
}
