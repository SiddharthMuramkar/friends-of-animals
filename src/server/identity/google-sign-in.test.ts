import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import { consentEvent, outbox, user } from "@/server/db/schema";
import { fakeIdentityProvider } from "@/server/ports/identity-provider-fake";
import { createHarness, type Harness } from "@/test/harness";
import { publishSignupLegalPages } from "@/test/signup-legal-pages";

import { codeEmail } from "./code-email";
import { CODE_REQUEST_LIMITS } from "./settings";

const START = {
  state: "google-sign-in-state",
  redirectUri: "https://foa.example.test/sign-in/google/callback",
};
const ASHA = "asha@example.test";

async function codeFor(h: Harness, intent: "sign-in" | "sign-up" = "sign-in") {
  const result = await h.as(h.visitor()).startGoogleSignIn({
    ...START,
    intent,
  });
  if (!result.ok) throw new Error(`Google sign-in failed: ${result.error}`);
  const callback = new URL(result.url);
  expect(callback.origin + callback.pathname).toBe(START.redirectUri);
  expect(callback.searchParams.get("state")).toBe(START.state);
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("Fake Google callback has no code");
  return code;
}

async function googleSignInHarness(
  options: { googleEmail?: string; googleName?: string } = {}
) {
  const h = await createHarness({
    googleEmail: options.googleEmail ?? ASHA,
    ...(options.googleName ? { googleName: options.googleName } : {}),
  });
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

  it("refuses to start or complete while Google sign-in is switched off", async () => {
    const h = await createHarness({ googleEmail: ASHA });
    await h.settings.set("auth.googleSignIn", false);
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

  it.each(["blocked", "email_challenge", "sms_challenge"] as const)(
    "tells WorkOS whose browser it is, and passes on a Radar %s as itself",
    async (error) => {
      const h = await googleSignInHarness();
      const seen: unknown[] = [];
      const app = createApp({
        ...h.deps,
        identityProvider: {
          ...h.deps.identityProvider!,
          authenticateOAuthCode: async ({ visitor }) => {
            seen.push(visitor);
            return { ok: false, error };
          },
        },
      });
      const visitor = h.visitor({ ip: "198.51.100.7", userAgent: "Phone/1" });

      expect(
        await app.as(visitor).completeGoogleSignIn({ code: "a-code" })
      ).toEqual({ ok: false, error });
      expect(seen).toEqual([
        expect.objectContaining({ ip: "198.51.100.7", userAgent: "Phone/1" }),
      ]);
      expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
    }
  );

  it("limits repeated starts from one IP and lets another IP start", async () => {
    const h = await googleSignInHarness();
    const visitor = h.as(h.visitor());

    for (let i = 0; i < CODE_REQUEST_LIMITS.googlePerIp; i++) {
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

    for (let i = 0; i < CODE_REQUEST_LIMITS.googlePerIp; i++) {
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

describe("Google sign-up", () => {
  it("creates a verified account with the Google profile name when sign-up is open", async () => {
    const h = await googleSignInHarness({
      googleEmail: ASHA,
      googleName: "Asha Rao",
    });
    const code = await codeFor(h, "sign-up");

    const result = await h
      .as(h.visitor())
      .completeGoogleSignIn({ code, intent: "sign-up" });

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error("Expected Google sign-up to succeed");
    expect(await h.currentActor()).toMatchObject({
      kind: "user",
      userId: result.userId,
    });
    const [created] = await h.db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        verified: user.emailVerified,
        workosUserId: user.workosUserId,
      })
      .from(user)
      .where(eq(user.id, result.userId));
    expect(created).toMatchObject({
      id: result.userId,
      name: "Asha Rao",
      email: ASHA,
      verified: true,
      workosUserId: expect.any(String),
    });
    const events = await h.db
      .select({ eventType: outbox.eventType })
      .from(outbox)
      .where(eq(outbox.aggregateId, result.userId));
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.eventType === "identity.user_signed_up")).toBe(
      true
    );
    // News and updates consent is strictly opt-in, never assumed on Google sign-up.
    expect(
      await h.db
        .select({ id: consentEvent.id })
        .from(consentEvent)
        .where(eq(consentEvent.subjectId, result.userId))
    ).toEqual([]);
  });

  it("derives a fallback account name when Google provides no display name", async () => {
    const h = await googleSignInHarness({
      googleEmail: "asha.rao+foa@example.test",
    });
    const code = await codeFor(h, "sign-up");

    const result = await h
      .as(h.visitor())
      .completeGoogleSignIn({ code, intent: "sign-up" });

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error("Expected Google sign-up to succeed");
    const [created] = await h.db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, result.userId));
    expect(created?.name).toBe("asha rao foa");
  });

  it("seamlessly signs in an existing verified account on sign-up without creating a duplicate", async () => {
    const h = await googleSignInHarness({ googleName: "Different Name" });
    const existing = await h.seed.member({
      name: "Asha Existing",
      email: ASHA,
    });
    const code = await codeFor(h, "sign-up");

    const result = await h
      .as(h.visitor())
      .completeGoogleSignIn({ code, intent: "sign-up" });

    expect(result).toMatchObject({ ok: true, userId: existing.id });
    const rows = await h.db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(eq(user.email, ASHA));
    expect(rows).toEqual([{ id: existing.id, name: "Asha Existing" }]);
  });

  it("refuses Google sign-up before contacting WorkOS while account creation is closed", async () => {
    const h = await googleSignInHarness();
    await h.settings.set("auth.signupMode", "closed");
    const visitor = h.as(h.visitor());

    expect(
      await visitor.startGoogleSignIn({ ...START, intent: "sign-up" })
    ).toEqual({
      ok: false,
      error: "signup_closed",
    });
    expect(
      await visitor.completeGoogleSignIn({
        code: "opaque-code",
        intent: "sign-up",
      })
    ).toEqual({
      ok: false,
      error: "signup_closed",
    });
  });

  it("refuses uninvited Google sign-up in listed mode without creating an account", async () => {
    const h = await googleSignInHarness();
    await h.settings.set("auth.signupMode", "listed");
    const code = await codeFor(h, "sign-up");

    expect(
      await h.as(h.visitor()).completeGoogleSignIn({ code, intent: "sign-up" })
    ).toEqual({
      ok: false,
      error: "signup_not_allowed",
    });
    expect(await h.currentActor()).toMatchObject({ kind: "visitor" });
    expect(
      await h.db.select({ id: user.id }).from(user).where(eq(user.email, ASHA))
    ).toEqual([]);
  });

  it("requires both allowlist and WorkOS invitation for Google sign-up in production listed mode", async () => {
    const h = await createHarness({ appEnv: "production" });
    const superAdmin = await h.signIn(await h.seed.superAdmin());
    await publishSignupLegalPages(h, superAdmin);
    const admin = h.as(superAdmin);
    expect(
      await admin.changeSetting({
        key: "auth.signupMode",
        value: "listed",
        signOffIssue: "#439",
      })
    ).toMatchObject({ ok: true });
    expect(await admin.addSignupAllowlistEntry(ASHA)).toMatchObject({
      ok: true,
    });

    const invites = new Map<string, string>();
    const provider = fakeIdentityProvider({
      now: () => h.clock.now(),
      googleEmail: ASHA,
      googleName: "Invited Asha",
      captureCode: (to, code) => h.email.send(codeEmail(to, code, 10)),
      captureInvitation: async (address, token) => {
        invites.set(address, token);
      },
    });
    await provider.sendInvitation(ASHA);
    const token = invites.get(ASHA)!;

    const app = createApp({ ...h.deps, identityProvider: provider });
    const visitor = app.as(h.visitor());

    const startWithoutInvite = await visitor.startGoogleSignIn({
      ...START,
      intent: "sign-up",
    });
    if (!startWithoutInvite.ok) throw new Error("Expected auth URL");
    const firstCode = new URL(startWithoutInvite.url).searchParams.get("code")!;

    // Without the WorkOS invitation token, production listed mode refuses account creation.
    expect(
      await visitor.completeGoogleSignIn({
        code: firstCode,
        intent: "sign-up",
      })
    ).toEqual({
      ok: false,
      error: "signup_not_allowed",
    });

    const startWithInvite = await visitor.startGoogleSignIn({
      ...START,
      intent: "sign-up",
    });
    if (!startWithInvite.ok) throw new Error("Expected auth URL");
    const secondCode = new URL(startWithInvite.url).searchParams.get("code")!;

    const signedUp = await visitor.completeGoogleSignIn({
      code: secondCode,
      intent: "sign-up",
      invitationToken: token,
    });
    expect(signedUp).toMatchObject({ ok: true });
    if (!signedUp.ok) throw new Error("Expected invited Google sign-up");
    const [created] = await h.db
      .select({
        name: user.name,
        email: user.email,
        verified: user.emailVerified,
      })
      .from(user)
      .where(eq(user.id, signedUp.userId));
    expect(created).toEqual({
      name: "Invited Asha",
      email: ASHA,
      verified: true,
    });
  });
});
