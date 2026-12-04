import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { user } from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

import { CODE_REQUEST_LIMITS } from "./settings";

const START = {
  state: "google-sign-in-state",
  redirectUri: "https://foa.example.test/sign-in/google/callback",
};
const ASHA = "asha@example.test";

async function codeFor(h: Harness) {
  const result = await h.as(h.visitor()).startGoogleSignIn(START);
  if (!result.ok) throw new Error(`Google sign-in failed: ${result.error}`);
  const callback = new URL(result.url);
  expect(callback.origin + callback.pathname).toBe(START.redirectUri);
  expect(callback.searchParams.get("state")).toBe(START.state);
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("Fake Google callback has no code");
  return code;
}

async function googleSignInHarness() {
  const h = await createHarness({ googleEmail: ASHA });
  await h.settings.set("auth.googleSignIn", true);
  return h;
}

describe("Google sign-in", () => {
  it("refuses both use cases for a signed-in actor", async () => {
    const h = await googleSignInHarness();
    const member = await h.seed.member();
    const signedIn = h.as(await h.signIn(member));

    await expect(signedIn.startGoogleSignIn(START)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      signedIn.completeGoogleSignIn({ code: "opaque-code" })
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("rejects malformed OAuth inputs while Google sign-in is on", async () => {
    const h = await googleSignInHarness();
    const visitor = h.as(h.visitor());

    expect(
      await visitor.startGoogleSignIn({
        state: "",
        redirectUri: "not a URL",
      })
    ).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["state", "redirectUri"],
    });
    expect(await visitor.completeGoogleSignIn({ code: "" })).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["code"],
    });
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
  });

  it("refuses to start or complete while Google sign-in is off by default", async () => {
    const h = await createHarness({ googleEmail: ASHA });
    const visitor = h.as(h.visitor());

    expect(await visitor.startGoogleSignIn(START)).toEqual({
      ok: false,
      error: "provider_unavailable",
    });
    expect(await visitor.completeGoogleSignIn({ code: "opaque-code" })).toEqual(
      {
        ok: false,
        error: "provider_unavailable",
      }
    );
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
  });

  it("refuses codes issued before Google sign-in was switched off", async () => {
    const h = await googleSignInHarness();
    await h.seed.member({ email: ASHA });
    const code = await codeFor(h);
    await h.settings.set("auth.googleSignIn", false);

    expect(await h.as(h.visitor()).completeGoogleSignIn({ code })).toEqual({
      ok: false,
      error: "provider_unavailable",
    });
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
  });

  it("signs in the matching verified account even when email codes are switched off", async () => {
    const h = await googleSignInHarness();
    await h.settings.set("auth.emailSignIn", false);
    const member = await h.seed.member({ email: ASHA });
    const code = await codeFor(h);

    const result = await h.as(h.visitor()).completeGoogleSignIn({ code });

    expect(result).toMatchObject({ ok: true, userId: member.id });
    expect(await h.currentActor()).toMatchObject({
      kind: "user",
      userId: member.id,
    });
  });

  it("keeps the second-factor requirement and session lifetime for staff", async () => {
    const h = await googleSignInHarness();
    const staff = await h.seed.superAdmin({ email: ASHA });
    await h.seed.authenticator(staff);
    await h.settings.set("auth.staffSessionHours", 2);

    const code = await codeFor(h);
    expect(
      await h.as(h.visitor()).completeGoogleSignIn({ code })
    ).toMatchObject({
      ok: true,
      userId: staff.id,
    });
    const actor = await h.currentActor();
    expect(await h.as(actor).staffAccess()).toEqual({
      ok: false,
      code: "second_factor_required",
    });
    await h.passSecondFactor(actor);
    expect(await h.as(actor).staffAccess()).toEqual({ ok: true, staff: true });

    h.clock.advance({ hours: 2 });
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
  });

  it.each([false, true])(
    "returns no account for an absent or unverified email (pending account: %s)",
    async (pendingAccount) => {
      const h = await googleSignInHarness();
      const pending = pendingAccount
        ? await h.seed.pendingEmailAccount({ name: "Asha", email: ASHA })
        : undefined;
      const code = await codeFor(h);

      expect(await h.as(h.visitor()).completeGoogleSignIn({ code })).toEqual({
        ok: false,
        error: "no_account",
      });
      expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
      expect(
        await h.db
          .select({ id: user.id, verified: user.emailVerified })
          .from(user)
          .where(eq(user.email, ASHA))
      ).toEqual(pending ? [{ id: pending.id, verified: false }] : []);
    }
  );

  it("keeps the visitor signed out after a provider failure or invalid code", async () => {
    const h = await createHarness();
    await h.settings.set("auth.googleSignIn", true);
    const visitor = h.as(h.visitor());

    expect(await visitor.startGoogleSignIn(START)).toEqual({
      ok: false,
      error: "provider_unavailable",
    });
    expect(
      await visitor.completeGoogleSignIn({ code: "invalid-code" })
    ).toEqual({
      ok: false,
      error: "code_invalid",
    });
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
  });

  it("limits repeated starts from one IP and lets another IP start", async () => {
    const h = await googleSignInHarness();
    const visitor = h.as(h.visitor());

    for (let i = 0; i < CODE_REQUEST_LIMITS.perIp; i++) {
      expect(await visitor.startGoogleSignIn(START)).toMatchObject({
        ok: true,
      });
    }
    expect(await visitor.startGoogleSignIn(START)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: expect.any(Number),
    });
    expect(
      await h.as(h.visitor({ ip: "203.0.113.20" })).startGoogleSignIn(START)
    ).toMatchObject({ ok: true });
  });

  it("limits repeated code exchanges independently from starts", async () => {
    const h = await googleSignInHarness();
    const visitor = h.as(h.visitor());
    const input = { code: "invalid-code" };

    for (let i = 0; i < CODE_REQUEST_LIMITS.perIp; i++) {
      expect(await visitor.completeGoogleSignIn(input)).toEqual({
        ok: false,
        error: "code_invalid",
      });
    }
    expect(await visitor.completeGoogleSignIn(input)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: expect.any(Number),
    });
    expect(await visitor.startGoogleSignIn(START)).toMatchObject({ ok: true });
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
  });
});
