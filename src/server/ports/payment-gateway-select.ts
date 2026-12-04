// Which payment-gateway adapter an environment uses (#77), from its
// APP_ENV and Razorpay keys alone, so the choice is explicit and testable:
//
//   APP_ENV       keys set         adapter
//   production    rzp_live_        Razorpay
//   production    rzp_test_/none   none: every payment is refused
//   rehearsal     rzp_test_        Razorpay in test mode (#504)
//   rehearsal     rzp_live_/none   none
//   other         rzp_test_        Razorpay in test mode
//   other         rzp_live_        none: real money stays in production
//   other         none             the fallback with its test checkout
//
// "None" fails closed: the app starts, and the first payment throws and
// says why (PaymentGatewayNotConfiguredError). Test keys never confirm a
// registration in production, and a test deployment never takes real
// money. The rehearsal is the protected Vercel Preview (APP_ENV=production,
// VERCEL=1, VERCEL_ENV=preview; preview-rehearsal.ts): production-shaped,
// so never the fallback, but test money only. The three variables come together or not at all (src/env.schema.ts);
// half a set counts as none.
//
// Loads under plain Node: relative imports only.

import type { AppDb } from "../db/app-db";
import type { Clock } from "./clock";
import { unconfiguredGateway, type PaymentGateway } from "./payment-gateway";
import { fallbackPaymentGateway } from "./payment-gateway-fallback";
import { isPreviewRehearsal } from "./preview-rehearsal";
import { razorpayGateway, type RazorpayKeys } from "./razorpay/gateway";

export type PaymentGatewayEnv = {
  APP_ENV: "local" | "ci" | "production";
  VERCEL?: string | undefined;
  VERCEL_ENV?: string | undefined;
  RAZORPAY_KEY_ID?: string | undefined;
  RAZORPAY_KEY_SECRET?: string | undefined;
  RAZORPAY_WEBHOOK_SECRET?: string | undefined;
};

export type PaymentGatewaySelection =
  | { kind: "razorpay"; keys: RazorpayKeys }
  | { kind: "fallback" }
  | {
      kind: "unconfigured";
      reason:
        | "no_keys"
        | "test_keys_in_production"
        | "live_keys_outside_production"
        | "live_keys_in_rehearsal";
    };

const REASONS = {
  no_keys:
    "Production takes payments through Razorpay's live keys " +
    "(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET), which " +
    "are not set.",
  test_keys_in_production:
    "RAZORPAY_KEY_ID is a test key; production needs a rzp_live_ key.",
  live_keys_outside_production:
    "RAZORPAY_KEY_ID is a live key; only production may use rzp_live_ keys. " +
    "Set test keys (rzp_test_) here, or none for the fallback.",
  // The rehearsal never falls back (no keys refuses every payment there).
  live_keys_in_rehearsal:
    "RAZORPAY_KEY_ID is a live key; only production may use rzp_live_ keys. " +
    "Set test keys (rzp_test_) here.",
} as const;

/** Which adapter `env` gets. Pure. */
export function selectPaymentGateway(
  env: PaymentGatewayEnv
): PaymentGatewaySelection {
  const {
    APP_ENV,
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
  } = env;
  const production = APP_ENV === "production";
  if (!keyId || !keySecret || !webhookSecret) {
    return production
      ? { kind: "unconfigured", reason: "no_keys" }
      : { kind: "fallback" };
  }
  const live = keyId.startsWith("rzp_live_");
  if (isPreviewRehearsal(env)) {
    return live
      ? { kind: "unconfigured", reason: "live_keys_in_rehearsal" }
      : { kind: "razorpay", keys: { keyId, keySecret, webhookSecret } };
  }
  if (production && !live) {
    return { kind: "unconfigured", reason: "test_keys_in_production" };
  }
  if (!production && live) {
    return { kind: "unconfigured", reason: "live_keys_outside_production" };
  }
  return { kind: "razorpay", keys: { keyId, keySecret, webhookSecret } };
}

/** The adapter `env` gets, built. */
export function paymentGatewayFor(
  env: PaymentGatewayEnv,
  deps: { db: AppDb; clock: Clock; fetch?: typeof fetch }
): PaymentGateway {
  const selection = selectPaymentGateway(env);
  switch (selection.kind) {
    case "razorpay":
      return razorpayGateway({
        ...selection.keys,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    case "fallback":
      return fallbackPaymentGateway({ ...deps, appEnv: env.APP_ENV });
    case "unconfigured":
      return unconfiguredGateway(REASONS[selection.reason]);
  }
}
