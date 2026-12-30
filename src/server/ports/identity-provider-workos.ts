// Kept free of Next imports for the API-key-only Worker.
import { isIP } from "node:net";
import {
  BadRequestException,
  GenericServerException,
  NotFoundException,
  OauthException,
  RateLimitExceededException,
  UnprocessableEntityException,
  WorkOS,
  type User,
} from "@workos-inc/node";
import type { RequestMeta } from "../actor";
import { normaliseEmailAddress } from "./email";
import {
  IdentityUnavailableError,
  type IdentityErasure,
  type IdentityFailure,
  type IdentityMaintenance,
  type IdentityProvider,
  type IdentitySession,
  type WorkOSIdentityDirectory,
  type WorkOSIdentityPresence,
} from "./identity-provider";

export type WorkosWebsiteConfig = {
  apiKey: string;
  clientId: string;
  cookiePassword: string;
  rehearsalRecipients?: ReadonlySet<string>;
};

const UNAVAILABLE = { ok: false, error: "provider_unavailable" } as const;
const INVALID = { ok: false, error: "code_invalid" } as const;
const CODE_REQUEST_ACCEPTED = { ok: true, value: undefined } as const;
const TIMEOUT_MS = 5_000;

function workosClient(
  apiKey: string,
  clientId?: string,
  fetchFn?: typeof fetch
) {
  return new WorkOS(apiKey, {
    ...(clientId
      ? {
          clientId,
          issuer: `https://api.workos.com/user_management/${clientId}`,
        }
      : {}),
    ...(fetchFn ? { fetchFn } : {}),
    timeout: TIMEOUT_MS,
    // A lost response may have delivered a code or consumed a refresh token.
    // Let the caller handle uncertainty. Do not send a second provider request.
    maxRetries: 0,
  }).userManagement;
}

/** What Radar judges a sign-in by; an address WorkOS would refuse is left out. */
function radarFields(visitor: RequestMeta | undefined) {
  return {
    ...(visitor && isIP(visitor.ip) ? { ipAddress: visitor.ip } : {}),
    ...(visitor?.userAgent ? { userAgent: visitor.userAgent } : {}),
  };
}

function structuredCode(error: unknown) {
  if (error instanceof OauthException) return error.error;
  if (
    error instanceof BadRequestException ||
    error instanceof UnprocessableEntityException ||
    error instanceof NotFoundException
  )
    return error.code;
  return undefined;
}

/**
 * WorkOS Radar's refusals: a block, which gives no reason, or one more code
 * to enter, which FOA has no form for. Its code comes under either key, in
 * whichever exception the SDK makes of the status.
 */
function radarRefusal(error: unknown): IdentityFailure | null {
  const raw =
    error instanceof OauthException || error instanceof GenericServerException
      ? (error.rawData as { code?: unknown; error?: unknown } | undefined)
      : undefined;
  for (const code of [structuredCode(error), raw?.code, raw?.error]) {
    switch (code) {
      case "policy_denied":
        return { ok: false, error: "blocked" };
      case "radar_email_challenge":
        return { ok: false, error: "email_challenge" };
      case "radar_sms_challenge":
        return { ok: false, error: "sms_challenge" };
    }
  }
  return null;
}

function expectedFailure(error: unknown): IdentityFailure {
  if (error instanceof RateLimitExceededException) {
    return {
      ok: false,
      error: "rate_limited",
      retryAfterSeconds:
        error.retryAfter && error.retryAfter > 0 ? error.retryAfter : 60,
    };
  }
  const refused = radarRefusal(error);
  if (refused) return refused;
  // Magic Auth returns these refusals as a plain HTTP 400 response. The
  // SDK wraps that response in GenericServerException.
  if (error instanceof GenericServerException && error.status === 400) {
    switch (error.code) {
      case "invalid_one_time_code":
      case "one_time_code_previously_used":
        return INVALID;
      case "one_time_code_too_many_attempts":
        return { ok: false, error: "too_many_attempts" };
    }
  }
  switch (structuredCode(error)) {
    case "code_expired":
    case "magic_auth_code_expired":
      return { ok: false, error: "code_expired" };
    case "too_many_attempts":
    case "magic_auth_attempts_exceeded":
      return { ok: false, error: "too_many_attempts" };
    case "invalid_code":
    case "invalid_magic_auth_code":
    case "invalid_invitation":
    case "user_not_found":
      return INVALID;
    case "invalid_grant": {
      // The OAuth response sometimes supplies only the broad grant code.
      const description =
        error instanceof OauthException ? error.errorDescription : "";
      if (/expired/i.test(description ?? ""))
        return { ok: false, error: "code_expired" };
      if (/attempts|too many/i.test(description ?? ""))
        return { ok: false, error: "too_many_attempts" };
      return INVALID;
    }
    default:
      return UNAVAILABLE;
  }
}

