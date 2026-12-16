import { describe, expect, it } from "vitest";
import {
  GOOGLE_SIGNER,
  identityProviderContract,
} from "./identity-provider.contract";
import { fakeIdentityProvider } from "./identity-provider-fake";

const email = "signer@example.test";

function setup(accessTokenLifetimeMs?: number) {
  const messages = new Map<string, string>();
  const invitations: string[] = [];
  let time = Date.UTC(2026, 11, 1);
  let number = 300_000;
  const identity = fakeIdentityProvider({
    ...(accessTokenLifetimeMs === undefined ? {} : { accessTokenLifetimeMs }),
    now: () => new Date(time),
    googleEmail: GOOGLE_SIGNER,
    newCode: () => String(++number),
    captureCode: async (to, code) => {
      messages.set(to, code);
    },
    captureInvitation: async (to) => {
      invitations.push(to);
    },
  });
  return {
    identity,
    codeFor: (to: string) => messages.get(to)!,
    followGoogleAuthorization: (url: string) => new URL(url),
    invites: () => invitations,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

identityProviderContract("local identity fake", setup);

describe("local Magic Auth behavior", () => {
  it("can use the local FOA Session lifetime without provider refresh", async () => {
    const { identity, advance, codeFor } = setup(30 * 24 * 60 * 60 * 1000);
    await identity.requestCode(email);
    const result = await identity.authenticateCode({
      email,
      code: codeFor(email),
    });
    if (!result.ok) throw Error("Expected a verified identity");
    advance(300_000);
    await expect(
      identity.readSession(result.value.sealedSession)
    ).resolves.toEqual(result.value);
  });

  it("lets only the newest code work and locks it after three wrong guesses", async () => {
    const { identity, codeFor } = setup();
    await identity.requestCode(email);
    const old = codeFor(email);
    await identity.requestCode(email);
    const code = codeFor(email);
    expect(code).not.toBe(old);
    for (const wrong of [old, "000000"])
      await expect(
        identity.authenticateCode({ email, code: wrong })
      ).resolves.toMatchObject({
        ok: false,
        error: "code_invalid",
      });
    for (const attempt of ["000000", code])
      await expect(
        identity.authenticateCode({ email, code: attempt })
      ).resolves.toMatchObject({
        ok: false,
        error: "too_many_attempts",
      });
  });

  it("expires codes after ten minutes and caps each address at three per minute", async () => {
    const { identity, advance, codeFor } = setup();
    for (let index = 0; index < 3; index++)
      await expect(identity.requestCode(email)).resolves.toMatchObject({
        ok: true,
      });
    await expect(identity.requestCode(email)).resolves.toMatchObject({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: 60,
    });
    await expect(
      identity.requestCode("other@example.test")
    ).resolves.toMatchObject({ ok: true });
    advance(60_000);
    await expect(identity.requestCode(email)).resolves.toMatchObject({
      ok: true,
    });
    advance(600_000);
    await expect(
      identity.authenticateCode({ email, code: codeFor(email) })
    ).resolves.toMatchObject({
      ok: false,
      error: "code_expired",
    });
  });

  it("refreshes the same session with its latest FOA link, and revokes it idempotently", async () => {
    const { identity, advance, codeFor } = setup();
    await identity.requestCode(email);
    const result = await identity.authenticateCode({
      email,
      code: codeFor(email),
    });
    if (!result.ok) throw Error("Expected a verified identity");
    const { providerSessionId, providerUserId, sealedSession } = result.value;
    await identity.setExternalId(providerUserId, "foa-user-id");
    advance(300_000);
    await expect(identity.readSession(sealedSession)).resolves.toBeNull();
    const refreshed = await identity.refreshSession(sealedSession);
    expect(refreshed).toMatchObject({
      email,
      providerSessionId,
      providerUserId,
      externalId: "foa-user-id",
    });
    if (!refreshed) throw Error("Expected a refreshed identity");
    expect(refreshed.sealedSession).not.toBe(sealedSession);
    await expect(identity.refreshSession(sealedSession)).resolves.toBeNull();
    await identity.revokeSession(providerSessionId);
    await identity.revokeSession(providerSessionId);
    await expect(
      identity.readSession(refreshed.sealedSession)
    ).resolves.toBeNull();
  });

  it("returns the configured Google display name and consumes OAuth invitation tokens once", async () => {
    const tokens = new Map<string, string>();
    const identity = fakeIdentityProvider({
      now: () => new Date(Date.UTC(2026, 11, 1)),
      googleEmail: GOOGLE_SIGNER,
      googleName: "Asha Rao",
      captureCode: async () => {},
      captureInvitation: async (to, token) => {
        tokens.set(to, token);
      },
    });
    await identity.sendInvitation(GOOGLE_SIGNER);
    const token = tokens.get(GOOGLE_SIGNER)!;

    const first = await identity.googleAuthorizationUrl({
      state: "s1",
      redirectUri: "https://app.example.test/sign-in/google/callback",
    });
    if (!first.ok) throw Error("Expected Google authorization URL");
    const firstCode = new URL(first.value).searchParams.get("code")!;

    await expect(
      identity.authenticateOAuthCode({
        code: firstCode,
        invitationToken: "wrong-token",
      })
    ).resolves.toEqual({ ok: false, error: "code_invalid" });

    const second = await identity.googleAuthorizationUrl({
      state: "s2",
      redirectUri: "https://app.example.test/sign-in/google/callback",
    });
    if (!second.ok) throw Error("Expected Google authorization URL");
    const secondCode = new URL(second.value).searchParams.get("code")!;

    const authenticated = await identity.authenticateOAuthCode({
      code: secondCode,
      invitationToken: token,
    });
    expect(authenticated).toMatchObject({
      ok: true,
      value: { email: GOOGLE_SIGNER, displayName: "Asha Rao" },
    });
    if (!authenticated.ok) throw Error("Expected verified Google session");
    await expect(
      identity.readSession(authenticated.value.sealedSession)
    ).resolves.toEqual(authenticated.value);
    await expect(
      identity.acceptsInvitation(GOOGLE_SIGNER, token)
    ).resolves.toEqual({ ok: true, value: false });
  });
});
