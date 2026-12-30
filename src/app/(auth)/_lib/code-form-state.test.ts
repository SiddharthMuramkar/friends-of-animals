import { describe, expect, it } from "vitest";

import {
  afterFailure,
  afterRequest,
  afterVerify,
  START,
  waitFor,
} from "./code-form-state";

const asha = { contact: "asha@example.test", name: "Asha Rao" };

describe("afterRequest", () => {
  it("moves on to the code once it is sent", () => {
    expect(afterRequest("email", { ok: true }, asha)).toEqual({
      step: "code",
      ...asha,
      sent: true,
    });
  });

  it("stays on the email step and marks the fields that were wrong", () => {
    expect(
      afterRequest(
        "email",
        { ok: false, error: "invalid_input", fields: ["email"] },
        asha
      )
    ).toEqual({ step: "contact", ...asha, fieldErrors: { contact: true } });
  });

  it("says how many minutes to wait when rate limited, rounded up", () => {
    expect(
      afterRequest(
        "email",
        { ok: false, error: "rate_limited", retryAfterSeconds: 61 },
        asha
      )
    ).toEqual({
      step: "contact",
      ...asha,
      alert: "rate_limited",
      retryAfterMinutes: 2,
    });
  });
});

describe("afterRequest, when the visitor is refused", () => {
  it.each([
    "human_check_failed",
    "blocked",
    "email_challenge",
    "sms_challenge",
  ] as const)("explains %s where the form was", (error) => {
    for (const from of ["contact", "code"] as const) {
      expect(afterRequest("email", { ok: false, error }, asha, from)).toEqual({
        step: from,
        ...asha,
        alert: error,
      });
    }
  });
});

describe("afterRequest, while email sign-in is off", () => {
  it("goes back to the email step and says so, from either step", () => {
    for (const from of ["contact", "code"] as const) {
      expect(
        afterRequest(
          "email",
          { ok: false, error: "email_disabled" },
          asha,
          from
        )
      ).toEqual({ step: "contact", ...asha, alert: "email_disabled" });
    }
  });
});

describe("afterRequest, for a new code asked for on the code step", () => {
  it("stays on the code step when it is refused: the last code still works", () => {
    expect(
      afterRequest(
        "email",
        { ok: false, error: "rate_limited", retryAfterSeconds: 600 },
        asha,
        "code"
      )
    ).toEqual({
      step: "code",
      ...asha,
      alert: "rate_limited",
      retryAfterMinutes: 10,
    });
  });

  it("moves on to the code, as from the first step, once it is sent", () => {
    expect(afterRequest("email", { ok: true }, asha, "code")).toEqual({
      step: "code",
      ...asha,
      sent: true,
    });
  });
});

describe("afterFailure", () => {
  it("stays on the step the form was showing", () => {
    expect(afterFailure("code", asha)).toEqual({
      step: "code",
      ...asha,
      alert: "failed",
    });
    expect(afterFailure("contact", asha)).toEqual({
      step: "contact",
      ...asha,
      alert: "failed",
    });
  });
});

describe("afterVerify", () => {
  const onCode = { step: "code" as const, ...asha, sent: true };

  it("marks a wrong code on the code field", () => {
    expect(
      afterVerify("email", { ok: false, error: "code_invalid" }, onCode)
    ).toEqual({ step: "code", ...asha, fieldErrors: { code: true } });
  });

  it.each([
    "code_expired",
    "too_many_attempts",
    "no_account",
    "account_suspended",
    "blocked",
    "email_challenge",
    "sms_challenge",
  ] as const)("explains %s for the whole form", (error) => {
    expect(afterVerify("email", { ok: false, error }, onCode)).toEqual({
      step: "code",
      ...asha,
      alert: error,
    });
  });

  it("tells too many wrong codes apart from too many codes asked for", () => {
    expect(
      afterVerify(
        "email",
        { ok: false, error: "rate_limited", retryAfterSeconds: 125 },
        onCode
      )
    ).toEqual({
      step: "code",
      ...asha,
      alert: "wrong_codes",
      retryAfterMinutes: 3,
    });
  });

  it("marks a missing name or a malformed code", () => {
    expect(
      afterVerify(
        "email",
        { ok: false, error: "invalid_input", fields: ["name", "code"] },
        onCode
      )
    ).toEqual({
      step: "code",
      ...asha,
      fieldErrors: { name: true, code: true },
    });
  });

  it("goes back to the email step when email sign-in was switched off meanwhile", () => {
    expect(
      afterVerify("email", { ok: false, error: "email_disabled" }, onCode)
    ).toEqual({ step: "contact", ...asha, alert: "email_disabled" });
  });
});

describe("the messages consent box", () => {
  const ticked = {
    ...asha,
    messagesConsent: "01938a00-0000-7000-8000-000000000c01",
  };

  it("stays ticked from the email step through the code step", () => {
    const onCode = afterRequest("email", { ok: true }, ticked);
    expect(onCode).toEqual({ step: "code", ...ticked, sent: true });
    expect(
      afterVerify("email", { ok: false, error: "code_invalid" }, onCode)
    ).toEqual({ step: "code", ...ticked, fieldErrors: { code: true } });
    expect(afterFailure("code", ticked)).toEqual({
      step: "code",
      ...ticked,
      alert: "failed",
    });
  });
});

describe("waitFor", () => {
  it("counts a wait of an hour or less in minutes", () => {
    expect(waitFor(2)).toEqual({ minutes: 2 });
    expect(waitFor(60)).toEqual({ minutes: 60 });
  });

  it("counts a longer wait (the day's limit) in hours, rounded up", () => {
    expect(waitFor(61)).toEqual({ hours: 2 });
    expect(waitFor(600)).toEqual({ hours: 10 });
  });

  it("says 15 minutes, one window, when the wait is unknown", () => {
    expect(waitFor(undefined)).toEqual({ minutes: 15 });
  });
});

describe("START", () => {
  it("asks for the email address first", () => {
    expect(START).toEqual({ step: "contact", contact: "", name: "" });
  });
});
