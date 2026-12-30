import { describe, expect, it, vi } from "vitest";

import { SIGN_IN_CODE } from "@/server/identity/settings";

import { withText } from "./code-form-action";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const EMAIL_CHANNEL = {
  channel: "email" as const,
  messages: "auth.form" as const,
  shown: (contact: string) => contact,
};

const CONTACT = "asha@example.test";

describe("withText code-request hints", () => {
  it("omits the repeated email address from the code hint right after a successful sign-in code request", async () => {
    const view = await withText(
      EMAIL_CHANNEL,
      { step: "code", contact: CONTACT, name: "", sent: true },
      "sign-in"
    );

    expect(view.text.sent).toContain(CONTACT);
    expect(view.text.codeHint).toBe(
      `Enter the code from your email. It works for ${SIGN_IN_CODE.lifetimeMinutes} minutes.`
    );
    expect(view.text.codeHint).not.toContain(CONTACT);
  });

  it("reminds sign-in visitors which email holds the code when the sent alert is no longer shown", async () => {
    const wrongCode = await withText(
      EMAIL_CHANNEL,
      {
        step: "code",
        contact: CONTACT,
        name: "",
        fieldErrors: { code: true },
      },
      "sign-in"
    );

    expect(wrongCode.text.sent).toBeUndefined();
    expect(wrongCode.text.codeHint).toContain(CONTACT);
    expect(wrongCode.text.codeHint).toContain(
      `${SIGN_IN_CODE.lifetimeMinutes} minutes`
    );

    const rateLimited = await withText(
      EMAIL_CHANNEL,
      {
        step: "code",
        contact: CONTACT,
        name: "",
        alert: "rate_limited",
        retryAfterMinutes: 10,
      },
      "sign-in"
    );
    expect(rateLimited.text.sent).toBeUndefined();
    expect(rateLimited.text.codeHint).toContain(CONTACT);
  });

  it("never repeats the email address in sign-up code hints on request or retry", async () => {
    const sent = await withText(
      EMAIL_CHANNEL,
      { step: "code", contact: CONTACT, name: "Asha Rao", sent: true },
      "sign-up"
    );
    expect(sent.text.sent).toContain(CONTACT);
    expect(sent.text.codeHint).not.toContain(CONTACT);
    expect(sent.text.codeHint).toContain(
      `${SIGN_IN_CODE.lifetimeMinutes} minutes`
    );

    const retry = await withText(
      EMAIL_CHANNEL,
      {
        step: "code",
        contact: CONTACT,
        name: "Asha Rao",
        fieldErrors: { code: true },
      },
      "sign-up"
    );
    expect(retry.text.sent).toBeUndefined();
    expect(retry.text.codeHint).not.toContain(CONTACT);
  });
});

describe("withText alerts", () => {
  it.each([
    ["wrong_codes", "too many wrong codes. Try again in 3 minutes."],
    ["human_check_failed", "Please press the button again."],
    ["blocked", "Try another network"],
    ["email_challenge", "one more check by email"],
    ["sms_challenge", "one more check by text message"],
    ["account_suspended", "This account has been suspended"],
  ] as const)(
    "says what happened and what to do for %s",
    async (alert, words) => {
      const view = await withText(
        EMAIL_CHANNEL,
        {
          step: "code",
          contact: CONTACT,
          name: "",
          alert,
          retryAfterMinutes: 3,
        },
        "sign-in"
      );
      expect(view.text.alert).toContain(words);
    }
  );
});
