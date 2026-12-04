import { z } from "zod";

import { authorize } from "../access/can";
import { errorSummaryForLogs } from "../errors";
import { invalidInput, type InvalidInput } from "../input";
import { normaliseEmailAddress } from "../ports/email";
import type { IdentityFailure } from "../ports/identity-provider";
import type { UseCaseContext } from "../use-cases";
import { reserveGoogleSignInAllowance } from "./rate-limit";
import { reportIdentityUnavailable, visitorMeta } from "./sign-in-shared";
import { reserveWorkOSAuthentication } from "./workos-retention-guard";
import {
  openLinkedWorkOSSession,
  revokeUnusedWorkOSSession,
  saveLinkedWorkOSSession,
  type LinkedSession,
} from "./workos-session";

const startInput = z.object({
  state: z.string().min(1).max(128),
  redirectUri: z.url({ protocol: /^https?$/ }),
});
const completeInput = z.object({ code: z.string().min(1).max(2048) });

export type StartGoogleSignInInput = z.input<typeof startInput>;
export type StartGoogleSignInResult =
  | { ok: true; url: string }
  | InvalidInput
  | IdentityFailure;
export type CompleteGoogleSignInInput = z.input<typeof completeInput>;
export type CompleteGoogleSignInResult =
  | { ok: true; userId: string; sessionId: string }
  | { ok: false; error: "no_account" }
  | InvalidInput
  | IdentityFailure;

const PROVIDER_UNAVAILABLE = {
  ok: false,
  error: "provider_unavailable",
} as const;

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
  const allowance = await reserveGoogleSignIn(ctx, "start");
  if (!allowance.ok) return allowance;

  const result = await provider
    .googleAuthorizationUrl(parsed.data)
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
  const allowance = await reserveGoogleSignIn(ctx, "complete");
  if (!allowance.ok) return allowance;

  const result = await provider
    .authenticateOAuthCode(parsed.data)
    .catch(() => PROVIDER_UNAVAILABLE);
  if (!result.ok) {
    if (result.error === "provider_unavailable") {
      await allowance.refund();
      reportIdentityUnavailable(ctx, "identity.complete_google_sign_in");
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
    }
  } catch (error) {
    await revokeUnusedWorkOSSession(
      ctx,
      provider,
      identity.providerSessionId
    ).catch(() =>
      reportIdentityUnavailable(ctx, "identity.cleanup_failed_google_sign_in")
    );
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
    return { ok: false, error: "no_account" };
  }
  await saveLinkedWorkOSSession(ctx, provider, identity, linked);
  return { ok: true, userId: linked.userId, sessionId: linked.sessionId };
}