function maintenance(client: WorkOS["userManagement"]): IdentityMaintenance {
  return {
    async setExternalId(providerUserId, externalId) {
      try {
        await client.updateUser({ userId: providerUserId, externalId });
      } catch {
        throw new IdentityUnavailableError();
      }
    },
    async revokeSession(providerSessionId) {
      try {
        await client.revokeSession({ sessionId: providerSessionId });
      } catch (error) {
        if (
          error instanceof NotFoundException ||
          [
            "session_not_found",
            "session_already_revoked",
            "session_not_active",
          ].includes(structuredCode(error) ?? "")
        )
          return;
        throw new IdentityUnavailableError();
      }
    },
  };
}

/** The Worker never needs a browser session secret or an AuthKit client ID. */
export function workosIdentityMaintenance(
  apiKey: string,
  fetchFn?: typeof fetch
): IdentityMaintenance & IdentityErasure {
  const client = workosClient(apiKey, undefined, fetchFn);
  return {
    ...maintenance(client),
    async deleteIdentity(providerUserId, formerUserId) {
      try {
        const current = await client.getUser(providerUserId);
        if (
          current.id !== providerUserId ||
          (current.externalId != null && current.externalId !== formerUserId)
        ) {
          throw new IdentityUnavailableError();
        }
        await client.deleteUser(providerUserId);
      } catch (error) {
        if (error instanceof NotFoundException) return;
        throw new IdentityUnavailableError();
      }
    },
  };
}

function presence(user: User): WorkOSIdentityPresence {
  return {
    providerUserId: user.id,
    email: user.email,
    createdAt: user.createdAt,
    lastSignInAt: user.lastSignInAt,
    hasExternalId: user.externalId !== null,
  };
}

export function workosIdentityDirectory(
  apiKey: string,
  exclusiveWriter: boolean,
  fetchFn?: typeof fetch
): WorkOSIdentityDirectory {
  const client = workosClient(apiKey, undefined, fetchFn);
  return {
    async list({ after, limit }) {
      try {
        const page = await client.listUsers({ after, limit, order: "asc" });
        return {
          identities: page.data.slice(0, limit).map(presence),
          nextCursor: page.listMetadata.after ?? null,
        };
      } catch {
        throw new IdentityUnavailableError();
      }
    },
    async inspect(id) {
      try {
        return presence(await client.getUser(id));
      } catch (error) {
        if (error instanceof NotFoundException) return null;
        throw new IdentityUnavailableError();
      }
    },
    ...(exclusiveWriter
      ? {
          async removeUnused(id: string) {
            try {
              await client.deleteUser(id);
            } catch (error) {
              if (error instanceof NotFoundException) return;
              throw new IdentityUnavailableError();
            }
          },
        }
      : {}),
  };
}

