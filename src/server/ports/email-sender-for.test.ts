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
  CONTEST_EMAIL_TEMPLATES,
  DIRECT_CONTEST_EMAIL_TEMPLATES,
  PRODUCTION_EMAIL_FROM,
  PRODUCTION_EMAIL_TEMPLATES,
  emailScopeCovers,
  emailSenderFor,
  emailSenderReady,
  isValidResendFrom,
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

  it("uses RESEND_FROM when configured and falls back to PRODUCTION_EMAIL_FROM", async () => {
    const deps = await setup();
    const api = new FakeResendApi(deps.clock, RESEND.apiKey);
    const customFrom = "Friends of Animals <contests@friendsofanimals.tech>";

    await emailSenderFor(
      "production",
      deps,
      { ...RESEND, from: customFrom },
      api.fetch
    ).send(message, { templateKey: "donation.thank_you" });
    await emailSenderFor(
      "production",
      deps,
      { ...RESEND, from: undefined },
      api.fetch
    ).send(message, { templateKey: "donation.thank_you" });

    expect(api.accepted).toHaveLength(2);
    expect(api.accepted[0]?.body).toMatchObject({ from: customFrom });
    expect(api.accepted[1]?.body).toMatchObject({
      from: PRODUCTION_EMAIL_FROM,
    });
  });

  it("allows contest and direct templates under RESEND_EMAIL_SCOPE=contests while blocking contact/breach/post-pilot and empty keys", async () => {
    const deps = await setup();
    const api = new FakeResendApi(deps.clock, RESEND.apiKey);
    const sender = emailSenderFor(
      "production",
      deps,
      { ...RESEND, scope: "contests" },
      api.fetch
    );

    const allowed = [
      ...PRODUCTION_EMAIL_TEMPLATES,
      ...DIRECT_CONTEST_EMAIL_TEMPLATES,
      "identity.welcome",
      "entry.received.family",
      "guardian_consent_link",
      "privacy_request.erased",
      "certificates.family_ready",
    ];
    for (const templateKey of allowed) {
      expect(CONTEST_EMAIL_TEMPLATES.has(templateKey)).toBe(true);
      await sender.send(message, { templateKey });
    }
    expect(api.accepted).toHaveLength(allowed.length);

    for (const disallowed of [
      "contact.acknowledgement",
      "contact.new_message",
      "breach.authority_notice",
      "breach.principal_notice",
      "volunteer.application_received",
      "surveys.invitation",
      "competition_invitations.invitation",
      "recurring_donation.activated",
      "",
      "   ",
    ]) {
      await expect(
        sender.send(message, { templateKey: disallowed })
      ).rejects.toBeInstanceOf(EmailTemplateNotAllowedError);
    }
    await expect(sender.send(message)).rejects.toBeInstanceOf(
      EmailTemplateNotAllowedError
    );
    expect(api.accepted).toHaveLength(allowed.length);
  });

  it("throws EmailNotConfiguredError (not EmailTemplateNotAllowedError) for allowed contest templates without Resend creds", async () => {
    const deps = await setup();
    const sender = emailSenderFor("production", deps, { scope: "contests" });

    const allowed = sender.send(message, {
      templateKey: "guardian.teen_invitation",
    });
    await expect(allowed).rejects.toBeInstanceOf(EmailNotConfiguredError);
    await expect(allowed).rejects.not.toBeInstanceOf(
      EmailTemplateNotAllowedError
    );

    await expect(
      sender.send(message, { templateKey: "contact.acknowledgement" })
    ).rejects.toBeInstanceOf(EmailTemplateNotAllowedError);
  });

  it("allows any non-empty templateKey under RESEND_EMAIL_SCOPE=all and still refuses empty keys", async () => {
    const deps = await setup();
    const api = new FakeResendApi(deps.clock, RESEND.apiKey);
    const sender = emailSenderFor(
      "production",
      deps,
      { ...RESEND, scope: "all" },
      api.fetch
    );

    for (const templateKey of [
      "donation.thank_you",
      "guardian.teen_invitation",
      "contact.acknowledgement",
      "breach.authority_notice",
      "volunteer.application_received",
    ]) {
      await sender.send(message, { templateKey });
    }
    expect(api.accepted).toHaveLength(5);

    for (const options of [
      undefined,
      {},
      { templateKey: "" },
      { templateKey: "   " },
    ]) {
      await expect(sender.send(message, options)).rejects.toBeInstanceOf(
        EmailTemplateNotAllowedError
      );
    }
    expect(api.accepted).toHaveLength(5);
  });
});

describe("isValidResendFrom", () => {
  it.each([
    "receipts@friendsofanimals.dev",
    "Friends of Animals <receipts@friendsofanimals.tech>",
    '"Friends, of Animals" <hello@friendsofanimals.tech>',
  ])("accepts %s", (value) => {
    expect(isValidResendFrom(value)).toBe(true);
  });

  it.each([
    "",
    "   ",
    " receipts@friendsofanimals.dev",
    "receipts@friendsofanimals.dev ",
    "not-an-email",
    "Friends of Animals <not-an-email>",
    "<receipts@friendsofanimals.dev>",
    "Friends, Animals <receipts@friendsofanimals.dev>",
    "Friends; Animals <receipts@friendsofanimals.dev>",
    "Friends\r\nBcc: evil@example.com <receipts@friendsofanimals.dev>",
    "Friends\n<receipts@friendsofanimals.dev>",
    "Friends <a@b.com> <c@d.com>",
  ])("rejects %j", (value) => {
    expect(isValidResendFrom(value)).toBe(false);
  });
});

describe("emailScopeCovers and emailSenderReady", () => {
  it("orders production scopes fail-closed while keeping non-production always ready", () => {
    for (const appEnv of ["local", "ci"] as const) {
      expect(emailScopeCovers(appEnv, "donations", "all")).toBe(true);
      expect(emailSenderReady(appEnv)).toBe(true);
      expect(emailSenderReady(appEnv, {}, "all")).toBe(true);
    }

    expect(emailScopeCovers("production", undefined, "donations")).toBe(true);
    expect(emailScopeCovers("production", undefined, "contests")).toBe(false);
    expect(emailScopeCovers("production", "contests", "donations")).toBe(true);
    expect(emailScopeCovers("production", "contests", "contests")).toBe(true);
    expect(emailScopeCovers("production", "contests", "all")).toBe(false);
    expect(emailScopeCovers("production", "all", "all")).toBe(true);

    expect(emailSenderReady("production")).toBe(false);
    expect(emailSenderReady("production", RESEND)).toBe(false);
    expect(emailSenderReady("production", RESEND, "donations")).toBe(true);
    expect(
      emailSenderReady("production", { ...RESEND, scope: "contests" })
    ).toBe(true);
    expect(
      emailSenderReady("production", { ...RESEND, scope: "contests" }, "all")
    ).toBe(false);
    expect(
      emailSenderReady("production", { ...RESEND, scope: "all" }, "all")
    ).toBe(true);
    expect(emailSenderReady("production", { scope: "contests" })).toBe(false);
    expect(emailSenderReady("production", { scope: "all" })).toBe(false);
  });
});
