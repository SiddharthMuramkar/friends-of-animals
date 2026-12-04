// FOA authorizes and rate-limits each request. WorkOS alone issues the code
// and authenticates it; FOA owns accounts, consent and local authorization.
import { z } from "zod";

import { authorize } from "../access/can";
import { uuidv7 } from "../ids";
import { invalidInput, type InvalidInput } from "../input";
import { errorSummaryForLogs } from "../errors";
import type { SignUpConsentOutcome } from "../modules/consent";
import { emit } from "../outbox/emit";
import {
  IdentityUnavailableError,
  type IdentityProvider,
  type IdentitySession,
} from "../ports/identity-provider";
import type { UseCaseContext } from "../use-cases";
import { reserveCodeAllowance } from "./rate-limit";
import { endSessions } from "./session-mutations";
import { isSignupAllowed } from "./signup-eligibility";
import {
  codeInput as code,
  nameInput as name,
  visitorMeta,
} from "./sign-in-shared";
import {
  openLinkedWorkOSSession,
  type LinkedSession,
  registerLinkedWorkOSAccount,
} from "./workos-session";
import { reserveWorkOSAuthentication } from "./workos-retention-guard";
import { saveWorkosSessionCookie } from "./workos-session-cookie";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const invitationToken = z.string().trim().min(1).max(2048).optional();
const requestEmailCodeInput = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("sign-up"), name, email, invitationToken }),
  z.object({ intent: z.literal("sign-in"), email }),
]);
const verifyEmailCodeInput = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("sign-up"),
    name,
    email,
    code,
    invitationToken,
    messagesConsent: z.uuid().optional(),
  }),
  z.object({ intent: z.literal("sign-in"), email, code }),
]);

export type RequestEmailCodeInput =
  | { intent?: "sign-in"; email: string }
  | {
      intent: "sign-up";
      name: string;
      email: string;
      invitationToken?: string;
    };
export type VerifyEmailCodeInput = z.input<typeof verifyEmailCodeInput>;

type EmailDisabled = { ok: false; error: "email_disabled" };
type ProviderUnavailable = { ok: false; error: "provider_unavailable" };

const EMAIL_DISABLED: EmailDisabled = { ok: false, error: "email_disabled" };
const PROVIDER_UNAVAILABLE: ProviderUnavailable = {
  ok: false,
  error: "provider_unavailable",
};

export type RequestEmailCodeResult =
  | { ok: true }
  | InvalidInput
  | EmailDisabled
  | ProviderUnavailable
  | { ok: false; error: "rate_limited"; retryAfterSeconds: number };

export type VerifyEmailCodeResult =
  | {
      ok: true;
      userId: string;
      isNewAccount: boolean;
      messagesConsent?: SignUpConsentOutcome;
    }
  | InvalidInput
  | EmailDisabled
  | ProviderUnavailable
  | {
      ok: false;
      error:
        | "code_invalid"
        | "code_expired"
        | "too_many_attempts"
        | "no_account";
    };

async function allowedToSignUp(
  ctx: UseCaseContext,
  data: { email: string; invitationToken?: string | undefined }
): Promise<boolean> {
  return isSignupAllowed(ctx.db, data.email, {
    appEnv: ctx.appEnv,
    blindIndex: ctx.blindIndex,
    now: ctx.clock.now(),
    hasNativeInvitation: data.invitationToken !== undefined,
  });
}

function reportUnavailable(ctx: UseCaseContext, where: string): void {
  ctx.errors.report(new IdentityUnavailableError(), { where });
}

export async function requestEmailCode(
  ctx: UseCaseContext,
  input: RequestEmailCodeInput
): Promise<RequestEmailCodeResult> {
  await authorize(ctx, "requestEmailCode");
  const provider = ctx.identityProvider;
  if (!provider || !(await ctx.settings.get("auth.emailSignIn"))) {
    return EMAIL_DISABLED;
  }
  const parsed = requestEmailCodeInput.safeParse({
    intent: "sign-in",
    ...input,
  });
  if (!parsed.success) return invalidInput(parsed.error);
  const { data } = parsed;
  if (data.intent === "sign-up" && !(await allowedToSignUp(ctx, data))) {
    return { ok: true };
  }

  const allowance = await reserveCodeAllowance(ctx.db, {
    to: { channel: "email", key: data.email },
    ip: visitorMeta(ctx).ip,
    now: ctx.clock.now(),
    secret: ctx.auth.secret,
    limits: ctx.codeRequestLimits,
  });
  if (!allowance.ok) {
    return {
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: allowance.retryAfterSeconds,
    };
  }

  const reserved = await reserveWorkOSAuthentication(
    ctx.db,
    ctx.blindIndex,
    data.email,
    ctx.clock.now()
  );
  if (reserved !== "reserved") {
    await allowance.refund();
    if (reserved === "cleanup_pending") return { ok: true };
    reportUnavailable(ctx, "identity.retention_guard");
    return PROVIDER_UNAVAILABLE;
  }
  if (data.intent === "sign-up" && data.invitationToken) {
    const invitation = await provider
      .acceptsInvitation(data.email, data.invitationToken)
      .catch(() => PROVIDER_UNAVAILABLE);
    if (!invitation.ok || !invitation.value) {
      await allowance.refund();
      if (!invitation.ok && invitation.error === "provider_unavailable") {
        reportUnavailable(ctx, "identity.check_invitation");
      }
      return { ok: true };
    }
  }
  const requested = await provider
    .requestCode(data.email)
    .catch(() => PROVIDER_UNAVAILABLE);
  if (requested.ok) return { ok: true };
  if (requested.error === "rate_limited") {
    return {
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: requested.retryAfterSeconds ?? 60,
    };
  }
  await allowance.refund();
  reportUnavailable(ctx, "identity.request_code");
  return PROVIDER_UNAVAILABLE;
}

