import type { RequestMeta } from "../actor";

/** WorkOS verifies an email address; FOA owns Users and their permissions. */
export type IdentitySession = {
  providerUserId: string;
  providerSessionId: string;
  email: string;
  externalId: string | null;
  displayName?: string | null;
  sealedSession: string;
};

export type IdentityFailure = {
  ok: false;
  error:
    | "code_invalid"
    | "code_expired"
    | "too_many_attempts"
    | "rate_limited"
    /** WorkOS Radar refused this visitor. */
    | "blocked"
    /** Radar wants one more code, by email or text, that FOA can't take yet. */
    | "email_challenge"
    | "sms_challenge"
    | "provider_unavailable";
  retryAfterSeconds?: number;
};

export type IdentityResult<T> = { ok: true; value: T } | IdentityFailure;

/** A server-to-server failure safe to report without provider response data. */
export class IdentityUnavailableError extends Error {
  override name = "IdentityUnavailableError";

  constructor() {
    super("The identity provider is unavailable");
  }
}

/** User and session operations available to a worker holding only an API key. */
export interface IdentityMaintenance {
  setExternalId(providerUserId: string, externalId: string): Promise<void>;
  revokeSession(providerSessionId: string): Promise<void>;
}

/** The worker deletes only the provider identity scoped to an approved FOA erasure. */
export interface IdentityErasure {
  deleteIdentity(providerUserId: string, formerUserId: string): Promise<void>;
}

/** The minimal user projection kept in memory during the scheduled scan. */
export type WorkOSIdentityPresence = {
  providerUserId: string;
  email: string;
  createdAt: Date;
  lastSignInAt: Date | null;
  hasExternalId: boolean;
};

export interface WorkOSIdentityDirectory {
  list(input: { after?: string | undefined; limit: number }): Promise<{
    identities: WorkOSIdentityPresence[];
    nextCursor: string | null;
  }>;
  inspect(providerUserId: string): Promise<WorkOSIdentityPresence | null>;
  /** Only available when FOA controls every writer in this WorkOS environment. */
  removeUnused?: (providerUserId: string) => Promise<void>;
}

/**
 * `visitor` is whose browser asked: WorkOS Radar judges their address and
 * browser, not this server's.
 */
export interface IdentityProvider extends IdentityMaintenance {
  /** Deliver a code. Never return the received code to the caller. */
  requestCode(
    email: string,
    visitor?: RequestMeta
  ): Promise<IdentityResult<void>>;
  /** Whether an unexpired invitation is pending for this email. */
  acceptsInvitation(
    email: string,
    token: string
  ): Promise<IdentityResult<boolean>>;
  authenticateCode(input: {
    email: string;
    code: string;
    invitationToken?: string | undefined;
    visitor?: RequestMeta;
  }): Promise<IdentityResult<IdentitySession>>;
  googleAuthorizationUrl(input: {
    state: string;
    redirectUri: string;
  }): Promise<IdentityResult<string>>;
  authenticateOAuthCode(input: {
    code: string;
    invitationToken?: string | undefined;
    visitor?: RequestMeta;
  }): Promise<IdentityResult<IdentitySession>>;
  readSession(sealedSession: string): Promise<IdentitySession | null>;
  refreshSession(sealedSession: string): Promise<IdentitySession | null>;
  sendInvitation(
    email: string
  ): Promise<
    | IdentityResult<{ providerInvitationId: string }>
    | { ok: false; error: "recipient_not_allowed" }
  >;
}
