// #504's path against Razorpay test mode itself, as far as it goes without
// a payer. Not part of `pnpm test`: it needs the owner's Razorpay test keys
// (#505 wizard stage 2). Run it by hand with
//
//   RAZORPAY_KEY_ID=rzp_test_… RAZORPAY_KEY_SECRET=… \
//     pnpm test:live src/server/modules/donations/test-mode-path.live.test.ts
//
// It builds the gateway the Preview rehearsal builds (APP_ENV=production,
// VERCEL=1, VERCEL_ENV=preview), opens a real test-mode order for a ₹500
// guest donation, and lets the donation expire: Razorpay reports no payment
// for the order, so the donation expires and its batch is cancelled. Paying,
// the webhook, Resend's emails and the refund need Razorpay Checkout in a
// browser on a real Preview: the manual run (README "Open online donations",
// test mode, stages 11-12). The same path against fakes is
// test-mode-path.test.ts. Resend's own live contract is
// src/server/ports/email-resend.live.test.ts.

import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import { paymentGatewayFor } from "@/server/ports/payment-gateway-select";
import { createHarness } from "@/test/harness";

import { batchOf, donationForm, donationRow, openDonations } from "./testing";

const keyId = process.env.RAZORPAY_KEY_ID;
const keySecret = process.env.RAZORPAY_KEY_SECRET;
if (!keyId?.startsWith("rzp_test_") || !keySecret) {
  throw new Error(
    "Set RAZORPAY_KEY_ID (an rzp_test_ key) and RAZORPAY_KEY_SECRET. The " +
      "live test-mode path runs with test keys only (#504)."
  );
}

describe("donations on the Preview rehearsal (live Razorpay test mode)", () => {
  it("opens a real test-mode order, and expires the donation nobody paid", async () => {
    const h = await createHarness();
    await openDonations(h);
    const deps = {
      ...h.deps,
      appEnv: "production" as const,
      payments: paymentGatewayFor(
        {
          APP_ENV: "production",
          VERCEL: "1",
          VERCEL_ENV: "preview",
          RAZORPAY_KEY_ID: keyId,
          RAZORPAY_KEY_SECRET: keySecret,
          // Signs only webhooks, which this test receives none of.
          RAZORPAY_WEBHOOK_SECRET:
            process.env.RAZORPAY_WEBHOOK_SECRET ?? "unused-in-this-test",
        },
        { db: h.db, clock: h.clock, fetch }
      ),
    };
    const app = createApp(deps);
    const visitor = app.as(h.visitor());

    const started = await visitor.startDonation(donationForm());
    if (!started.ok) throw new Error(`Start failed: ${started.error}`);
    const paying = await visitor.payForDonation({
      donationId: started.donationId,
      checkoutToken: started.checkoutToken,
    });
    expect(paying).toMatchObject({
      ok: true,
      kind: "checkout",
      checkout: {
        gateway: "razorpay-test",
        orderId: expect.stringMatching(/^order_/),
        publicKey: keyId,
      },
    });

    h.clock.advance({ hours: 25 });
    expect(
      await app
        .as({ kind: "system", process: "worker" })
        .expirePendingDonations()
    ).toEqual({ ok: true, expired: 1 });
    expect((await donationRow(h, started.donationId)).status).toBe("expired");
    expect((await batchOf(h, started.donationId)).status).toBe("cancelled");
  });
});
