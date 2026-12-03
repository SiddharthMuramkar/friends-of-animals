import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import { user } from "@/server/db/schema";
import { fakeIdentityProvider } from "@/server/ports/identity-provider-fake";
import { createHarness } from "@/test/harness";

import { codeEmail } from "./code-email";

const ADDRESS = "invited@example.test";
const tokenByEmail = (map: Map<string, string>, address: string) => {
  const token = map.get(address);
  if (!token) throw new Error("The fake did not issue an invitation.");
  return token;
};

async function readySignup() {
  const h = await createHarness({ appEnv: "production" });
  const member = await h.seed.member();
  await h.seed.grant(member, {
    role: "content_manager",
    scope: { type: "global" },
  });
  const manager = h.as(await h.signIn(member));
  for (const key of ["legal_terms", "legal_privacy"] as const) {
    const draft = await manager.saveDraft({
      key,
      body: {
        short: [["Synthetic notice."]],
        sections: [
          {
            id: "notice",
            title: "Notice",
            blocks: [{ p: ["Synthetic notice."] }],
          },
        ],
      },
    });
    if (!draft.ok)
      throw new Error("The synthetic legal draft could not be saved.");
    expect(
      await manager.publishRevision({ revisionId: draft.revisionId })
    ).toMatchObject({ ok: true });
  }

  const admin = h.as(await h.signIn(await h.seed.superAdmin()));
  expect(
    await admin.changeSetting({
      key: "auth.signupMode",
      value: "listed",
      signOffIssue: "#439",
    })
  ).toMatchObject({ ok: true });
  expect(await admin.addSignupAllowlistEntry(ADDRESS)).toMatchObject({
    ok: true,
  });

  const invites = new Map<string, string>();
  const provider = fakeIdentityProvider({
    now: () => h.clock.now(),
    captureCode: (to, code) => h.email.send(codeEmail(to, code, 10)),
    captureInvitation: async (address, token) => {
      invites.set(address, token);
    },
  });
  await provider.sendInvitation(ADDRESS);
  const token = tokenByEmail(invites, ADDRESS);
  const visitor = createApp({ ...h.deps, identityProvider: provider }).as(
    h.visitor()
  );
  const input = {
    intent: "sign-up" as const,
    email: ADDRESS,
    name: "Invited person",
    invitationToken: token,
  };
  return { h, admin, visitor, input };
}

describe("Production FOA sign-up with a native WorkOS invitation", () => {
  it("sends only for the allowed address and consumes the provider invitation once", async () => {
    const { h, visitor, input } = await readySignup();
    expect(
      await visitor.requestEmailCode({ ...input, email: "other@example.test" })
    ).toEqual({ ok: true });
    expect(
      await visitor.requestEmailCode({
        ...input,
        invitationToken: "synthetic-invalid-invitation",
      })
    ).toEqual({ ok: true });
    expect(h.email.codeFor(input.email)).toBeUndefined();
    expect(h.email.codeFor("other@example.test")).toBeUndefined();

    expect(await visitor.requestEmailCode(input)).toEqual({ ok: true });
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

  it("rechecks permission inside the FOA transaction after the provider verifies", async () => {
    const { h, admin, input } = await readySignup();
    const invites = new Map<string, string>();
    const fake = fakeIdentityProvider({
      now: () => h.clock.now(),
      captureCode: (to, code) => h.email.send(codeEmail(to, code, 10)),
      captureInvitation: async (address, token) => {
        invites.set(address, token);
      },
    });
    await fake.sendInvitation(input.email);
    const signup = {
      ...input,
      invitationToken: tokenByEmail(invites, input.email),
    };
    let revoked = "";
    const identityProvider = {
      ...fake,
      async authenticateCode(
        data: Parameters<typeof fake.authenticateCode>[0]
      ) {
        const verified = await fake.authenticateCode(data);
        expect(verified.ok).toBe(true);
        expect(
          await admin.changeSetting({ key: "auth.signupMode", value: "closed" })
        ).toMatchObject({ ok: true });
        return verified;
      },
      async revokeSession(id: string) {
        revoked = id;
        await fake.revokeSession(id);
      },
    };
    const visitor = createApp({ ...h.deps, identityProvider }).as(h.visitor());
    expect(await visitor.requestEmailCode(signup)).toEqual({ ok: true });
    const code = h.email.codeFor(signup.email);
    if (!code)
      throw new Error("An allowed sign-up did not get a synthetic code.");

    expect(await visitor.verifyEmailCode({ ...signup, code })).toEqual({
      ok: false,
      error: "code_invalid",
    });
    expect(revoked).toMatch(/^session_/);
    expect(
      await h.db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, input.email))
    ).toHaveLength(0);
  });
});
