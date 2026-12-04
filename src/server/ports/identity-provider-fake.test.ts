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
});
