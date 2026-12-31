// FOA authorizes and rate-limits each request. WorkOS alone issues the code
// and authenticates it; FOA owns accounts, consent and local authorization.
import { z } from "zod";

import { authorize } from "../access/can";
import { invalidInput, type InvalidInput } from "../input";
import { errorSummaryForLogs } from "../errors";
import type { SignUpConsentOutcome } from "../modules/consent";
import type { HumanCheckProof } from "../ports/human-check";
import type {
  IdentityFailure,
  IdentityProvider,
} from "../ports/identity-provider";
import type { UseCaseContext } from "../use-cases";
import { reserveCodeAllowance, reserveCodeGuess } from "./rate-limit";
import { allowedSignupMode } from "./signup-eligibility";
import {
  codeInput as code,
  nameInput as name,
  reportIdentityUnavailable,
  visitorMeta,
} from "./sign-in-shared";
import {
  AccountSuspended,
  openLinkedWorkOSSession,
  type LinkedSession,
  registerLinkedWorkOSAccount,
  revokeUnusedWorkOSSession,
  saveLinkedWorkOSSession,
} from "./workos-session";
import { reserveWorkOSAuthentication } from "./workos-retention-guard";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const invitationToken = z.string().trim().min(1).max(2048).optional();
// Absent until the browser has solved it: a refusal, not bad input.
const humanCheck = z
  .object({
    token: z.string().max(200),
    nonce: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })
  .optional();
const requestEmailCodeInput = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("sign-up"),
    name,
    email,
    invitationToken,
    humanCheck,
  }),
  z.object({ intent: z.literal("sign-in"), email, humanCheck }),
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

export type RequestEmailCodeInput = {
  humanCheck?: HumanCheckProof | undefined;
} & (
  | { intent?: "sign-in"; email: string }
  | {
      intent: "sign-up";
      name: string;
      email: string;
      invitationToken?: string;
    }
);
export type VerifyEmailCodeInput = z.input<typeof verifyEmailCodeInput>;

type EmailDisabled = { ok: false; error: "email_disabled" };
type ProviderUnavailable = { ok: false; error: "provider_unavailable" };
type RateLimited = {
  ok: false;
  error: "rate_limited";
  retryAfterSeconds: number;
};
/** WorkOS Radar refused the visitor, or wants a check FOA can't run. */
export type RadarRefusal = {
  ok: false;
  error: "blocked" | "email_challenge" | "sms_challenge";
};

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
  | RadarRefusal
  | RateLimited
  | { ok: false; error: "human_check_failed" };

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
  | RadarRefusal
  | RateLimited
  | {
      ok: false;
      error:
        | "code_invalid"
        | "code_expired"
        | "too_many_attempts"
        | "account_suspended"
        | "no_account";
    };

function isRadarRefusal(
  failure: IdentityFailure
): failure is IdentityFailure & RadarRefusal {
  return ["blocked", "email_challenge", "sms_challenge"].includes(
    failure.error
  );
}

async function signupModeFor(
  ctx: UseCaseContext,
  data: { email: string; invitationToken?: string | undefined }
) {
  return allowedSignupMode(ctx.db, data.email, {
    appEnv: ctx.appEnv,
    blindIndex: ctx.blindIndex,
    now: ctx.clock.now(),
    hasNativeInvitation: data.invitationToken !== undefined,
  });
}

