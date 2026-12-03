import { describe, expect, it } from "vitest";
import type { IdentityProvider } from "./identity-provider";

type Fixture = {
  identity: IdentityProvider;
  codeFor: (email: string) => string;
  invites: () => string[];
};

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
