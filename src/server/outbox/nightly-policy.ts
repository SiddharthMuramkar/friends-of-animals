import { DEFAULT_RETRY_POLICY, type RetryPolicy } from "./retry-policy";

export const NIGHTLY_JOBS = [
  "nightly.ledger_reconcile",
  "nightly.ledger_expire_approvals",
  "nightly.privacy_retention",
  "nightly.workos_identity_retention",
  "nightly.donations_expire",
  "nightly.recurring_expire",
  "nightly.privacy_overdue",
  "nightly.reminders_sync",
  "nightly.solo_judging_recovery",
] as const;

export const OPTIONAL_NIGHTLY_JOBS = [
  "nightly.offsite_copy",
  "nightly.clamav_refresh",
] as const;

export const ALL_NIGHTLY_JOBS = [
  ...NIGHTLY_JOBS,
  ...OPTIONAL_NIGHTLY_JOBS,
] as const;

export type NightlyJob = (typeof ALL_NIGHTLY_JOBS)[number];

// The former pg-boss defaults: 2 retries, immediate retry by default.
// Each durable bounded page has its own lease and retry budget. An
// abandoned invocation is retried after the shorter Outbox lease.
const DEFAULT_SCHEDULED: RetryPolicy = {
  ...DEFAULT_RETRY_POLICY,
  maxAttempts: 3,
  firstDelayMs: 0,
  maxDelayMs: 0,
};
const MINUTE = 60_000;
export const SCHEDULED_DELIVERY_POLICIES = {
  "nightly.ledger_reconcile": DEFAULT_SCHEDULED,
  "nightly.ledger_expire_approvals": DEFAULT_SCHEDULED,
  "nightly.privacy_retention": {
    ...DEFAULT_SCHEDULED,
    firstDelayMs: 15 * MINUTE,
    maxDelayMs: 30 * MINUTE,
  },
  "nightly.workos_identity_retention": {
    ...DEFAULT_SCHEDULED,
    firstDelayMs: 15 * MINUTE,
    maxDelayMs: 30 * MINUTE,
  },
  "nightly.donations_expire": DEFAULT_SCHEDULED,
  "nightly.recurring_expire": DEFAULT_SCHEDULED,
  "nightly.privacy_overdue": {
    ...DEFAULT_SCHEDULED,
    firstDelayMs: 15 * MINUTE,
    maxDelayMs: 15 * MINUTE,
  },
  "nightly.reminders_sync": {
    ...DEFAULT_SCHEDULED,
    firstDelayMs: 5 * MINUTE,
    maxDelayMs: 5 * MINUTE,
  },
  "nightly.solo_judging_recovery": DEFAULT_SCHEDULED,
  "nightly.offsite_copy": {
    ...DEFAULT_SCHEDULED,
    firstDelayMs: 15 * MINUTE,
    maxDelayMs: 30 * MINUTE,
  },
  "nightly.clamav_refresh": {
    ...DEFAULT_SCHEDULED,
    firstDelayMs: 15 * MINUTE,
    maxDelayMs: 30 * MINUTE,
  },
} satisfies Record<NightlyJob, RetryPolicy>;

export function scheduledDeliveryPolicy(
  handler: string
): RetryPolicy | undefined {
  return Object.hasOwn(SCHEDULED_DELIVERY_POLICIES, handler)
    ? SCHEDULED_DELIVERY_POLICIES[handler as NightlyJob]
    : undefined;
}
