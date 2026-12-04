import { describe, expect, it } from "vitest";

import {
  receiveWebhookRequest,
  webhookActor,
} from "@/app/api/webhooks/razorpay/_lib/gateway-webhook";
import { createApp } from "@/server/app";
import { paymentReviewCase } from "@/server/db/schema";
import { drainUntilIdle } from "@/server/outbox";
import {
  PRODUCTION_EMAIL_FROM,
  emailSenderFor,
} from "@/server/ports/email-sender-for";
import { paymentGatewayFor } from "@/server/ports/payment-gateway-select";
import {
  fakeRazorpayApi,
  razorpayWebhook,
} from "@/server/ports/razorpay/testing";
import { FakeResendApi } from "@/test/fakes/resend-api";
import { createHarness, type Harness } from "@/test/harness";

import {
  batchOf,
  donationRow,
  donationForm,
  openDonations,
  PREVIEW_REHEARSAL_ENV,
} from "./testing";

// #504: the ticket's path on the protected Vercel Preview rehearsal, built
// the way the deployment builds it (APP_ENV=production, VERCEL=1,
// VERCEL_ENV=preview, Razorpay test keys, a Resend key), against the
// repo's fakes of Razorpay's API and Resend's. The live run swaps the
// fakes for Razorpay test mode and Resend on a real Preview; it needs the
// owner's keys and a browser for Checkout, so it is a manual run
// (scripts/open-donations-wizard.sh test, stages 11-13; stage 13 lets an unpaid gift expire).

const KEYS = {
  keyId: "rzp_test_1DP5mmOlF5G5ag",
  keySecret: "synthetic-key-secret",
  webhookSecret: "synthetic-webhook-secret",
};
const RESEND = {
  apiKey: "re_synthetic_resend_key_for_tests",
  replyTo: "hello@friendsofanimals.example",
};
const DONOR = "asha@example.test";

/** The Preview rehearsal's app, on the harness's database and clock. */
function previewRehearsal(h: Harness) {
  const razorpay = fakeRazorpayApi(KEYS);
  const resend = new FakeResendApi(h.clock, RESEND.apiKey);
  const store = { db: h.db, clock: h.clock };
  const deps = {
    ...h.deps,
    appEnv: "production" as const,
    payments: paymentGatewayFor(
      {
        ...PREVIEW_REHEARSAL_ENV,
        RAZORPAY_KEY_ID: KEYS.keyId,
        RAZORPAY_KEY_SECRET: KEYS.keySecret,
        RAZORPAY_WEBHOOK_SECRET: KEYS.webhookSecret,
      },
      { ...store, fetch: razorpay.fetch }
    ),
    email: emailSenderFor("production", store, RESEND, resend.fetch),
  };
  const app = createApp(deps);
  const visitor = app.as(h.visitor());
  return {
    app,
    razorpay,
    resend,
    visitor,
    drain: () => drainUntilIdle(deps, { queue: "all" }),
    /** A guest starts ₹500 and opens Razorpay's test-mode order. */
    async startAndOpenOrder() {
      const started = await visitor.startDonation(donationForm());
      if (!started.ok) throw new Error(`Start failed: ${started.error}`);
      const ids = {
        donationId: started.donationId,
        checkoutToken: started.checkoutToken,
      };
      const paying = await visitor.payForDonation(ids);
      if (!paying.ok || paying.kind !== "checkout") {
        throw new Error(`No checkout: ${JSON.stringify(paying)}`);
      }
      return { ...ids, checkout: paying.checkout };
    },
    /** Razorpay posts a signed payment.captured to /api/webhooks/razorpay. */
    async webhook(orderId: string, paymentId: string, amountMinor?: bigint) {
      const { rawBody, headers } = razorpayWebhook(
        {
          type: "payment.captured",
          orderId,
          paymentId,
          ...(amountMinor === undefined ? {} : { amountMinor }),
        },
        { secret: KEYS.webhookSecret }
      );
      const request = new Request(
        "https://rehearsal.example.test/api/webhooks/razorpay",
        {
          method: "POST",
          headers,
          body: rawBody,
        }
      );
      return receiveWebhookRequest(
        app.as(webhookActor(request.headers)),
        request,
        h.errors
      );
    },
  };
}

async function financeStaff(h: Harness, email: string) {
  const account = await h.seed.member({ email });
  await h.seed.grant(account, { role: "finance", scope: { type: "global" } });
  return h.signIn(account);
}

