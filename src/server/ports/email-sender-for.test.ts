import { describe, expect, it } from "vitest";

import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";
import { FakeResendApi } from "@/test/fakes/resend-api";

import {
  EmailNotConfiguredError,
  EmailNotSentError,
  EmailTemplateNotAllowedError,
} from "./email";
import { readCapturedEmail } from "./email-capture";
import {
  emailSenderFor,
  emailSenderReady,
  PRODUCTION_EMAIL_TEMPLATES,
} from "./email-sender-for";

const message = { to: "asha@example.test", subject: "Notice", text: "Private" };

async function setup() {
  return { db: await createTestDb(), clock: new FakeClock() };
}

const RESEND = {
  apiKey: "re_synthetic_key_for_tests_0123456789",
  replyTo: "hello@friendsofanimals.example",
};

describe("emailSenderFor", () => {
  it.each(["local", "ci"] as const)(
    "captures application email on %s",
    async (appEnv) => {
      const deps = await setup();
      expect(emailSenderReady(appEnv)).toBe(true);
      await emailSenderFor(appEnv, deps).send(message);

      expect(await readCapturedEmail(deps, { to: message.to })).toMatchObject([
        message,
      ]);
    }
  );

  it("definitely refuses production application email without capturing it", async () => {
    const deps = await setup();
    const attempt = emailSenderFor("production", deps).send(message, {
      deliveryId: "test-delivery",
    });

    expect(emailSenderReady("production")).toBe(false);
    await expect(attempt).rejects.toBeInstanceOf(EmailTemplateNotAllowedError);
    await expect(attempt).rejects.toBeInstanceOf(EmailNotConfiguredError);
    await expect(attempt).rejects.toBeInstanceOf(EmailNotSentError);
    await expect(attempt).rejects.not.toThrow(/asha@example\.test|Private/);
    expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
  });

  it("sends only the donation messages in production", () => {
    expect([...PRODUCTION_EMAIL_TEMPLATES].toSorted()).toEqual([
      "donation.foreign_refunded",
      "donation.receipt_link",
      "donation.refunded",
      "donation.thank_you",
    ]);
  });

  it.each([...PRODUCTION_EMAIL_TEMPLATES])(
    "sends %s through Resend in production, keyed by its delivery",
    async (templateKey) => {
      const deps = await setup();
      const api = new FakeResendApi(deps.clock, RESEND.apiKey);
      await emailSenderFor("production", deps, RESEND, api.fetch).send(
        message,
        { deliveryId: "delivery-1", templateKey }
      );

      expect(api.accepted).toHaveLength(1);
      expect(api.accepted[0]).toMatchObject({
        headers: { "idempotency-key": "delivery-1" },
        body: {
          from: "Friends of Animals <receipts@friendsofanimals.dev>",
          reply_to: [RESEND.replyTo],
        },
      });
      expect(emailSenderReady("production")).toBe(false);
      expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
    }
  );

  it.each([
    ["another template", { templateKey: "entry.received.family" }],
    [
      "a recurring donation notice",
      { templateKey: "recurring_donation.activated" },
    ],
    ["a tracked message without a template", { deliveryId: "delivery-1" }],
    ["a message without a template", undefined],
  ])(
    "refuses %s in production even with Resend configured",
    async (_, options) => {
      const deps = await setup();
      const api = new FakeResendApi(deps.clock, RESEND.apiKey);
      const attempt = emailSenderFor(
        "production",
        deps,
        RESEND,
        api.fetch
      ).send(message, options);

      await expect(attempt).rejects.toBeInstanceOf(
        EmailTemplateNotAllowedError
      );
      await expect(attempt).rejects.toBeInstanceOf(EmailNotConfiguredError);
      expect(api.requests).toEqual([]);
    }
  );

  it("refuses the donation messages in production without Resend", async () => {
    const deps = await setup();
    const attempt = emailSenderFor("production", deps, {}).send(message, {
      templateKey: "donation.thank_you",
    });

    await expect(attempt).rejects.toBeInstanceOf(EmailNotConfiguredError);
    await expect(attempt).rejects.not.toBeInstanceOf(
      EmailTemplateNotAllowedError
    );
  });

  it.each(["local", "ci"] as const)(
    "captures donation messages on %s and never calls Resend",
    async (appEnv) => {
      const deps = await setup();
      const api = new FakeResendApi(deps.clock, RESEND.apiKey);
      await emailSenderFor(appEnv, deps, RESEND, api.fetch).send(message, {
        templateKey: "donation.thank_you",
      });

      expect(api.requests).toEqual([]);
      expect(await readCapturedEmail(deps, { to: message.to })).toMatchObject([
        message,
      ]);
    }
  );
});
