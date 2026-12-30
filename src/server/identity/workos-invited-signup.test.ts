import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "@/server/app";
import { user } from "@/server/db/schema";
import { fakeIdentityProvider } from "@/server/ports/identity-provider-fake";
import { createHarness } from "@/test/harness";
import { emailCodeProof } from "@/test/human-check";
import { publishSignupLegalPages } from "@/test/signup-legal-pages";

import { codeEmail } from "./code-email";

const ADDRESS = "invited@example.test";
const tokenByEmail = (map: Map<string, string>, address: string) => {
  const token = map.get(address);
  if (!token) throw new Error("The fake did not issue an invitation.");
  return token;
};

async function readySignup(mode: "listed" | "open" = "listed") {
  const h = await createHarness({ appEnv: "production" });
  const superAdmin = await h.signIn(await h.seed.superAdmin());
  await publishSignupLegalPages(h, superAdmin);
  const admin = h.as(superAdmin);
  expect(
    await admin.changeSetting({
      key: "auth.signupMode",
      value: mode,
      signOffIssue: "#439",
    })
  ).toMatchObject({ ok: true });
  const invites = new Map<string, string>();
  const provider = fakeIdentityProvider({
    now: () => h.clock.now(),
    captureCode: (to, code) => h.email.send(codeEmail(to, code, 10)),
    captureInvitation: async (address, token) => {
      invites.set(address, token);
    },
  });
  if (mode === "listed") {
    expect(await admin.addSignupAllowlistEntry(ADDRESS)).toMatchObject({
      ok: true,
    });
    await provider.sendInvitation(ADDRESS);
  }
  const visitor = createApp({ ...h.deps, identityProvider: provider }).as(
    h.visitor()
  );
  const input = {
    intent: "sign-up" as const,
    email: ADDRESS,
    name: "Invited person",
    ...(mode === "listed"
      ? { invitationToken: tokenByEmail(invites, ADDRESS) }
      : {}),
  };
  return { h, admin, provider, visitor, input, invites };
}

