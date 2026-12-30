import { z } from "zod";

import { authorize } from "../access/can";
import { errorSummaryForLogs } from "../errors";
import { invalidInput, type InvalidInput } from "../input";
import { normaliseEmailAddress } from "../ports/email";
import type { IdentityFailure } from "../ports/identity-provider";
import type { UseCaseContext } from "../use-cases";
import { reserveGoogleSignInAllowance } from "./rate-limit";
import {
  nameInput,
  reportIdentityUnavailable,
  visitorMeta,
} from "./sign-in-shared";
import { signupAccessMode } from "./signup-eligibility";
import { reserveWorkOSAuthentication } from "./workos-retention-guard";
import {
  AccountSuspended,
  openLinkedWorkOSSession,
  registerLinkedWorkOSAccount,
  revokeUnusedWorkOSSession,
  saveLinkedWorkOSSession,
  type LinkedSession,
} from "./workos-session";

const googleIntent = z.enum(["sign-in", "sign-up"]);
export type GoogleSignInIntent = z.infer<typeof googleIntent>;

const startInput = z.object({
  state: z.string().min(1).max(128),
  redirectUri: z.url({ protocol: /^https?$/ }),
  intent: googleIntent.default("sign-in"),
});
const completeInput = z.object({
  code: z.string().min(1).max(2048),
  intent: googleIntent.default("sign-in"),
  invitationToken: z.string().min(1).max(512).optional(),
});

export type StartGoogleSignInInput = z.input<typeof startInput>;
export type StartGoogleSignInResult =
  | { ok: true; url: string }
  | { ok: false; error: "signup_closed" }
  | InvalidInput
  | IdentityFailure;
export type CompleteGoogleSignInInput = z.input<typeof completeInput>;
export type CompleteGoogleSignInResult =
  | { ok: true; userId: string; sessionId: string }
  | {
      ok: false;
      error:
        | "account_suspended"
        | "no_account"
        | "signup_closed"
        | "signup_not_allowed";
    }
  | InvalidInput
  | IdentityFailure;

const PROVIDER_UNAVAILABLE = {
  ok: false,
  error: "provider_unavailable",
} as const;