function displayNameForUser(user: User): string | null {
  const full = user.name?.trim();
  if (full) return full;
  const parts = [user.firstName, user.lastName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(" ");
  return parts || null;
}

export function workosIdentityProvider(
  config: WorkosWebsiteConfig,
  fetchFn?: typeof fetch
): IdentityProvider {
  const client = workosClient(config.apiKey, config.clientId, fetchFn);
  const providerMaintenance = maintenance(client);
  const allowsRecipient = (email: string) =>
    config.rehearsalRecipients?.has(email) ?? true;
  const cookie = (sealedSession: string) =>
    client.loadSealedSession({
      sessionData: sealedSession,
      cookiePassword: config.cookiePassword,
    });

  async function verifiedSession(
    user: User,
    accessToken: string,
    sealedSession: string
  ): Promise<IdentitySession | null> {
    if (user.emailVerified !== true || typeof user.email !== "string")
      return null;
    const claims = await client.verifyAccessToken(accessToken);
    if (
      !claims ||
      claims.sub !== user.id ||
      claims.client_id !== config.clientId ||
      claims.act !== undefined
    )
      return null;
    const displayName = displayNameForUser(user);
    return {
      providerUserId: user.id,
      providerSessionId: claims.sid,
      email: normaliseEmailAddress(user.email),
      externalId: user.externalId,
      ...(displayName ? { displayName } : {}),
      sealedSession,
    };
  }

  return {
    ...providerMaintenance,
    async acceptsInvitation(email, token) {
      try {
        const invitation = await client.findInvitationByToken(token);
        return {
          ok: true,
          value:
            invitation.state === "pending" &&
            invitation.expiresAt.getTime() > Date.now() &&
            normaliseEmailAddress(invitation.email) ===
              normaliseEmailAddress(email),
        };
      } catch (error) {
        if (
          error instanceof NotFoundException ||
          structuredCode(error) === "invalid_invitation"
        ) {
          return { ok: true, value: false };
        }
        return expectedFailure(error);
      }
    },
    async requestCode(address, visitor) {
      const email = normaliseEmailAddress(address);
      // The public response does not disclose the controlled inbox list.
      if (!allowsRecipient(email)) return CODE_REQUEST_ACCEPTED;
      try {
        // WorkOS sends the email. The SDK also returns the code, so discard
        // its entire response and never send a second application message.
        await client.createMagicAuth({ email, ...radarFields(visitor) });
        return CODE_REQUEST_ACCEPTED;
      } catch (error) {
        if (structuredCode(error) === "user_not_found")
          return CODE_REQUEST_ACCEPTED;
        return expectedFailure(error);
      }
    },
    async authenticateCode({ email: address, code, invitationToken, visitor }) {
      const email = normaliseEmailAddress(address);
      if (!allowsRecipient(email)) return INVALID;
      try {
        const result = await client.authenticateWithMagicAuth({
          email,
          code,
          ...(invitationToken ? { invitationToken } : {}),
          ...radarFields(visitor),
          session: { sealSession: true, cookiePassword: config.cookiePassword },
        });
        if (
          !result.sealedSession ||
          result.impersonator ||
          (result.authenticationMethod &&
            result.authenticationMethod !== "MagicAuth")
        )
          return UNAVAILABLE;
        const verified = await verifiedSession(
          result.user,
          result.accessToken,
          result.sealedSession
        );
        if (!verified || verified.email !== email) return UNAVAILABLE;
        return { ok: true, value: verified };
      } catch (error) {
        return expectedFailure(error);
      }
    },
    async googleAuthorizationUrl({ state, redirectUri }) {
      try {
        return {
          ok: true,
          value: client.getAuthorizationUrl({
            provider: "GoogleOAuth",
            // Google otherwise goes straight on with the account already
            // open, which on a shared staff-room computer is someone else's.
            providerQueryParams: { prompt: "select_account" },
            state,
            redirectUri,
          }),
        };
      } catch {
        return UNAVAILABLE;
      }
    },
    async authenticateOAuthCode({ code, invitationToken, visitor }) {
      try {
        const result = await client.authenticateWithCode({
          code,
          ...(invitationToken ? { invitationToken } : {}),
          ...radarFields(visitor),
          session: { sealSession: true, cookiePassword: config.cookiePassword },
        });
        if (
          !result.sealedSession ||
          result.impersonator ||
          (result.authenticationMethod !== undefined &&
            result.authenticationMethod !== "GoogleOAuth")
        )
          return UNAVAILABLE;
        const verified = await verifiedSession(
          result.user,
          result.accessToken,
          result.sealedSession
        );
        if (!verified) return UNAVAILABLE;
        if (!allowsRecipient(verified.email)) {
          await providerMaintenance.revokeSession(verified.providerSessionId);
          return INVALID;
        }
        return { ok: true, value: verified };
      } catch (error) {
        return expectedFailure(error);
      }
    },
    async readSession(sealedSession) {
      try {
        const result = await cookie(sealedSession).authenticate();
        if (!result.authenticated) return null;
        return await verifiedSession(
          result.user,
          result.accessToken,
          sealedSession
        );
      } catch {
        return null;
      }
    },
    async refreshSession(sealedSession) {
      try {
        const result = await cookie(sealedSession).refresh();
        if (!result.authenticated || !result.sealedSession || !result.session)
          return null;
        return await verifiedSession(
          result.user,
          result.session.accessToken,
          result.sealedSession
        );
      } catch {
        return null;
      }
    },
    async sendInvitation(address) {
      const email = normaliseEmailAddress(address);
      if (!allowsRecipient(email))
        return { ok: false, error: "recipient_not_allowed" };
      try {
        const result = await client.sendInvitation({ email });
        return { ok: true, value: { providerInvitationId: result.id } };
      } catch (error) {
        return expectedFailure(error);
      }
    },
  };
}