describe("Production FOA sign-up", () => {
  it("reports closed before launch approval and the effective mode after it", async () => {
    const h = await createHarness({ appEnv: "production" });
    expect(await h.as(h.visitor()).signUpMode()).toBe("closed");
    await expect(
      h.as({ kind: "system", process: "seed" }).signUpMode()
    ).rejects.toMatchObject({ code: "forbidden" });

    const { visitor, admin } = await readySignup();
    expect(await visitor.signUpMode()).toBe("listed");
    expect(
      await admin.changeSetting({
        key: "auth.signupMode",
        value: "open",
        signOffIssue: "#439",
      })
    ).toMatchObject({ ok: true });
    expect(await visitor.signUpMode()).toBe("open");
  });

  it("sends only for the allowed address and consumes the provider invitation once", async () => {
    const { h, visitor, input } = await readySignup();
    expect(
      await visitor.requestEmailCode({
        humanCheck: await emailCodeProof(h),
        intent: "sign-up",
        email: input.email,
        name: input.name,
      })
    ).toEqual({ ok: true });
    expect(
      await visitor.requestEmailCode({
        humanCheck: await emailCodeProof(h),
        ...input,
        email: "other@example.test",
      })
    ).toEqual({ ok: true });
    expect(
      await visitor.requestEmailCode({
        humanCheck: await emailCodeProof(h),
        ...input,
        invitationToken: "synthetic-invalid-invitation",
      })
    ).toEqual({ ok: true });
    expect(h.email.codeFor(input.email)).toBeUndefined();
    expect(h.email.codeFor("other@example.test")).toBeUndefined();

    expect(
      await visitor.requestEmailCode({
        ...input,
        humanCheck: await emailCodeProof(h),
      })
    ).toEqual({ ok: true });
    const code = h.email.codeFor(input.email);
    if (!code)
      throw new Error("An allowed sign-up did not get a synthetic code.");
    const result = await visitor.verifyEmailCode({ ...input, code });
    expect(result).toMatchObject({ ok: true, isNewAccount: true });
    expect(await visitor.verifyEmailCode({ ...input, code })).toEqual({
      ok: false,
      error: "code_invalid",
    });
    expect(
      await h.db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, input.email))
    ).toHaveLength(1);
  });

  it("sends a code and creates an account without an invitation in open mode", async () => {
    const { h, visitor, input } = await readySignup("open");

    expect(
      await visitor.requestEmailCode({
        ...input,
        humanCheck: await emailCodeProof(h),
      })
    ).toEqual({ ok: true });
    const code = h.email.codeFor(input.email);
    if (!code) throw new Error("An open sign-up did not get a synthetic code.");

    expect(await visitor.verifyEmailCode({ ...input, code })).toMatchObject({
      ok: true,
      isNewAccount: true,
    });
    expect(
      await h.db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, input.email))
    ).toHaveLength(1);
  });

  it.each(["stale", "mismatched"])(
    "lets an open sign-up proceed with a %s invitation in the browser",
    async (kind) => {
      const { h, visitor, provider, input, invites } =
        await readySignup("open");
      const otherAddress = "other@example.test";
      const invitation = await provider.sendInvitation(otherAddress);
      if (!invitation.ok) throw new Error("The fake refused the invitation.");
      const invitedInput = {
        ...input,
        invitationToken:
          kind === "stale"
            ? "synthetic-stale-invitation"
            : tokenByEmail(invites, otherAddress),
      };

      expect(
        await visitor.requestEmailCode({
          ...invitedInput,
          humanCheck: await emailCodeProof(h),
        })
      ).toEqual({
        ok: true,
      });
      const code = h.email.codeFor(input.email);
      if (!code)
        throw new Error("The open sign-up did not get a synthetic code.");
      expect(
        await visitor.verifyEmailCode({ ...invitedInput, code })
      ).toMatchObject({
        ok: true,
        isNewAccount: true,
      });
    }
  );

  it.each([
    { before: "listed", after: "closed" },
    { before: "open", after: "listed" },
  ] as const)(
    "rechecks a $before to $after change after provider authentication",
    async ({ before, after }) => {
      const { h, admin, provider, input } = await readySignup(before);
      if (after === "listed") {
        // An open sign-up still needs a native invitation if the address
        // is listed by the time the account is created.
        expect(await admin.addSignupAllowlistEntry(input.email)).toMatchObject({
          ok: true,
        });
      }
      const revokeSession = vi.fn((id: string) => provider.revokeSession(id));
      const saveCookie = vi.fn(async () => {});
      let providerSessionId: string | undefined;
      const identityProvider = {
        ...provider,
        async authenticateCode(
          data: Parameters<typeof provider.authenticateCode>[0]
        ) {
          const verified = await provider.authenticateCode(data);
          if (!verified.ok) throw new Error("WorkOS authentication failed.");
          providerSessionId = verified.value.providerSessionId;
          expect(
            await admin.changeSetting({ key: "auth.signupMode", value: after })
          ).toMatchObject({ ok: true });
          return verified;
        },
        revokeSession,
      };
      const visitor = createApp({
        ...h.deps,
        identityProvider,
        cookies: { set: saveCookie },
      }).as(h.visitor());
      expect(
        await visitor.requestEmailCode({
          ...input,
          humanCheck: await emailCodeProof(h),
        })
      ).toEqual({ ok: true });
      const code = h.email.codeFor(input.email);
      if (!code)
        throw new Error("An allowed sign-up did not get a synthetic code.");

      expect(await visitor.verifyEmailCode({ ...input, code })).toEqual({
        ok: false,
        error: "code_invalid",
      });
      expect(providerSessionId).toMatch(/^session_/);
      expect(revokeSession).toHaveBeenCalledExactlyOnceWith(providerSessionId);
      expect(saveCookie).not.toHaveBeenCalled();
      expect(
        await h.db
          .select({ id: user.id })
          .from(user)
          .where(eq(user.email, input.email))
      ).toHaveLength(0);
    }
  );
});