function accountNameForGoogle(
  displayName: string | null | undefined,
  email: string
): string {
  const candidate = displayName
    ?.replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .trim();
  if (candidate && nameInput.safeParse(candidate).success) return candidate;
  const local = (email.split("@")[0] ?? "")
    .replace(/[._+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .trim();
  if (local && nameInput.safeParse(local).success) return local;
  return "Friend";
}

async function googleSignInProvider(ctx: UseCaseContext) {
  return (await ctx.settings.get("auth.googleSignIn"))
    ? ctx.identityProvider
    : null;
}

async function reserveGoogleSignIn(
  ctx: UseCaseContext,
  phase: "start" | "complete"
) {
  const allowance = await reserveGoogleSignInAllowance(ctx.db, {
    phase,
    ip: visitorMeta(ctx).ip,
    now: ctx.clock.now(),
    secret: ctx.auth.secret,
    limits: ctx.codeRequestLimits,
  });
  if (!allowance.ok) return { ...allowance, error: "rate_limited" } as const;

  // The provider cannot tell us the email until it exchanges the code.
  const reserved = await reserveWorkOSAuthentication(
    ctx.db,
    ctx.blindIndex,
    undefined,
    ctx.clock.now()
  );
  if (reserved !== "reserved") {
    await allowance.refund();
    reportIdentityUnavailable(ctx, "identity.retention_guard");
    return PROVIDER_UNAVAILABLE;
  }
  return allowance;
}

export async function startGoogleSignIn(
  ctx: UseCaseContext,
  input: StartGoogleSignInInput
): Promise<StartGoogleSignInResult> {
  await authorize(ctx, "startGoogleSignIn");
  const provider = await googleSignInProvider(ctx);
  if (!provider) return PROVIDER_UNAVAILABLE;
  const parsed = startInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  if (
    parsed.data.intent === "sign-up" &&
    (await signupAccessMode(ctx.db, {
      appEnv: ctx.appEnv,
      now: ctx.clock.now(),
    })) === "closed"
  ) {
    return { ok: false, error: "signup_closed" };
  }
  const allowance = await reserveGoogleSignIn(ctx, "start");
  if (!allowance.ok) return allowance;

  const result = await provider
    .googleAuthorizationUrl({
      state: parsed.data.state,
      redirectUri: parsed.data.redirectUri,
    })
    .catch(() => PROVIDER_UNAVAILABLE);
  if (result.ok) return { ok: true, url: result.value };
  if (result.error === "provider_unavailable") {
    await allowance.refund();
    reportIdentityUnavailable(ctx, "identity.start_google_sign_in");
  }
  return result;
}

export async function completeGoogleSignIn(
  ctx: UseCaseContext,
  input: CompleteGoogleSignInInput
): Promise<CompleteGoogleSignInResult> {
  await authorize(ctx, "completeGoogleSignIn");
  const provider = await googleSignInProvider(ctx);
  if (!provider) return PROVIDER_UNAVAILABLE;
  const parsed = completeInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { code, intent, invitationToken } = parsed.data;
  const allowance = await reserveGoogleSignIn(ctx, "complete");
  if (!allowance.ok) return allowance;

  let oauthInvitationToken: string | undefined;
  if (intent === "sign-up") {
    const mode = await signupAccessMode(ctx.db, {
      appEnv: ctx.appEnv,
      now: ctx.clock.now(),
    });
    if (mode === "closed") {
      await allowance.refund();
      return { ok: false, error: "signup_closed" };
    }
    if (mode === "listed" && invitationToken) {
      oauthInvitationToken = invitationToken;
    }
  }

  const result = await provider
    .authenticateOAuthCode({
      code,
      ...(oauthInvitationToken
        ? { invitationToken: oauthInvitationToken }
        : {}),
      visitor: visitorMeta(ctx),
    })
    .catch(() => PROVIDER_UNAVAILABLE);
  if (!result.ok) {
    if (result.error === "provider_unavailable") {
      await allowance.refund();
      reportIdentityUnavailable(ctx, "identity.complete_google_sign_in");
    }
    if (result.error === "code_invalid" && oauthInvitationToken) {
      return { ok: false, error: "signup_not_allowed" };
    }
    return result;
  }

  const identity = result.value;
  const email = normaliseEmailAddress(identity.email);
  let linked: LinkedSession | null = null;
  let retentionConfigurationChanged = false;
  try {
    const reserved = await reserveWorkOSAuthentication(
      ctx.db,
      ctx.blindIndex,
      email,
      ctx.clock.now(),
      identity.providerUserId
    );
    retentionConfigurationChanged = reserved === "configuration_changed";
    if (reserved === "reserved") {
      linked = await openLinkedWorkOSSession(
        ctx,
        identity,
        email,
        visitorMeta(ctx)
      );
      if (!linked && intent === "sign-up") {
        linked = await registerLinkedWorkOSAccount(
          ctx,
          identity,
          {
            name: accountNameForGoogle(identity.displayName, email),
            email,
            hasNativeInvitation: oauthInvitationToken !== undefined,
          },
          visitorMeta(ctx)
        );
      }
    }
  } catch (error) {
    await revokeUnusedWorkOSSession(
      ctx,
      provider,
      identity.providerSessionId
    ).catch(() =>
      reportIdentityUnavailable(ctx, "identity.cleanup_failed_google_sign_in")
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
    if (retentionConfigurationChanged) {
      reportIdentityUnavailable(ctx, "identity.retention_guard");
      return PROVIDER_UNAVAILABLE;
    }
    return {
      ok: false,
      error: intent === "sign-up" ? "signup_not_allowed" : "no_account",
    };
  }
  await saveLinkedWorkOSSession(ctx, provider, identity, linked);
  return { ok: true, userId: linked.userId, sessionId: linked.sessionId };
}