async function acceptsSignupInvitation(
  ctx: UseCaseContext,
  provider: IdentityProvider,
  email: string,
  token: string
): Promise<boolean> {
  const invitation = await provider
    .acceptsInvitation(email, token)
    .catch(() => PROVIDER_UNAVAILABLE);
  if (!invitation.ok && invitation.error === "provider_unavailable") {
    reportIdentityUnavailable(ctx, "identity.check_invitation");
  }
  return invitation.ok && invitation.value;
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
  // Before anything that depends on the address, so the answer to a script
  // without a proof says nothing about it.
  const proof = data.humanCheck;
  if (
    !proof ||
    !(
      await ctx.db.transaction((tx) =>
        ctx.humanCheck.redeem(tx, proof, ctx.clock.now())
      )
    ).ok
  ) {
    return { ok: false, error: "human_check_failed" };
  }
  const signupMode =
    data.intent === "sign-up" ? await signupModeFor(ctx, data) : null;
  if (data.intent === "sign-up" && !signupMode) {
    return { ok: true };
  }

  const visitor = visitorMeta(ctx);
  const allowance = await reserveCodeAllowance(ctx.db, {
    to: { channel: "email", key: data.email },
    ip: visitor.ip,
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
    reportIdentityUnavailable(ctx, "identity.retention_guard");
    return PROVIDER_UNAVAILABLE;
  }
  if (
    data.intent === "sign-up" &&
    signupMode === "listed" &&
    data.invitationToken &&
    !(await acceptsSignupInvitation(
      ctx,
      provider,
      data.email,
      data.invitationToken
    ))
  ) {
    await allowance.refund();
    return { ok: true };
  }
  const requested = await provider
    .requestCode(data.email, visitor)
    .catch(() => PROVIDER_UNAVAILABLE);
  if (requested.ok) return { ok: true };
  if (requested.error === "rate_limited") {
    return {
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: requested.retryAfterSeconds ?? 60,
    };
  }
  if (isRadarRefusal(requested)) return { ok: false, error: requested.error };
  await allowance.refund();
  reportIdentityUnavailable(ctx, "identity.request_code");
  return PROVIDER_UNAVAILABLE;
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
  const signupMode =
    data.intent === "sign-up" ? await signupModeFor(ctx, data) : null;
  if (data.intent === "sign-up" && !signupMode) {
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
    reportIdentityUnavailable(ctx, "identity.retention_guard");
    return PROVIDER_UNAVAILABLE;
  }
  let invitationToken =
    data.intent === "sign-up" ? data.invitationToken : undefined;
  if (
    signupMode === "open" &&
    invitationToken &&
    !(await acceptsSignupInvitation(ctx, provider, data.email, invitationToken))
  ) {
    invitationToken = undefined;
  }
  const meta = visitorMeta(ctx);
  const guess = await reserveCodeGuess(ctx.db, {
    to: { channel: "email", key: data.email },
    ip: meta.ip,
    now: ctx.clock.now(),
    secret: ctx.auth.secret,
    limits: ctx.codeRequestLimits,
  });
  if (!guess.ok) return { ...guess, error: "rate_limited" };
  const verified = await provider.authenticateCode({
    email: data.email,
    code: data.code,
    ...(invitationToken ? { invitationToken } : {}),
    visitor: meta,
  });
  if (!verified.ok) {
    if (verified.error === "provider_unavailable") {
      await guess.refund();
      reportIdentityUnavailable(ctx, "identity.verify_code");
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
  await guess.refund();
  const { value: identity } = verified;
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
            hasNativeInvitation: invitationToken !== undefined,
            ...(data.messagesConsent
              ? { messagesConsent: data.messagesConsent }
              : {}),
          },
          meta
        )
      : openLinkedWorkOSSession(ctx, identity, data.email, meta));
  } catch (error) {
    await revokeUnusedWorkOSSession(
      ctx,
      provider,
      identity.providerSessionId
    ).catch(() =>
      reportIdentityUnavailable(ctx, "identity.cleanup_failed_login")
    );
    if (error instanceof AccountSuspended) {
      return { ok: false, error: "account_suspended" };
    }
    throw new Error(
      `Could not bind the WorkOS session: ${errorSummaryForLogs(error)}`
    );
  }
  if (!linked) {
    await revokeUnusedWorkOSSession(ctx, provider, identity.providerSessionId);
    return {
      ok: false,
      error: data.intent === "sign-up" ? "code_invalid" : "no_account",
    };
  }
  await saveLinkedWorkOSSession(ctx, provider, identity, linked);
  return {
    ok: true,
    userId: linked.userId,
    isNewAccount: linked.createdAccount === true,
    ...(linked.messagesConsent
      ? { messagesConsent: linked.messagesConsent }
      : {}),
  };
}
