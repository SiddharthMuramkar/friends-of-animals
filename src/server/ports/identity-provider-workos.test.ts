import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_SIGNER,
  identityProviderContract,
} from "./identity-provider.contract";
import {
  workosIdentityMaintenance,
  workosIdentityProvider,
} from "./identity-provider-workos";

const config = {
  apiKey: "sk_test_synthetic",
  clientId: "client_synthetic",
  cookiePassword: "a-synthetic-cookie-password-only-for-tests",
};
const providerUserId = "user_synthetic";
const providerSessionId = "session_synthetic";
const code = "492851";
const oauthCode = "synthetic-google-code";
const stamp = "2026-12-01T12:00:00.000Z";
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const publicJwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key" };

function accessToken(overrides?: Record<string, unknown>) {
  const claimTime = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", kid: publicJwk.kid };
  const claims = {
    iss: `https://api.workos.com/user_management/${config.clientId}`,
    sub: providerUserId,
    sid: providerSessionId,
    client_id: config.clientId,
    exp: claimTime + 300,
    iat: claimTime,
    auth_time: claimTime,
    ...overrides,
  };
  const unsigned = [header, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");
  const signature = sign("sha256", Buffer.from(unsigned), privateKey);
  return `${unsigned}.${signature.toString("base64url")}`;
}

function setup({
  claims,
  isVerified = true,
  alwaysRespond,
  rehearsalRecipients,
  oauthMethod = "GoogleOAuth",
  userFields,
}: {
  claims?: Record<string, unknown>;
  isVerified?: boolean;
  alwaysRespond?: () => Response;
  rehearsalRecipients?: ReadonlySet<string>;
  oauthMethod?: string | null;
  userFields?: Record<string, unknown>;
} = {}) {
  const invitations: string[] = [];
  const used = new Set<string>();
  const requests: { path: string; method: string; body: unknown }[] = [];
  const mockFetch: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    const { pathname: path } = new URL(request.url);
    if (path === `/sso/jwks/${config.clientId}`)
      return Response.json({ keys: [publicJwk] });
    const body = request.method === "GET" ? {} : await request.json();
    requests.push({ method: request.method, path, body });
    if (alwaysRespond) return alwaysRespond();
    if (path === "/user_management/magic_auth")
      return Response.json({
        object: "magic_auth",
        id: "magic_auth_synthetic",
        user_id: providerUserId,
        email: body.email,
        expires_at: stamp,
        created_at: stamp,
        updated_at: stamp,
        code,
      });
    if (path === "/user_management/authenticate") {
      const refresh = body.grant_type === "refresh_token";
      const oauth = body.grant_type === "authorization_code";
      const email = refresh
        ? "signer@example.test"
        : oauth
          ? GOOGLE_SIGNER
          : body.email;
      if (
        !refresh &&
        (body.code !== (oauth ? oauthCode : code) || used.has(email))
      )
        return Response.json(
          {
            error: "invalid_grant",
            error_description: "Invalid one-time code",
          },
          { status: 400 }
        );
      used.add(email);
      return Response.json({
        user: {
          object: "user",
          id: providerUserId,
          email,
          email_verified: isVerified,
          external_id: refresh ? "foa-linked" : null,
          created_at: stamp,
          updated_at: stamp,
          ...userFields,
        },
        access_token: accessToken(claims),
        refresh_token: "test-refresh",
        authentication_method: oauth ? (oauthMethod ?? undefined) : "MagicAuth",
      });
    }
    if (path === "/user_management/invitations") {
      invitations.push(body.email);
      return Response.json({
        object: "invitation",
        id: "invitation_synthetic",
        email: body.email,
        token: "test-invite",
        state: "pending",
        created_at: stamp,
        updated_at: stamp,
        expires_at: stamp,
      });
    }
    if (path === `/user_management/users/${providerUserId}`)
      return Response.json({
        object: "user",
        id: providerUserId,
        email: "signer@example.test",
        email_verified: true,
        external_id: body.external_id,
        created_at: stamp,
        updated_at: stamp,
      });
    if (path === "/user_management/sessions/revoke")
      return new Response(null, { status: 204 });
    throw Error("Unexpected request in the WorkOS contract");
  };
  vi.stubGlobal("fetch", mockFetch);
  return {
    identity: workosIdentityProvider(
      { ...config, ...(rehearsalRecipients ? { rehearsalRecipients } : {}) },
      mockFetch
    ),
    maintenance: workosIdentityMaintenance(config.apiKey, mockFetch),
    codeFor: () => code,
    followGoogleAuthorization: (authorizationUrl: string) => {
      const authorize = new URL(authorizationUrl);
      expect(authorize.origin).toBe("https://api.workos.com");
      expect(authorize.pathname).toBe("/user_management/authorize");
      expect(authorize.searchParams.get("provider")).toBe("GoogleOAuth");
      expect(authorize.searchParams.get("client_id")).toBe(config.clientId);
      expect(authorize.searchParams.get("response_type")).toBe("code");
      const callback = new URL(authorize.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", authorize.searchParams.get("state")!);
      callback.searchParams.set("code", oauthCode);
      return callback;
    },
    invites: () => invitations,
    requests,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

identityProviderContract("WorkOS SDK adapter", setup);

describe("WorkOS server boundary", () => {
  it("sends the OAuth code without application profile data", async () => {
    const { identity, requests } = setup();
    await expect(
      identity.authenticateOAuthCode({ code: oauthCode })
    ).resolves.toMatchObject({ ok: true, value: { email: GOOGLE_SIGNER } });
    expect(requests).toEqual([
      {
        method: "POST",
        path: "/user_management/authenticate",
        body: {
          code: oauthCode,
          client_id: config.clientId,
          client_secret: config.apiKey,
          grant_type: "authorization_code",
        },
      },
    ]);
  });

  it("forwards an OAuth invitation token and extracts the WorkOS display name", async () => {
    const { identity, requests } = setup({
      userFields: { first_name: "Asha", last_name: "Rao" },
    });
    await expect(
      identity.authenticateOAuthCode({
        code: oauthCode,
        invitationToken: "test-invite",
      })
    ).resolves.toMatchObject({
      ok: true,
      value: { email: GOOGLE_SIGNER, displayName: "Asha Rao" },
    });
    expect(requests).toEqual([
      {
        method: "POST",
        path: "/user_management/authenticate",
        body: {
          code: oauthCode,
          client_id: config.clientId,
          client_secret: config.apiKey,
          grant_type: "authorization_code",
          invitation_token: "test-invite",
        },
      },
    ]);
  });

  it.each([{ oauthMethod: "GitHubOAuth" }, { isVerified: false }])(
    "refuses an incompatible or unverified Google credential",
    async (options) => {
      const { identity } = setup(options);
      await expect(
        identity.authenticateOAuthCode({ code: oauthCode })
      ).resolves.toEqual({ ok: false, error: "provider_unavailable" });
    }
  );

  it("authenticates a verified OAuth code when WorkOS omits the method", async () => {
    const { identity } = setup({ oauthMethod: null });
    await expect(
      identity.authenticateOAuthCode({ code: oauthCode })
    ).resolves.toMatchObject({ ok: true, value: { email: GOOGLE_SIGNER } });
  });

  it("revokes a Google session outside the rehearsal list", async () => {
    const { identity, requests } = setup({
      rehearsalRecipients: new Set(["other@example.test"]),
    });
    await expect(
      identity.authenticateOAuthCode({ code: oauthCode })
    ).resolves.toEqual({ ok: false, error: "code_invalid" });
    expect(requests.at(-1)).toEqual({
      method: "POST",
      path: "/user_management/sessions/revoke",
      body: { session_id: providerSessionId },
    });
  });

  it("keeps rehearsal code, invitation and authentication requests inside the controlled list", async () => {
    const { identity, requests } = setup({
      rehearsalRecipients: new Set(["signer@example.test"]),
    });

    await expect(identity.requestCode("other@example.test")).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    await expect(
      identity.sendInvitation("other@example.test")
    ).resolves.toEqual({ ok: false, error: "recipient_not_allowed" });
    await expect(
      identity.authenticateCode({ email: "other@example.test", code })
    ).resolves.toEqual({ ok: false, error: "code_invalid" });
    expect(requests).toEqual([]);

    const email = " Signer@Example.TEST ";
    await expect(identity.requestCode(email)).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    await expect(identity.sendInvitation(email)).resolves.toEqual({
      ok: true,
      value: { providerInvitationId: "invitation_synthetic" },
    });
    await expect(
      identity.authenticateCode({ email, code })
    ).resolves.toMatchObject({
      ok: true,
      value: { email: "signer@example.test" },
    });
    expect(requests.map(({ body }) => body)).toMatchObject([
      { email: "signer@example.test" },
      { email: "signer@example.test" },
      { email: "signer@example.test" },
    ]);
  });

  it("sends its code and invitation payloads without application profile data", async () => {
    const { identity, requests } = setup();
    const email = "signer@example.test";
    await identity.requestCode(" Signer@Example.TEST ");
    await identity.authenticateCode({
      email,
      code,
      invitationToken: "test-invite",
    });
    await identity.sendInvitation(email);
    expect(requests).toEqual([
      { method: "POST", path: "/user_management/magic_auth", body: { email } },
      {
        method: "POST",
        path: "/user_management/authenticate",
        body: {
          email,
          code,
          client_id: config.clientId,
          client_secret: config.apiKey,
          grant_type: "urn:workos:oauth:grant-type:magic-auth:code",
          invitation_token: "test-invite",
        },
      },
      { method: "POST", path: "/user_management/invitations", body: { email } },
    ]);
  });

  it.each([
    { claims: { client_id: "client_other" } },
    { claims: { iss: "https://api.workos.com/user_management/client_other" } },
    { claims: { sub: "user_other" } },
    { claims: { act: { sub: "another-user" } } },
    { isVerified: false },
  ])("refuses incompatible or unverified credentials", async (options) => {
    const { identity } = setup(options);
    await expect(
      identity.authenticateCode({ email: "signer@example.test", code })
    ).resolves.toEqual({ ok: false, error: "provider_unavailable" });
  });

  it("refreshes an encrypted cookie only into the verified WorkOS session", async () => {
    const { identity } = setup();
    const initial = await identity.authenticateCode({
      email: "signer@example.test",
      code,
    });
    if (!initial.ok) throw Error("Expected verified WorkOS session");
    await expect(identity.readSession("invalid")).resolves.toBeNull();
    const refreshed = await identity.refreshSession(
      initial.value.sealedSession
    );
    expect(refreshed).toMatchObject({
      providerUserId,
      providerSessionId,
      externalId: "foa-linked",
    });
    expect(refreshed?.sealedSession).not.toBe(initial.value.sealedSession);
  });

  it.each([
    ["Invalid one-time code", "code_invalid"],
    ["One-time code expired", "code_expired"],
    ["Too many attempts", "too_many_attempts"],
  ])("maps %s to a redacted %s refusal", async (description, error) => {
    const { identity } = setup({
      alwaysRespond: () =>
        Response.json(
          { error: "invalid_grant", error_description: description },
          { status: 400 }
        ),
    });
    await expect(
      identity.authenticateCode({ email: "signer@example.test", code })
    ).resolves.toEqual({
      ok: false,
      error,
    });
  });

  it.each([
    ["invalid_one_time_code", 400, "code_invalid"],
    ["one_time_code_previously_used", 400, "code_invalid"],
    ["one_time_code_too_many_attempts", 400, "too_many_attempts"],
    ["invalid_one_time_code", 503, "provider_unavailable"],
  ])(
    "maps a plain %s response with status %i to %s",
    async (providerCode, status, error) => {
      const { identity } = setup({
        alwaysRespond: () =>
          Response.json(
            { code: providerCode, message: "Private provider details" },
            { status }
          ),
      });
      await expect(
        identity.authenticateCode({ email: "signer@example.test", code })
      ).resolves.toEqual({ ok: false, error });
    }
  );

  const visitor = { ip: "203.0.113.7", userAgent: "Mozilla/5.0 (Test)" };
  const RADAR = {
    ip_address: visitor.ip,
    user_agent: visitor.userAgent,
  };

  it("tells Radar whose browser asked, on every call that takes it", async () => {
    const { identity, requests } = setup();
    const email = "signer@example.test";
    await identity.requestCode(email, visitor);
    await identity.authenticateCode({ email, code, visitor });
    await identity.authenticateOAuthCode({ code: oauthCode, visitor });
    expect(requests.map(({ body }) => body)).toEqual([
      { email, ...RADAR },
      expect.objectContaining({ code, ...RADAR }),
      expect.objectContaining({ code: oauthCode, ...RADAR }),
    ]);
  });

  it("leaves out an address or browser it doesn't know", async () => {
    const { identity, requests } = setup();
    const email = "signer@example.test";
    await identity.requestCode(email, { ip: "unknown", userAgent: "" });
    await identity.requestCode(email, { ip: "1.2.3.4, evil", userAgent: "x" });
    expect(requests.map(({ body }) => body)).toEqual([
      { email },
      { email, user_agent: "x" },
    ]);
  });

  it.each([
    [{ code: "policy_denied", message: "Private" }, 403, "blocked"],
    [{ code: "policy_denied", message: "Private" }, 422, "blocked"],
    [{ code: "policy_denied", errors: [], message: "P" }, 400, "blocked"],
    [{ error: "policy_denied", error_description: "P" }, 403, "blocked"],
    [{ code: "policy_denied", error: "Private" }, 403, "blocked"],
    [{ code: "radar_email_challenge" }, 403, "email_challenge"],
    [{ error: "radar_sms_challenge" }, 403, "sms_challenge"],
  ])("names Radar's refusal %j (%i) as %s", async (body, status, error) => {
    const { identity } = setup({
      alwaysRespond: () => Response.json(body, { status }),
    });
    const email = "signer@example.test";
    const refused = { ok: false, error };
    expect(await identity.requestCode(email, visitor)).toEqual(refused);
    expect(await identity.authenticateCode({ email, code, visitor })).toEqual(
      refused
    );
    expect(
      await identity.authenticateOAuthCode({ code: oauthCode, visitor })
    ).toEqual(refused);
  });

  it("asks Google to show the account chooser", async () => {
    const { identity } = setup();
    const result = await identity.googleAuthorizationUrl({
      state: "state",
      redirectUri: "https://foa.example.test/sign-in/google/callback",
    });
    if (!result.ok) throw Error("Expected an authorization URL");
    const query = new URL(result.value).searchParams;
    expect(query.get("provider")).toBe("GoogleOAuth");
    expect(query.get("provider_query_params[prompt]")).toBe("select_account");
  });

  it("honors provider rate limits without retrying sends", async () => {
    const { identity, requests } = setup({
      alwaysRespond: () =>
        Response.json(
          { message: "Synthetic rate limit" },
          { status: 429, headers: { "retry-after": "24" } }
        ),
    });
    await expect(identity.requestCode("signer@example.test")).resolves.toEqual({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: 24,
    });
    expect(requests).toHaveLength(1);
  });

  it("maps provider outages to a safe result without retrying sends", async () => {
    const { identity, requests } = setup({
      alwaysRespond: () =>
        Response.json(
          { message: "Sensitive provider payload" },
          { status: 503 }
        ),
    });
    await expect(identity.requestCode("signer@example.test")).resolves.toEqual({
      ok: false,
      error: "provider_unavailable",
    });
    expect(requests).toHaveLength(1);
  });

  it("uses only the API key for link repair and session revocation", async () => {
    const { maintenance, requests } = setup();
    await maintenance.setExternalId(providerUserId, "foa-id");
    await maintenance.revokeSession(providerSessionId);
    expect(requests).toEqual([
      {
        method: "PUT",
        path: `/user_management/users/${providerUserId}`,
        body: { external_id: "foa-id" },
      },
      {
        method: "POST",
        path: "/user_management/sessions/revoke",
        body: { session_id: providerSessionId },
      },
    ]);
  });

  it("acknowledges a missing session when retrying revocation", async () => {
    const { maintenance } = setup({
      alwaysRespond: () =>
        Response.json(
          { code: "session_not_found", message: "Session not found" },
          { status: 404 }
        ),
    });
    await expect(
      maintenance.revokeSession(providerSessionId)
    ).resolves.toBeUndefined();
  });
});
