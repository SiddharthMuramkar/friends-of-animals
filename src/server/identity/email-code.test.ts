import { count, eq } from "drizzle-orm";
import { inspect } from "node:util";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createApp } from "@/server/app";
import { otpRateLimit, user, verification } from "@/server/db/schema";
import { fakeIdentityProvider } from "@/server/ports/identity-provider-fake";
import { SEED_ACCOUNTS } from "@/server/seed";
import { createHarness, type Harness } from "@/test/harness";
import { emailCodeProof } from "@/test/human-check";

import { CODE_REQUEST_LIMITS } from "./settings";

const ASHA = "asha@example.test";

/** The code in the newest email to `address`; fails the test if none. */
function codeFor(h: Harness, address: string): string {
  const code = h.email.codeFor(address);
  if (!code) throw new Error(`No code was emailed to ${address}`);
  return code;
}

/** Everything written to the console from now until the test ends. */
function captureConsole(): () => string {
  const lines: string[] = [];
  for (const method of ["debug", "info", "log", "warn", "error"] as const) {
    const spy = vi.spyOn(console, method).mockImplementation((...args) => {
      lines.push(args.map((arg) => inspect(arg, { depth: 5 })).join(" "));
    });
    onTestFinished(() => spy.mockRestore());
  }
  return () => lines.join("\n");
}

async function accountCount(h: Harness) {
  const [row] = await h.db.select({ n: count() }).from(user);
  return row?.n;
}

