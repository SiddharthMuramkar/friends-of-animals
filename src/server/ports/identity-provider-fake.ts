import { randomInt, randomUUID } from "node:crypto";
import { normaliseEmailAddress } from "./email";
import {
  IdentityUnavailableError,
  type IdentityErasure,
  type IdentityProvider,
  type IdentitySession,
} from "./identity-provider";

const MINUTE = 60_000;
const CODE_LIFETIME = 10 * MINUTE;
const ACCESS_TOKEN_LIFETIME = 5 * MINUTE;
const SESSION_LIFETIME = 30 * 24 * 60 * MINUTE;
const INVITE_LIFETIME = 7 * 24 * 60 * MINUTE;
const MAX_REQUESTS = 3;
const MAX_WRONG_CODES = 3;

type User = {
  id: string;
  email: string;
  externalId: string | null;
  displayName?: string;
};
type Code = { value: string; expiresAt: number; wrong: number };
type Session = {
  user: User;
  id: string;
  expiresAt: number;
  accessExpiresAt: number;
};

/** A capture-only WorkOS stand-in selected for local and CI runs. */
export function fakeIdentityProvider({
  now,
  captureCode,
  captureInvitation,
  googleEmail,
  googleName,
  newCode = () => String(randomInt(1_000_000)).padStart(6, "0"),
  accessTokenLifetimeMs = ACCESS_TOKEN_LIFETIME,
}: {
  now: () => Date;
  captureCode: (email: string, code: string) => Promise<void>;
  captureInvitation?: (email: string, token: string) => Promise<void>;
  /** The controlled Google account returned by the local or test fake. */
  googleEmail?: string;
  /** Optional profile name returned for the controlled Google account. */
  googleName?: string;
  newCode?: () => string;
  /** Local development runs without a shared provider behind its Proxy. */
  accessTokenLifetimeMs?: number;
}): IdentityProvider & IdentityErasure {
  const users = new Map<string, User>();
  const codes = new Map<string, Code>();
  const googleCodes = new Map<string, number>();
  const requests = new Map<string, number[]>();
  const sessions = new Map<string, Session>();
  const invitations = new Map<string, { email: string; expiresAt: number }>();
  function acceptsInvitation(address: string, token: string) {
    const invitation = invitations.get(token);
    return (
      !!invitation &&
      invitation.email === normaliseEmailAddress(address) &&
      invitation.expiresAt > now().getTime()
    );
  }

  function seal(session: Session) {
    const sealedSession = `fake-${randomUUID()}`;
    sessions.set(sealedSession, session);
    return sessionValue(session, sealedSession);
  }

  function openSession(email: string, time: number, displayName?: string) {
    let user = users.get(email);
    if (!user) {
      user = {
        id: `user_${randomUUID()}`,
        email,
        externalId: null,
        ...(displayName ? { displayName } : {}),
      };
      users.set(email, user);
    } else if (displayName && !user.displayName) {
      user.displayName = displayName;
    }
    return seal({
      user,
      id: `session_${randomUUID()}`,
      expiresAt: time + SESSION_LIFETIME,
      accessExpiresAt: time + accessTokenLifetimeMs,
    });
  }

  return {
    async acceptsInvitation(address, token) {
      return { ok: true, value: acceptsInvitation(address, token) };
    },
    async requestCode(address) {
      const email = normaliseEmailAddress(address);
      const time = now().getTime();
      const recent = (requests.get(email) ?? []).filter(
        (sentAt) => sentAt > time - MINUTE
      );
      if (recent.length >= MAX_REQUESTS) {
        return {
          ok: false,
          error: "rate_limited",
          retryAfterSeconds: Math.ceil((recent[0]! + MINUTE - time) / 1000),
        };
      }
      requests.set(email, [...recent, time]);
      const previous = codes.get(email);
      const number = newCode();
      const challenge = {
        value:
          number === previous?.value
            ? String((Number(number) + 1) % 1_000_000).padStart(6, "0")
            : number,
        expiresAt: time + CODE_LIFETIME,
        wrong: 0,
      };
      codes.set(email, challenge);
      try {
        await captureCode(email, challenge.value);
      } catch {
        if (codes.get(email) === challenge) {
          if (previous) codes.set(email, previous);
          else codes.delete(email);
        }
        return { ok: false, error: "provider_unavailable" };
      }
      return { ok: true, value: undefined };
    },
    async authenticateCode({ email: address, code, invitationToken }) {
      const email = normaliseEmailAddress(address);
      const time = now().getTime();
      const pending = codes.get(email);
      if (!pending) return { ok: false, error: "code_invalid" };
      if (time >= pending.expiresAt) {
        return { ok: false, error: "code_expired" };
      }
      if (pending.wrong >= MAX_WRONG_CODES) {
        return { ok: false, error: "too_many_attempts" };
      }
      if (code !== pending.value) {
        pending.wrong++;
        return {
          ok: false,
          error:
            pending.wrong === MAX_WRONG_CODES
              ? "too_many_attempts"
              : "code_invalid",
        };
      }
      if (invitationToken && !acceptsInvitation(email, invitationToken)) {
        return { ok: false, error: "code_invalid" };
      }
      if (invitationToken) invitations.delete(invitationToken);
      codes.delete(email);
      return { ok: true, value: openSession(email, time) };
    },
    async googleAuthorizationUrl({ state, redirectUri }) {
      if (!googleEmail) return { ok: false, error: "provider_unavailable" };
      const callback = new URL(redirectUri);
      const time = now().getTime();
      for (const [code, expiresAt] of googleCodes) {
        if (expiresAt <= time) googleCodes.delete(code);
      }
      const code = randomUUID();
      googleCodes.set(code, time + CODE_LIFETIME);
      callback.searchParams.set("state", state);
      callback.searchParams.set("code", code);
      return { ok: true, value: callback.toString() };
    },
    async authenticateOAuthCode({ code, invitationToken }) {
      const expiresAt = googleCodes.get(code);
      if (!googleEmail || expiresAt === undefined)
        return { ok: false, error: "code_invalid" };
      googleCodes.delete(code);
      const time = now().getTime();
      if (time >= expiresAt) return { ok: false, error: "code_expired" };
      const email = normaliseEmailAddress(googleEmail);
      if (invitationToken && !acceptsInvitation(email, invitationToken)) {
        return { ok: false, error: "code_invalid" };
      }
      if (invitationToken) invitations.delete(invitationToken);
      return {
        ok: true,
        value: openSession(email, time, googleName?.trim() || undefined),
      };
    },
    async readSession(sealedSession) {
      const session = sessions.get(sealedSession);
      const time = now().getTime();
      return session &&
        time < session.expiresAt &&
        time < session.accessExpiresAt
        ? sessionValue(session, sealedSession)
        : null;
    },
    async refreshSession(sealedSession) {
      const session = sessions.get(sealedSession);
      const time = now().getTime();
      if (!session || time >= session.expiresAt) return null;
      sessions.delete(sealedSession);
      return seal({
        ...session,
        accessExpiresAt: time + accessTokenLifetimeMs,
      });
    },
    async setExternalId(providerUserId, externalId) {
      const user = [...users.values()].find(({ id }) => id === providerUserId);
      if (!user) throw new IdentityUnavailableError();
      user.externalId = externalId;
    },
    async revokeSession(providerSessionId) {
      for (const [key, session] of sessions) {
        if (session.id === providerSessionId) sessions.delete(key);
      }
    },
    async deleteIdentity(providerUserId, formerUserId) {
      const user = [...users.values()].find(({ id }) => id === providerUserId);
      if (!user) return;
      if (user.externalId !== null && user.externalId !== formerUserId) {
        throw new IdentityUnavailableError();
      }
      users.delete(user.email);
      codes.delete(user.email);
      for (const [key, session] of sessions) {
        if (session.user.id === providerUserId) sessions.delete(key);
      }
    },
    async sendInvitation(address) {
      const email = normaliseEmailAddress(address);
      const token = randomUUID();
      try {
        await captureInvitation?.(email, token);
      } catch {
        return { ok: false, error: "provider_unavailable" };
      }
      invitations.set(token, {
        email,
        expiresAt: now().getTime() + INVITE_LIFETIME,
      });
      return {
        ok: true,
        value: { providerInvitationId: `invitation_${randomUUID()}` },
      };
    },
  };
}

function sessionValue(
  session: Session,
  sealedSession: string
): IdentitySession {
  return {
    providerUserId: session.user.id,
    providerSessionId: session.id,
    email: session.user.email,
    externalId: session.user.externalId,
    ...(session.user.displayName
      ? { displayName: session.user.displayName }
      : {}),
    sealedSession,
  };
}
