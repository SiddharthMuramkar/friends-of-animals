import { expect, it } from "vitest";

import {
  schoolWithStudents,
  guardianEmail,
} from "@/server/modules/payments/testing";
import { createHarness, type Harness } from "@/test/harness";
import { solvedHumanCheck } from "@/test/human-check";

import {
  loadGuardianWithdrawal,
  refusalMessage,
  requestView,
} from "./outcomes";

async function requestCode(h: Harness, email: string) {
  const visitor = h.visitor();
  const humanCheck = await solvedHumanCheck(h, visitor);
  return h.as(visitor).requestGuardianWithdrawalCode({ email, humanCheck });
}

async function sessionFor(h: Harness, email: string) {
  await requestCode(h, email);
  const verified = await h.as(h.visitor()).verifyGuardianWithdrawalCode({
    email,
    code: h.email.codeFor(email)!,
  });
  if (!verified.ok) throw new Error(verified.error);
  return verified.sessionToken;
}

it("answers a recorded, an unknown and an undeliverable address alike", async () => {
  const h = await createHarness();
  await schoolWithStudents(h, { students: 2 });
  const shown = "someone@example.test";

  const recorded = requestView(
    await requestCode(h, guardianEmail(1)),
    shown,
    "email"
  );
  const unknown = requestView(
    await requestCode(h, "nobody@example.test"),
    shown,
    "email"
  );
  h.email.failNext(1);
  const undeliverable = requestView(
    await requestCode(h, guardianEmail(2)),
    shown,
    "email"
  );

  expect(recorded).toEqual({
    step: "code",
    email: shown,
    message:
      "We’ve sent a six-digit code to someone@example.test. It works for 10 minutes. If it hasn’t arrived in a few minutes, check your spam folder or send a new code.",
    keepsProof: false,
  });
  expect(unknown).toEqual(recorded);
  expect(undeliverable).toEqual(recorded);
});

it("keeps the step and says what to do when a code can't be sent", () => {
  const email = "guardian@example.test";
  expect(
    requestView(
      {
        ok: false,
        error: "rate_limited",
        retryAfter: new Date("2027-01-15T05:00:00Z"),
      },
      email,
      "code"
    )
  ).toEqual({
    step: "code",
    email,
    error: true,
    message:
      "Too many code requests. Try again at 15 January 2027 at 10:30 am IST.",
    keepsProof: true,
  });
  expect(
    requestView(
      { ok: false, error: "invalid_input", fields: ["email"] },
      email,
      "email"
    )
  ).toMatchObject({
    step: "email",
    keepsProof: true,
    message: "Enter a valid email address.",
  });
  // A malformed proof can't be redeemed: the island solves a new one.
  expect(
    requestView(
      { ok: false, error: "invalid_input", fields: ["humanCheck"] },
      email,
      "email"
    )
  ).toMatchObject({
    keepsProof: false,
    message:
      "We couldn’t confirm this request came from a person. Press Send a code again.",
  });
  // A refused check spent its proof; so may a failure.
  expect(
    requestView({ ok: false, error: "human_check_failed" }, email, "email")
  ).toMatchObject({
    step: "email",
    keepsProof: false,
    message:
      "We couldn’t confirm this request came from a person. Press Send a code again.",
  });
  expect(requestView("failed", email, "email")).toMatchObject({
    step: "email",
    keepsProof: false,
    message: "Something went wrong. Please try again.",
  });
});

it("explains wrong, expired and locked codes, and ended sessions", () => {
  expect(
    refusalMessage({ ok: false, error: "wrong_code", attemptsLeft: 2 })
  ).toBe("That code didn’t match. 2 attempts left.");
  expect(
    refusalMessage({ ok: false, error: "wrong_code", attemptsLeft: 0 })
  ).toBe("That code didn’t match. Request a new code.");
  expect(refusalMessage({ ok: false, error: "code_locked" })).toBe(
    "Too many wrong tries for this code. Request a new code."
  );
  expect(refusalMessage({ ok: false, error: "code_expired" })).toBe(
    "This code has expired or has already been used. Request a new code."
  );
  expect(
    refusalMessage({ ok: false, error: "invalid_input", fields: ["code"] })
  ).toBe("Enter the six-digit code and try again.");
  expect(refusalMessage({ ok: false, error: "not_verified" })).toBe(
    "Your time to withdraw has ended. Request a new code to continue."
  );
  expect(refusalMessage("failed")).toBe(
    "Something went wrong. Please try again."
  );
});

it("points a malformed withdrawal at the page, not at the guardian", () => {
  expect(
    refusalMessage({
      ok: false,
      error: "invalid_input",
      fields: ["childId", "purpose"],
    })
  ).toBe(
    "We couldn’t find that child under your email address. Reload the page and try again."
  );
  expect(
    refusalMessage({
      ok: false,
      error: "invalid_input",
      fields: ["sessionToken"],
    })
  ).toBe("Your time to withdraw has ended. Request a new code to continue.");
});

it("loads the page's step from availability and the session cookie", async () => {
  const closed = await createHarness({
    appEnv: "production",
    emailReady: false,
  });
  expect(
    await loadGuardianWithdrawal(closed.as(closed.visitor()), "z".repeat(43))
  ).toEqual({ step: "unavailable" });

  const h = await createHarness();
  await schoolWithStudents(h, { students: 1 });
  const app = h.as(h.visitor());
  expect(await loadGuardianWithdrawal(app, undefined)).toEqual({
    step: "request",
  });
  expect(await loadGuardianWithdrawal(app, "z".repeat(43))).toEqual({
    step: "request",
  });

  const sessionToken = await sessionFor(h, guardianEmail(1));
  expect(await loadGuardianWithdrawal(app, sessionToken)).toEqual({
    step: "verified",
    children: [
      {
        childId: expect.any(String),
        firstName: "Student",
        schoolName: "Test School",
        participation: true,
        publicDisplay: false,
      },
    ],
    expiresAt: expect.any(Date),
  });

  // Past its 15 minutes, the session asks for a new code.
  h.clock.advance({ minutes: 15 });
  expect(await loadGuardianWithdrawal(app, sessionToken)).toEqual({
    step: "request",
  });
});
