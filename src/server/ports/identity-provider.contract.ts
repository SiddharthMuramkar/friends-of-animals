import { describe, expect, it } from "vitest";
import type { IdentityProvider } from "./identity-provider";

type Fixture = {
  identity: IdentityProvider;
  codeFor: (email: string) => string;
  followGoogleAuthorization: (authorizationUrl: string) => URL;
  invites: () => string[];
};

export const GOOGLE_SIGNER = "google-signer@example.test";

/** The WorkOS transport fixture and local fake must agree at FOA's boundary. */
export function identityProviderContract(name: string, setup: () => Fixture) {
  describe(name, () => {
    it("authenticates a verified email from a delivered code without returning codes", async () => {
      const { identity, codeFor } = setup();
      const email = "pilot-signer@example.test";
      expect(await identity.requestCode(email)).toEqual({
        ok: true,
        value: undefined,
      });
      const result = await identity.authenticateCode({
        email,
        code: codeFor(email),
      });
      expect(result).toMatchObject({
        ok: true,
        value: {
          email,
          externalId: null,
          providerUserId: expect.any(String),
          providerSessionId: expect.any(String),
          sealedSession: expect.any(String),
        },
      });
      if (!result.ok) throw Error("Expected a verified identity");
      expect(await identity.readSession(result.value.sealedSession)).toEqual(
        result.value
      );
      expect(
        await identity.authenticateCode({ email, code: codeFor(email) })
      ).toMatchObject({ ok: false, error: "code_invalid" });
    });

    it("returns from Google with the supplied state and authenticates the code once", async () => {
      const { identity, followGoogleAuthorization } = setup();
      const redirectUri = "https://app.example.test/sign-in/google/callback";
      const state = "opaque-state";
      const started = await identity.googleAuthorizationUrl({
        state,
        redirectUri,
      });
      if (!started.ok) throw Error("Expected a Google authorization URL");
      const callback = followGoogleAuthorization(started.value);
      expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);
      expect(callback.searchParams.get("state")).toBe(state);
      const code = callback.searchParams.get("code");
      if (!code) throw Error("Expected a Google authorization code");

      const result = await identity.authenticateOAuthCode({ code });
      expect(result).toMatchObject({
        ok: true,
        value: {
          email: GOOGLE_SIGNER,
          externalId: null,
          providerUserId: expect.any(String),
          providerSessionId: expect.any(String),
          sealedSession: expect.any(String),
        },
      });
      if (!result.ok) throw Error("Expected a verified Google identity");
      expect(await identity.readSession(result.value.sealedSession)).toEqual(
        result.value
      );
      expect(await identity.authenticateOAuthCode({ code })).toEqual({
        ok: false,
        error: "code_invalid",
      });
    });

    it("natively sends one invitation to a recipient and returns only its ID", async () => {
      const { identity, invites } = setup();
      const email = "pilot-invite@example.test";
      expect(await identity.sendInvitation(email)).toEqual({
        ok: true,
        value: { providerInvitationId: expect.any(String) },
      });
      expect(invites()).toEqual([email]);
    });
  });
}
