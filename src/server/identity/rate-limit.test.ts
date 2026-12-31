import { describe, expect, it } from "vitest";

import { createTestDb } from "@/test/db";

import {
  reserveCodeAllowance,
  reserveCodeGuess,
  reserveGoogleSignInAllowance,
  takeCodeAllowance,
} from "./rate-limit";
import { CODE_REQUEST_LIMITS } from "./settings";

// The per-IP limit is the one the caller passes: productionDeps picks it
// per environment (codeRequestLimitsFor), so a local run or a preview,
// where every E2E test asks from the CI runner's one address, isn't held
// to production's limit.

const NOW = new Date("2027-01-15T09:00:00.000Z");
const IP = "198.51.100.20";
const SECRET = "rate-limit-test-secret-0123456789abcdef";

async function askFromOneIp(perIp: number, times: number) {
  const db = await createTestDb();
  try {
    const answers = [];
    for (let i = 1; i <= times; i++) {
      answers.push(
        await takeCodeAllowance(db, {
          to: { channel: "email", key: `person-${i}@example.test` },
          ip: IP,
          now: NOW,
          secret: SECRET,
          limits: { ...CODE_REQUEST_LIMITS, perIp },
        })
      );
    }
    return answers;
  } finally {
    await db.$client.close();
  }
}

describe("takeCodeAllowance", () => {
  it("refuses one IP past the per-IP limit it is given", async () => {
    const answers = await askFromOneIp(3, 4);

    expect(answers.slice(0, 3)).toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(answers[3]).toMatchObject({ ok: false });
  });

  it("lets one IP ask for more than production's limit when given a higher limit", async () => {
    const answers = await askFromOneIp(200, CODE_REQUEST_LIMITS.perIp + 1);

    expect(answers.every((answer) => answer.ok)).toBe(true);
  });
});

describe("a school's one address", () => {
  const base = {
    ip: IP,
    now: NOW,
    secret: SECRET,
    limits: CODE_REQUEST_LIMITS,
  };

  it("fits a class of teachers signing in together, each way counted apart", async () => {
    const db = await createTestDb();
    try {
      // Thirty by email, a hundred with Google, and twenty guardians written
      // to: none of them uses up another's.
      for (let i = 0; i < CODE_REQUEST_LIMITS.perIp; i++) {
        const to = { channel: "email" as const, key: `t${i}@school.test` };
        expect(await takeCodeAllowance(db, { ...base, to })).toEqual({
          ok: true,
        });
      }
      for (let i = 0; i < CODE_REQUEST_LIMITS.googlePerIp; i++) {
        expect(
          await reserveGoogleSignInAllowance(db, { ...base, phase: "start" })
        ).toMatchObject({ ok: true });
      }
      for (let i = 0; i < CODE_REQUEST_LIMITS.guardianPerIp; i++) {
        const to = { channel: "email" as const, key: `g${i}@home.test` };
        expect(
          await takeCodeAllowance(db, { ...base, to, purpose: "guardian" })
        ).toEqual({ ok: true });
      }

      const late = { channel: "email" as const, key: "late@school.test" };
      expect(await takeCodeAllowance(db, { ...base, to: late })).toMatchObject({
        ok: false,
      });
      expect(
        await takeCodeAllowance(db, { ...base, to: late, purpose: "guardian" })
      ).toMatchObject({ ok: false });
      expect(
        await reserveGoogleSignInAllowance(db, { ...base, phase: "start" })
      ).toMatchObject({ ok: false });
    } finally {
      await db.$client.close();
    }
  });

  it("counts guardian and sign-in emails to one address together", async () => {
    const db = await createTestDb();
    const to = { channel: "email" as const, key: "parent@home.test" };
    try {
      for (let i = 0; i < CODE_REQUEST_LIMITS.perRecipient; i++) {
        await takeCodeAllowance(db, {
          ...base,
          to,
          purpose: i % 2 ? "guardian" : "sign_in",
        });
      }
      expect(await takeCodeAllowance(db, { ...base, to })).toMatchObject({
        ok: false,
      });
    } finally {
      await db.$client.close();
    }
  });
});

describe("reserveCodeGuess", () => {
  const to = { channel: "email" as const, key: "asha@example.test" };
  const base = { to, now: NOW, secret: SECRET, limits: CODE_REQUEST_LIMITS };

  it("stops one network guessing at an address, and nobody else", async () => {
    const db = await createTestDb();
    try {
      for (let i = 0; i < CODE_REQUEST_LIMITS.wrongCodesPerRecipient; i++) {
        expect(await reserveCodeGuess(db, { ...base, ip: IP })).toMatchObject({
          ok: true,
        });
      }
      expect(await reserveCodeGuess(db, { ...base, ip: IP })).toMatchObject({
        ok: false,
        retryAfterSeconds: expect.any(Number),
      });
      // Asha herself, at home, still can.
      expect(
        await reserveCodeGuess(db, { ...base, ip: "203.0.113.9" })
      ).toMatchObject({ ok: true });
      expect(
        await reserveCodeGuess(db, {
          ...base,
          ip: IP,
          to: { channel: "email", key: "ravi@example.test" },
        })
      ).toMatchObject({ ok: true });
    } finally {
      await db.$client.close();
    }
  });
});

describe("reserveCodeAllowance", () => {
  it("refunds a failed provider request once, without refunding other recipients", async () => {
    const db = await createTestDb();
    const input = (key: string) => ({
      to: { channel: "email" as const, key },
      ip: IP,
      now: NOW,
      secret: SECRET,
      limits: { ...CODE_REQUEST_LIMITS, perIp: 2, perRecipient: 1 },
    });
    try {
      const first = await reserveCodeAllowance(db, input("first@example.test"));
      if (!first.ok) throw Error("Expected an available reservation");
      expect(
        await reserveCodeAllowance(db, input("second@example.test"))
      ).toMatchObject({ ok: true });
      await Promise.all([first.refund(), first.refund()]);
      expect(
        await takeCodeAllowance(db, input("second@example.test"))
      ).toMatchObject({ ok: false });
      expect(await takeCodeAllowance(db, input("first@example.test"))).toEqual({
        ok: true,
      });
      expect(
        await takeCodeAllowance(db, input("third@example.test"))
      ).toMatchObject({ ok: false });
    } finally {
      await db.$client.close();
    }
  });

  it("refunds original windows even when the request completes after a new window begins", async () => {
    const db = await createTestDb();
    const input = (now: Date) => ({
      to: { channel: "email" as const, key: "signer@example.test" },
      ip: IP,
      now,
      secret: SECRET,
      limits: {
        ...CODE_REQUEST_LIMITS,
        perRecipient: 1,
        perRecipientPerDay: 1,
      },
    });
    const nextDay = new Date(NOW.getTime() + 86_400_000);
    try {
      const old = await reserveCodeAllowance(db, input(NOW));
      if (!old.ok) throw Error("Expected an available reservation");
      expect(await takeCodeAllowance(db, input(nextDay))).toEqual({ ok: true });
      await old.refund();
      expect(await takeCodeAllowance(db, input(nextDay))).toMatchObject({
        ok: false,
      });
    } finally {
      await db.$client.close();
    }
  });
});