async function revokeUnusedSession(
  ctx: UseCaseContext,
  provider: IdentityProvider,
  identity: IdentitySession
): Promise<void> {
  try {
    await provider.revokeSession(identity.providerSessionId);
  } catch {
    await ctx.db.transaction((tx) =>
      emit(tx, ctx.clock, {
        type: "identity.session_ended",
        aggregate: { type: "session", id: uuidv7(ctx.clock.now()) },
        payload: { providerSessionId: identity.providerSessionId },
      })
    );
    reportUnavailable(ctx, "identity.revoke_unused_session");
  }
}

export async function verifyEmailCode(
  ctx: UseCaseContext,
  input: VerifyEmailCodeInput
): Promise<VerifyEmailCodeResult> {
  await authorize(ctx, "verifyEmailCode");
  const provider = ctx.identityProvider;
  if (!provider || !(await ctx.settings.get("auth.emailSignIn"))) {
    return EMAIL_DISABLED;
  }
  const parsed = verifyEmailCodeInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { data } = parsed;
  if (data.intent === "sign-up" && !(await allowedToSignUp(ctx, data))) {
    return { ok: false, error: "code_invalid" };
  }
  const reserved = await reserveWorkOSAuthentication(
    ctx.db,
    ctx.blindIndex,
    data.email,
    ctx.clock.now()
  );
  if (reserved === "cleanup_pending")
    return { ok: false, error: "code_invalid" };
  if (reserved !== "reserved") {
    reportUnavailable(ctx, "identity.retention_guard");
    return PROVIDER_UNAVAILABLE;
  }
  const verified = await provider.authenticateCode({
    email: data.email,
    code: data.code,
    ...(data.intent === "sign-up"
      ? { invitationToken: data.invitationToken }
      : {}),
  });
  if (!verified.ok) {
    if (verified.error === "provider_unavailable") {
      reportUnavailable(ctx, "identity.verify_code");
      return PROVIDER_UNAVAILABLE;
    }
    return {
      ok: false,
      error:
        verified.error === "rate_limited"
          ? "too_many_attempts"
          : verified.error,
    };
  }
  const { value: identity } = verified;
  const meta = visitorMeta(ctx);
  let linked:
    | (LinkedSession & {
        createdAccount?: boolean;
        messagesConsent?: SignUpConsentOutcome;
      })
    | null;
  try {
    linked = await (data.intent === "sign-up"
      ? registerLinkedWorkOSAccount(
          ctx,
          identity,
          {
            name: data.name,
            email: data.email,
            hasNativeInvitation: data.invitationToken !== undefined,
            ...(data.messagesConsent
              ? { messagesConsent: data.messagesConsent }
              : {}),
          },
          meta
        )
      : openLinkedWorkOSSession(ctx, identity, data.email, meta));
  } catch (error) {
    await revokeUnusedSession(ctx, provider, identity).catch(() =>
      reportUnavailable(ctx, "identity.cleanup_failed_login")
    );
    throw new Error(
      `Could not bind the WorkOS session: ${errorSummaryForLogs(error)}`
    );
  }
  if (!linked) {
    await revokeUnusedSession(ctx, provider, identity);
    return {
      ok: false,
      error: data.intent === "sign-up" ? "code_invalid" : "no_account",
    };
  }
  if (!identity.externalId) {
    try {
      await provider.setExternalId(identity.providerUserId, linked.userId);
    } catch {
      // The verified email and local link stay authoritative. A subsequent
      // successful sign-in repairs the provider's opaque reference.
      reportUnavailable(ctx, "identity.repair_external_id");
    }
  }

  const { userId, sessionId, expiresAt } = linked;
  try {
    await saveWorkosSessionCookie(
      ctx.cookies,
      ctx.appEnv,
      identity.sealedSession,
      expiresAt
    );
  } catch {
    await ctx.db.transaction((tx) =>
      endSessions(tx, ctx.clock, { userIds: [userId], sessionId })
    );
    throw new Error("Could not save the authenticated session cookie");
  }
  return {
    ok: true,
    userId: linked.userId,
    isNewAccount: linked.createdAccount === true,
    ...(linked.messagesConsent
      ? { messagesConsent: linked.messagesConsent }
      : {}),
  };
}
