"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import { normaliseOneTimeCode } from "@/server/modules/consent-links/domain/one-time-code";

import { SESSION_COOKIE, sessionCookieOptions } from "./cookie";
import {
  requestView,
  verifyMessage,
  withdrawMessage,
  type RequestView,
} from "./outcomes";

const PAGE = ROUTES.guardianWithdrawal.path;

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** A use case's failure, logged by class only: inputs hold an address. */
function logFailure(where: string, error: unknown) {
  console.error(
    `Guardian withdrawal: ${where} failed: ${errorSummaryForLogs(error)}`
  );
}

/** Sends a code to the address entered, with the island's human check. */
export async function requestCodeAction(
  previous: RequestView,
  form: FormData
): Promise<RequestView> {
  const email = field(form, "email").slice(0, 320);
  const token = field(form, "humanCheckToken");
  const nonce = Number.parseInt(field(form, "humanCheckNonce"), 10);
  try {
    const result = await as(await currentActor()).requestGuardianWithdrawalCode(
      {
        email,
        humanCheck: token
          ? { token, nonce: Number.isNaN(nonce) ? -1 : nonce }
          : undefined,
      }
    );
    return requestView(result, email, previous.step);
  } catch (error) {
    logFailure("a code request", error);
    return requestView("failed", email, previous.step);
  }
}

export type ActionMessage = { message: string } | null;

/** Opens a session for the right code, kept in a cookie until it ends. */
export async function verifyCodeAction(
  _previous: ActionMessage,
  form: FormData
): Promise<ActionMessage> {
  const codes = form.getAll("code");
  const code =
    codes.length === 1 && typeof codes[0] === "string"
      ? normaliseOneTimeCode(codes[0])
      : null;
  if (!code) return { message: verifyMessage("invalid_code") };
  let result;
  try {
    result = await as(await currentActor()).verifyGuardianWithdrawalCode({
      email: field(form, "email"),
      code,
    });
  } catch (error) {
    logFailure("a code check", error);
    return { message: verifyMessage("failed") };
  }
  if (!result.ok) return { message: verifyMessage(result) };
  (await cookies()).set(SESSION_COOKIE, result.sessionToken, {
    ...sessionCookieOptions(),
    expires: result.expiresAt,
  });
  redirect(PAGE);
}

const withdrawal = z.object({
  childId: z.uuid(),
  purpose: z.enum(["participation", "public_display"]),
});

/** Withdraws one child's participation or public display consent. */
export async function withdrawAction(
  _previous: ActionMessage,
  form: FormData
): Promise<ActionMessage> {
  const parsed = withdrawal.safeParse({
    childId: field(form, "childId"),
    purpose: field(form, "purpose"),
  });
  if (!parsed.success) return { message: withdrawMessage("not_found") };
  const sessionToken = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sessionToken) return { message: withdrawMessage("not_verified") };
  let result;
  try {
    result = await as(await currentActor()).withdrawAsGuardian({
      sessionToken,
      ...parsed.data,
    });
  } catch (error) {
    logFailure("a withdrawal", error);
    return { message: withdrawMessage("failed") };
  }
  if (!result.ok) return { message: withdrawMessage(result.error) };
  redirect(`${PAGE}?done=${parsed.data.purpose}`);
}

/** Ends the session on the server and forgets it on this browser. */
export async function finishAction(): Promise<void> {
  const jar = await cookies();
  const sessionToken = jar.get(SESSION_COOKIE)?.value;
  if (sessionToken) {
    try {
      await as(await currentActor()).endGuardianWithdrawalSession({
        sessionToken,
      });
    } catch (error) {
      // It still ends by itself within 15 minutes.
      logFailure("ending a session", error);
    }
  }
  jar.set(SESSION_COOKIE, "", {
    ...sessionCookieOptions(),
    maxAge: 0,
  });
  redirect(PAGE);
}
