import { describe, expect, it } from "vitest";

import { FakeClock } from "@/test/fakes/clock";
import { FakeResendApi, resendError } from "@/test/fakes/resend-api";

import { EmailNotSentError } from "./email";
import { emailSenderContract } from "./email.contract";
import { RESEND_EMAILS_URL, resendEmailSender } from "./email-resend";

const API_KEY = "re_synthetic_key_for_tests_0123456789";
const config = {
  apiKey: API_KEY,
  from: "Friends of Animals <receipts@friendsofanimals.dev>",
  replyTo: "hello@friendsofanimals.example",
};
const message = {
  to: "asha@example.test",
  subject: "Thank you",
  text: "Private receipt link",
};

function setup() {
  const clock = new FakeClock();
  const api = new FakeResendApi(clock, API_KEY);
  return { clock, api, sender: resendEmailSender(config, api.fetch) };
}

emailSenderContract("resendEmailSender", async () => {
  const { clock, api, sender } = setup();
  return { sender, inbox: async (to) => api.inbox(to), clock };
});

describe("resendEmailSender", () => {
  it("posts to Resend's send endpoint", () => {
    expect(RESEND_EMAILS_URL).toBe("https://api.resend.com/emails");
  });

  it("sends from FOA's receipts address with FOA's reply-to address", async () => {
    const { api, sender } = setup();
    await sender.send(message);

    expect(api.requests[0]?.body).toMatchObject({
      from: "Friends of Animals <receipts@friendsofanimals.dev>",
      to: ["asha@example.test"],
      reply_to: ["hello@friendsofanimals.example"],
    });
  });

  it("passes the delivery ID as Resend's idempotency key, so a retry sends once", async () => {
    const { api, sender } = setup();
    await sender.send(message, { deliveryId: "delivery-1" });
    await sender.send(message, { deliveryId: "delivery-1" });

    expect(api.requests[0]?.headers["idempotency-key"]).toBe("delivery-1");
    expect(api.accepted).toHaveLength(1);
  });

  it("sends no idempotency key without a delivery ID", async () => {
    const { api, sender } = setup();
    await sender.send(message);

    expect(api.requests[0]?.headers).not.toHaveProperty("idempotency-key");
  });

  it("leaves a retry whose body changed uncertain: Resend may keep a refused request's key", async () => {
    // A thank-you retried after a failure mints a new receipt link, so its
    // body differs. Resend answers 409 invalid_idempotent_request whether
    // the first attempt was sent or (its docs don't rule it out) refused.
    const { api, sender } = setup();
    await sender.send(message, { deliveryId: "delivery-1" });
    const retry = sender.send(
      { ...message, text: "Another link" },
      { deliveryId: "delivery-1" }
    );

    await expect(retry).rejects.toThrow(/409 invalid_idempotent_request/);
    await expect(retry).rejects.not.toBeInstanceOf(EmailNotSentError);
    expect(api.accepted).toHaveLength(1);
  });

  it.each([
    [400, "validation_error"],
    [401, "missing_api_key"],
    [403, "validation_error"],
    [422, "missing_required_field"],
    [429, "rate_limit_exceeded"],
    [429, "daily_quota_exceeded"],
  ])("treats HTTP %i %s as a definite refusal", async (status, name) => {
    const { api, sender } = setup();
    api.failNext(resendError(status, name, "asha@example.test refused"));
    const attempt = sender.send(message, { deliveryId: "delivery-1" });

    await expect(attempt).rejects.toBeInstanceOf(EmailNotSentError);
    await expect(attempt).rejects.toThrow(new RegExp(`${status}.*${name}`));
  });

  it.each([
    ["HTTP 500", () => resendError(500, "application_error", "boom")],
    ["HTTP 503", () => resendError(503, "service_unavailable", "down")],
    [
      "a concurrent request with the same key",
      () => resendError(409, "concurrent_idempotent_requests", "in progress"),
    ],
    ["a network failure", () => new TypeError("fetch failed")],
  ])("leaves %s uncertain, not a definite refusal", async (_, failure) => {
    const { api, sender } = setup();
    api.failNext(failure());
    const attempt = sender.send(message, { deliveryId: "delivery-1" });

    await expect(attempt).rejects.toThrow(/Resend/);
    await expect(attempt).rejects.not.toBeInstanceOf(EmailNotSentError);
  });

  it("never names the address, the body or the key in its errors", async () => {
    const { api, sender } = setup();
    api.failNext(
      resendError(422, "validation_error", `Invalid to: asha@example.test`)
    );
    const attempt = sender.send(message);

    await expect(attempt).rejects.not.toThrow(
      /asha@example\.test|Private|re_synthetic/
    );
  });
});