function receiptLinkIn(text: string): string {
  const token = /\/receipts\/([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(text);
  if (!token) throw new Error("No receipt link in the email");
  return token[1]!;
}

describe("donations on the Preview rehearsal, Razorpay test mode and Resend (#504)", () => {
  it("a guest's donation is captured, receipted, emailed, reissued, refunded and cancelled", async () => {
    const h = await createHarness();
    await openDonations(h);
    const preview = previewRehearsal(h);

    const { donationId, checkoutToken, checkout } =
      await preview.startAndOpenOrder();
    expect(checkout).toMatchObject({
      gateway: "razorpay-test",
      publicKey: KEYS.keyId,
    });

    const paid = preview.razorpay.capture(checkout.orderId);
    const answer = await preview.webhook(checkout.orderId, paid.paymentId);
    expect(answer.status).toBe(200);
    await preview.drain();

    expect((await donationRow(h, donationId)).status).toBe("captured");
    const thanks = preview.resend.inbox(DONOR);
    expect(thanks.map((m) => m.subject)).toEqual([
      "Thank you for your donation of ₹500.00",
    ]);
    expect(preview.resend.accepted[0]!.body.from).toBe(PRODUCTION_EMAIL_FROM);
    expect(h.email.sent).toEqual([]);
    const opened = await preview.visitor.getReceiptByToken({
      token: receiptLinkIn(thanks[0]!.text),
    });
    if (!opened.ok) throw new Error(`Receipt: ${opened.error}`);
    const number = opened.receipt.snapshot.number;
    expect(number).toMatch(/^FOA-RCPT-\d{4}-000001$/);
    expect(
      await preview.visitor.payForDonation({ donationId, checkoutToken })
    ).toMatchObject({ ok: true, kind: "settled", status: "captured" });

    expect(
      await preview.visitor.requestReceiptLinkByEmail({
        email: DONOR,
        receiptNumber: number,
      })
    ).toEqual({ ok: true });
    await preview.drain();
    const [reissued] = preview.resend.inbox(DONOR);
    expect(reissued!.subject).toBe(`Your receipt ${number}`);
    expect(
      (
        await preview.visitor.getReceiptByToken({
          token: receiptLinkIn(reissued!.text),
        })
      ).ok
    ).toBe(true);

    const asker = await financeStaff(h, "finance-a@example.test");
    const approver = await financeStaff(h, "finance-b@example.test");
    const requested = await preview.app.as(asker).requestDonationRefund({
      donationId,
      reason: "The donor gave twice by mistake and asked us to return one.",
    });
    if (!requested.ok) throw new Error(JSON.stringify(requested));
    expect(
      await preview.app
        .as(approver)
        .approveRefund({ refundId: requested.refundId })
    ).toEqual({ ok: true, status: "approved" });
    await preview.drain();

    expect(
      preview.razorpay.requests.filter(
        (r) =>
          r.method === "POST" &&
          r.url.endsWith(`/v1/payments/${paid.paymentId}/refund`)
      )
    ).toHaveLength(1);
    expect((await donationRow(h, donationId)).status).toBe("refunded");
    const [notice] = preview.resend.inbox(DONOR);
    expect(notice!.subject).toBe("Your donation of ₹500.00 was refunded");
    expect(
      await preview.visitor.getReceiptByToken({
        token: receiptLinkIn(reissued!.text),
      })
    ).toMatchObject({ ok: true, receipt: { cancelledAt: expect.any(Date) } });
  });

  it("expires a pending donation Razorpay saw no payment for", async () => {
    const h = await createHarness();
    await openDonations(h);
    const preview = previewRehearsal(h);
    const { donationId } = await preview.startAndOpenOrder();

    h.clock.advance({ hours: 25 });
    expect(
      await preview.app
        .as({ kind: "system", process: "worker" })
        .expirePendingDonations()
    ).toEqual({ ok: true, expired: 1 });

    expect((await donationRow(h, donationId)).status).toBe("expired");
    expect((await batchOf(h, donationId)).status).toBe("cancelled");
    expect(preview.resend.accepted).toEqual([]);
  });

  it("sends a payment of the wrong amount to payment review, with no receipt and no email", async () => {
    const h = await createHarness();
    await openDonations(h);
    const preview = previewRehearsal(h);
    const { donationId, checkout } = await preview.startAndOpenOrder();

    const paid = preview.razorpay.capture(checkout.orderId, 40_000n);
    const answer = await preview.webhook(
      checkout.orderId,
      paid.paymentId,
      40_000n
    );
    expect(answer.status).toBe(200);
    await preview.drain();

    expect((await batchOf(h, donationId)).status).toBe("needs_review");
    expect(await h.db.select().from(paymentReviewCase)).toHaveLength(1);
    expect((await donationRow(h, donationId)).status).not.toBe("captured");
    expect(preview.resend.accepted).toEqual([]);
  });
});