describe("requestEmailCode", () => {
  it("emails a 6-digit code that lasts 10 minutes", async () => {
    const h = await createHarness();

    const result = await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    expect(result).toEqual({ ok: true });
    expect(codeFor(h, ASHA)).toMatch(/^\d{6}$/);
    expect(h.email.lastTo(ASHA)?.text).toContain("10 minutes");
  });

  it("refuses an address that isn't an email", async () => {
    const h = await createHarness();

    const result = await h.as(h.visitor()).requestEmailCode({
      humanCheck: await emailCodeProof(h),
      email: "not an email",
    });

    expect(result).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["email"],
    });
    expect(h.email.sent).toEqual([]);
  });

  it("stores only keyed request counters, never WorkOS sign-in codes", async () => {
    const h = await createHarness();

    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    expect(await h.db.$count(verification)).toBe(0);
    const rows = await h.db.select().from(otpRateLimit);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(ASHA);
  });

  it("asks a sign-up for a name before sending a code", async () => {
    const h = await createHarness();

    const result = await h.as(h.visitor()).requestEmailCode({
      humanCheck: await emailCodeProof(h),
      intent: "sign-up",
      name: "  ",
      email: ASHA,
    });

    expect(result).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["name"],
    });
    expect(h.email.sent).toEqual([]);
  });

  it("sends a sign-up its code once it has a name", async () => {
    const h = await createHarness();

    const result = await h.as(h.visitor()).requestEmailCode({
      humanCheck: await emailCodeProof(h),
      intent: "sign-up",
      name: "Asha",
      email: ASHA,
    });

    expect(result).toEqual({ ok: true });
    expect(codeFor(h, ASHA)).toMatch(/^\d{6}$/);
  });

  it("refuses a 6th code for one address within 15 minutes", async () => {
    const h = await createHarness();
    for (let i = 0; i < 5; i++) {
      expect(
        await h.as(h.visitor()).requestEmailCode({
          humanCheck: await emailCodeProof(h),
          email: ASHA,
        })
      ).toEqual({ ok: true });
      h.clock.advance({ minutes: 1 });
    }

    const sixth = await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    // The window opened at 04:30:00 and it is now 04:35:00.
    expect(sixth).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: 600,
    });
    expect(h.email.sent).toHaveLength(5);
  });

  it("refuses a 21st code for one address in a day", async () => {
    const h = await createHarness();
    for (let i = 0; i < 20; i++) {
      expect(
        await h.as(h.visitor()).requestEmailCode({
          humanCheck: await emailCodeProof(h),
          email: ASHA,
        })
      ).toEqual({ ok: true });
      h.clock.advance({ minutes: 15 });
    }

    const refused = await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    h.clock.set("2027-01-16T00:00:00.000Z");
    const nextDay = await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    // 20 codes, one every 15 minutes from 04:30, so it is now 09:30 UTC;
    // the day's count starts again at midnight UTC, 14.5 hours on.
    expect(refused).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: 52_200,
    });
    expect(nextDay).toEqual({ ok: true });
    expect(h.email.sent).toHaveLength(21);
  });

  it("reports the longer wait when the window and the day are both full", async () => {
    const h = await createHarness();
    // 15 codes, one per 15-minute window from 04:30, then 5 more in the
    // window that opens at 08:15: 20 today, and that window full too.
    for (let i = 0; i < 15; i++) {
      await h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
      h.clock.advance({ minutes: 15 });
    }
    for (let i = 0; i < 5; i++) {
      await h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
      h.clock.advance({ minutes: 1 });
    }
    expect(h.email.sent).toHaveLength(20);

    const refused = await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    // It is 08:20 UTC. The window reopens at 08:30, but the day only at
    // midnight UTC, 15 h 40 min on: waiting 10 minutes would not be enough.
    expect(refused).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: 56_400,
    });
  });

  it("counts an address however it is typed", async () => {
    const h = await createHarness();
    for (const email of [ASHA, "ASHA@example.test", " Asha@Example.Test "]) {
      await h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email });
      await h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email });
    }
    expect(h.email.sent).toHaveLength(3);
  });

  it("sends codes again once the window has passed", async () => {
    const h = await createHarness();
    for (let i = 0; i < 6; i++) {
      await h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    }

    h.clock.advance({ minutes: 15 });

    expect(
      await h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA })
    ).toEqual({
      ok: true,
    });
  });

  it("sends a whole staff room behind one address its codes, then refuses more", async () => {
    const h = await createHarness();
    const sameIp = h.visitor({ ip: "198.51.100.20" });
    for (let i = 1; i <= CODE_REQUEST_LIMITS.perIp; i++) {
      expect(
        await h.as(sameIp).requestEmailCode({
          humanCheck: await emailCodeProof(h),
          email: `p${i}@example.test`,
        })
      ).toEqual({ ok: true });
    }

    const refused = await h.as(sameIp).requestEmailCode({
      humanCheck: await emailCodeProof(h),
      email: "one-more@example.test",
    });
    const otherIp = await h
      .as(h.visitor({ ip: "198.51.100.21" }))
      .requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: "one-more@example.test",
      });

    expect(refused).toMatchObject({ ok: false, error: "rate_limited" });
    expect(otherIp).toEqual({ ok: true });
  });

  it("counts every address in one IPv6 /64 network as one IP", async () => {
    const h = await createHarness();
    for (let i = 1; i <= CODE_REQUEST_LIMITS.perIp; i++) {
      const ip = `2001:db8:1:2::${i.toString(16)}`;
      await h.as(h.visitor({ ip })).requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: `p${i}@example.test`,
      });
    }

    const sameNetwork = await h
      .as(h.visitor({ ip: "2001:db8:1:2:ffff:ffff:ffff:fffe" }))
      .requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: "one-more@example.test",
      });
    const otherNetwork = await h
      .as(h.visitor({ ip: "2001:db8:1:3::1" }))
      .requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: "one-more@example.test",
      });

    expect(sameNetwork).toMatchObject({ ok: false, error: "rate_limited" });
    expect(otherNetwork).toEqual({ ok: true });
  });

  it("counts an IPv4-mapped IPv6 address as its IPv4 address", async () => {
    const h = await createHarness();
    for (let i = 1; i <= CODE_REQUEST_LIMITS.perIp; i++) {
      await h.as(h.visitor({ ip: "198.51.100.20" })).requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: `p${i}@example.test`,
      });
    }

    const mapped = await h
      .as(h.visitor({ ip: "::ffff:198.51.100.20" }))
      .requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: "one-more@example.test",
      });

    expect(mapped).toMatchObject({ ok: false, error: "rate_limited" });
  });

  it("sends no code without a fresh human check, whatever the address", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const refused = { ok: false, error: "human_check_failed" };
    const used = await emailCodeProof(h);
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: used, email: "first@example.test" });

    for (const email of [member.email, "nobody@example.test"]) {
      for (const request of [
        { email },
        { intent: "sign-up", name: "Asha", email } as const,
      ]) {
        const visitor = h.as(h.visitor());
        expect(await visitor.requestEmailCode(request)).toEqual(refused);
        expect(
          await visitor.requestEmailCode({ ...request, humanCheck: used })
        ).toEqual(refused);
        expect(
          await visitor.requestEmailCode({
            ...request,
            humanCheck: { token: "made-up", nonce: 1 },
          })
        ).toEqual(refused);
      }
    }
    expect(h.email.sent).toHaveLength(1);
  });

  it("keeps the proof for a second try when the address was mistyped", async () => {
    const h = await createHarness();
    const humanCheck = await emailCodeProof(h);
    const visitor = h.as(h.visitor());
    expect(
      await visitor.requestEmailCode({ humanCheck, email: "asha@" })
    ).toMatchObject({ error: "invalid_input" });
    expect(await visitor.requestEmailCode({ humanCheck, email: ASHA })).toEqual(
      { ok: true }
    );
  });

  it.each(["blocked", "email_challenge", "sms_challenge"] as const)(
    "passes on a Radar %s as itself, and counts the try",
    async (error) => {
      const h = await createHarness();
      const seen: unknown[] = [];
      const app = createApp({
        ...h.deps,
        identityProvider: {
          ...h.deps.identityProvider!,
          requestCode: async (_email, visitor) => {
            seen.push(visitor);
            return { ok: false, error };
          },
        },
      });
      const visitor = h.visitor({
        ip: "198.51.100.20",
        userAgent: "Test Browser",
      });
      expect(
        await app.as(visitor).requestEmailCode({
          humanCheck: await emailCodeProof(h),
          email: ASHA,
        })
      ).toEqual({ ok: false, error });
      expect(seen).toEqual([
        { ip: "198.51.100.20", userAgent: "Test Browser" },
      ]);
      expect(h.errors.reported).toEqual([]);
      const counts = await h.db
        .select({ count: otpRateLimit.count })
        .from(otpRateLimit);
      expect(counts.some((entry) => entry.count > 0)).toBe(true);
    }
  );

  it("fails, and says so, when the code can't be sent", async () => {
    const h = await createHarness();
    h.email.failNext(1);

    await expect(
      h
        .as(h.visitor())
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA })
    ).resolves.toEqual({ ok: false, error: "provider_unavailable" });
    expect(h.email.sent).toEqual([]);
    const allowances = await h.db
      .select({ count: otpRateLimit.count })
      .from(otpRateLimit);
    expect(allowances.every((entry) => entry.count === 0)).toBe(true);
    expect(h.errors.reported).toHaveLength(1);
  });

  it("logs neither the address nor the code when a send fails", async () => {
    const h = await createHarness();
    const identityProvider = fakeIdentityProvider({
      now: () => h.clock.now(),
      captureCode: async (address, code) => {
        throw new Error(`insert failed, params: ${address},${code}`);
      },
    });
    const app = createApp({ ...h.deps, identityProvider });
    const logged = captureConsole();

    await app
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA })
      .catch(() => {});

    expect(logged()).not.toContain(ASHA);
    expect(logged()).not.toMatch(/\d{6}/);
    expect(h.errors.reported).toHaveLength(1);
    expect(JSON.stringify(h.errors.reported)).not.toContain(ASHA);
  });

  it("is not for someone already signed in", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const signedIn = await h.signIn(member);

    await expect(
      h
        .as(signedIn)
        .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA })
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("verifyEmailCode", () => {
  it("signs a visitor up and in with the emailed code", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-up",
      name: "Asha Rao",
      email: ASHA,
      code: codeFor(h, ASHA),
    });

    expect(result).toMatchObject({ ok: true, isNewAccount: true });
    const actor = await h.currentActor();
    expect(actor).toMatchObject({
      kind: "user",
      userId: result.ok ? result.userId : "",
    });
    const [account] = await h.db
      .select()
      .from(user)
      .where(eq(user.email, ASHA));
    expect(account).toMatchObject({ name: "Asha Rao", emailVerified: true });
  });

  it("signs a returning member in to the same account", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    await h.as(h.visitor()).requestEmailCode({
      humanCheck: await emailCodeProof(h),
      email: member.email,
    });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-in",
      email: member.email,
      code: codeFor(h, member.email),
    });

    expect(result).toEqual({
      ok: true,
      userId: member.id,
      isNewAccount: false,
    });
    expect(await h.currentActor()).toMatchObject({ userId: member.id });
    expect(await accountCount(h)).toBe(1);
  });

  it("signs in, not up, when someone signs up with an address that has an account", async () => {
    const h = await createHarness();
    const member = await h.seed.member({ name: "Ravi Kumar" });
    await h.as(h.visitor()).requestEmailCode({
      humanCheck: await emailCodeProof(h),
      email: member.email,
    });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-up",
      name: "Someone Else",
      email: member.email,
      code: codeFor(h, member.email),
    });

    expect(result).toEqual({
      ok: true,
      userId: member.id,
      isNewAccount: false,
    });
    const [account] = await h.db
      .select()
      .from(user)
      .where(eq(user.id, member.id));
    expect(account?.name).toBe("Ravi Kumar");
  });

  it("sends someone without an account to sign up, and creates none", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-in",
      email: ASHA,
      code: codeFor(h, ASHA),
    });

    expect(result).toEqual({ ok: false, error: "no_account" });
    expect(await accountCount(h)).toBe(0);
    expect((await h.currentActor()).kind).toBe("visitor");
  });

  it("tells nobody without the code whether an address has an account", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    const wrong = codeFor(h, ASHA) === "000000" ? "111111" : "000000";

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-in",
      email: ASHA,
      code: wrong,
    });

    expect(result).toEqual({ ok: false, error: "code_invalid" });
  });

  it("accepts a code until 10 minutes have passed", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    h.clock.advance({ minutes: 9, seconds: 59 });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-up",
      name: "Asha Rao",
      email: ASHA,
      code: codeFor(h, ASHA),
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a code after 10 minutes", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    h.clock.advance({ minutes: 10, seconds: 1 });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-up",
      name: "Asha Rao",
      email: ASHA,
      code: codeFor(h, ASHA),
    });

    expect(result).toEqual({ ok: false, error: "code_expired" });
    expect(await accountCount(h)).toBe(0);
  });

  it("locks a code after three wrong guesses", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    const right = codeFor(h, ASHA);
    const wrong = right === "000000" ? "111111" : "000000";
    const attempt = (code: string) =>
      h.as(h.visitor()).verifyEmailCode({
        intent: "sign-up",
        name: "Asha Rao",
        email: ASHA,
        code,
      });

    for (let i = 0; i < 2; i++) {
      expect(await attempt(wrong)).toEqual({
        ok: false,
        error: "code_invalid",
      });
    }

    expect(await attempt(wrong)).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
    expect(await attempt(right)).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
  });

  it("stops guessing across codes, and says how long to wait", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const visitor = h.as(h.visitor({ ip: "198.51.100.20" }));
    const guess = (code: string) =>
      visitor.verifyEmailCode({ intent: "sign-in", email: member.email, code });
    const wrong = async () => {
      await visitor.requestEmailCode({
        humanCheck: await emailCodeProof(h),
        email: member.email,
      });
      return codeFor(h, member.email) === "000000" ? "111111" : "000000";
    };
    for (let i = 0; i < CODE_REQUEST_LIMITS.wrongCodesPerRecipient; i++) {
      // A new code after every second try, so no code runs out of tries.
      const code = await (i % 3 === 0
        ? wrong()
        : Promise.resolve(
            codeFor(h, member.email) === "000000" ? "111111" : "000000"
          ));
      expect(await guess(code)).toMatchObject({ ok: false });
    }

    // Even the right code waits now, from here only: a stranger's guesses
    // can't keep the person themselves out.
    const refused = await guess(codeFor(h, member.email));
    expect(refused).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: expect.any(Number),
    });
    h.clock.advance({ minutes: CODE_REQUEST_LIMITS.windowMinutes });
    await wrong();
    expect(await guess(codeFor(h, member.email))).toMatchObject({ ok: true });
  });

  it("doesn't let guesses for made-up addresses use up the network's own", async () => {
    const h = await createHarness();
    const ip = "198.51.100.20";
    const prankster = h.as(h.visitor({ ip }));
    let refused = 0;
    for (let i = 0; i < CODE_REQUEST_LIMITS.wrongCodesPerIp + 2; i++) {
      const guess = await prankster.verifyEmailCode({
        intent: "sign-in",
        email: `nobody-${i}@example.com`,
        code: "123456",
      });
      if (!guess.ok && guess.error === "rate_limited") refused += 1;
    }
    expect(refused).toBe(2);

    const teacher = await h.seed.member();
    const visitor = h.as(h.visitor({ ip }));
    await visitor.requestEmailCode({
      humanCheck: await emailCodeProof(h),
      email: teacher.email,
    });
    expect(
      await visitor.verifyEmailCode({
        intent: "sign-in",
        email: teacher.email,
        code: codeFor(h, teacher.email),
      })
    ).toMatchObject({ ok: true });
  });

  it("signs a class of 30 teachers in together from one network", async () => {
    const h = await createHarness();
    const ip = "198.51.100.20";
    for (let i = 0; i < CODE_REQUEST_LIMITS.perIp; i++) {
      const teacher = await h.seed.member();
      const visitor = h.as(h.visitor({ ip }));
      expect(
        await visitor.requestEmailCode({
          humanCheck: await emailCodeProof(h),
          email: teacher.email,
        })
      ).toEqual({ ok: true });
      // Half of them mistype it once.
      if (i % 2 === 0) {
        const code = codeFor(h, teacher.email);
        await visitor.verifyEmailCode({
          intent: "sign-in",
          email: teacher.email,
          code: code === "000000" ? "111111" : "000000",
        });
      }
      expect(
        await visitor.verifyEmailCode({
          intent: "sign-in",
          email: teacher.email,
          code: codeFor(h, teacher.email),
        })
      ).toMatchObject({ ok: true });
    }
  });

  it("refuses a code that was already used", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });
    const input = {
      intent: "sign-up" as const,
      name: "Asha Rao",
      email: ASHA,
      code: codeFor(h, ASHA),
    };
    await h.as(h.visitor()).verifyEmailCode(input);

    expect(await h.as(h.visitor()).verifyEmailCode(input)).toEqual({
      ok: false,
      error: "code_invalid",
    });
  });

  it("asks for a name to sign up", async () => {
    const h = await createHarness();
    await h
      .as(h.visitor())
      .requestEmailCode({ humanCheck: await emailCodeProof(h), email: ASHA });

    const result = await h.as(h.visitor()).verifyEmailCode({
      intent: "sign-up",
      name: "  ",
      email: ASHA,
      code: codeFor(h, ASHA),
    });

    expect(result).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["name"],
    });
  });
});

describe("seeded accounts", () => {
  it("sign in by email code, as on a preview", async () => {
    const h = await createHarness();
    await h.seed.preview();

    for (const account of [
      SEED_ACCOUNTS.superAdmin,
      ...SEED_ACCOUNTS.members,
    ]) {
      h.cookies.clear();
      const actor = await h.signIn(account);
      expect(actor).toMatchObject({ kind: "user", userId: account.id });
    }
  });
});
