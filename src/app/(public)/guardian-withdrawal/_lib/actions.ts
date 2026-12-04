"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";

import { SESSION_COOKIE, sessionCookieOptions } from "./cookie";
import { refusalMessage, requestView, type RequestView } from "./outcomes";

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
  let result;
  try {
    result = await as(await currentActor()).verifyGuardianWithdrawalCode({
      email: field(form, "email"),
      code: field(form, "code"),
    });
  } catch (error) {
    logFailure("a code check", error);
    return { message: refusalMessage("failed") };
  }
  if (!result.ok) return { message: refusalMessage(result) };
  (await cookies()).set(SESSION_COOKIE, result.sessionToken, {
    ...sessionCookieOptions(),
    expires: result.expiresAt,
  });
  redirect(PAGE);
}

/** Withdraws one child's participation or public display consent. */
export async function withdrawAction(
  _previous: ActionMessage,
  form: FormData
): Promise<ActionMessage> {
  const sessionToken = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sessionToken) {
    return { message: refusalMessage({ ok: false, error: "not_verified" }) };
  }
  const purpose = field(form, "purpose");
  let result;
  try {
    result = await as(await currentActor()).withdrawAsGuardian({
      sessionToken,
      childId: field(form, "childId"),
      purpose,
    });
  } catch (error) {
    logFailure("a withdrawal", error);
    return { message: refusalMessage("failed") };
  }
  if (!result.ok) return { message: refusalMessage(result) };
  // The use case accepted `purpose`, so it is one of the two.
  redirect(`${PAGE}?done=${purpose}`);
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
