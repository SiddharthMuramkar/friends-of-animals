// Transactional application mail using the Resend REST API. Plain Node so
// the relay can use the same adapter as the website.
import { z } from "zod";
import {
  EmailNotSentError,
  normaliseEmailAddress,
  subjectHasBreak,
  type EmailSender,
} from "./email";

export type ResendConfig = { apiKey: string; from: string };

export type ResendVariables = {
  RESEND_API_KEY?: string | undefined;
  RESEND_FROM?: string | undefined;
  RESEND_PRODUCTION_ACCESS?: boolean | undefined;
};

const ENDPOINT = "https://api.resend.com/emails";
const DEADLINE_MS = 10_000;
const DEFINITE_REFUSALS = new Set([400, 401, 403, 404, 422, 429]);
const RECEIPT = z.object({ id: z.uuid() });
const EMAIL = z.email();

/** Owner approval confirms the sender domain was verified with Resend. */
export function resendConfigOf(env: ResendVariables): ResendConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM?.trim();
  if (
    env.RESEND_PRODUCTION_ACCESS !== true ||
    !apiKey ||
    !/^re_[A-Za-z0-9_-]+$/.test(apiKey) ||
    !from ||
    subjectHasBreak(from)
  )
    return null;

  const address = /^[^<>]+ <([^<>]+)>$/.exec(from)?.[1] ?? from;
  if (
    !EMAIL.safeParse(address).success ||
    /@(?:[^@]+\.)?resend\.dev$/i.test(address)
  )
    return null;
  return { apiKey, from };
}

/** One provider attempt, with idempotency and a reconciliation tag for tracked mail. */
export function resendEmailSender(
  config: ResendConfig,
  transport: typeof fetch = fetch
): EmailSender {
  return {
    async send(message, options) {
      if (subjectHasBreak(message.subject))
        throw new EmailNotSentError(
          "Email subject contains a line break or control character"
        );
      const deliveryId = options?.deliveryId;
      if (
        options &&
        (!deliveryId || !/^[A-Za-z0-9_-]{1,256}$/.test(deliveryId))
      )
        throw new EmailNotSentError("Invalid email Delivery ID");

      const headers = {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        ...(deliveryId ? { "Idempotency-Key": deliveryId } : {}),
      };
      let response: Response;
      try {
        response = await transport(ENDPOINT, {
          method: "POST",
          redirect: "error",
          headers,
          signal: AbortSignal.timeout(DEADLINE_MS),
          body: JSON.stringify({
            from: config.from,
            to: [normaliseEmailAddress(message.to)],
            subject: message.subject,
            text: message.text,
            ...(message.html === undefined ? {} : { html: message.html }),
            ...(deliveryId
              ? { tags: [{ name: "outbox_delivery_id", value: deliveryId }] }
              : {}),
          }),
        });
      } catch {
        // The request could have reached Resend. Raw transport errors may
        // contain the authorization header or message.
        throw new Error("Resend email result is uncertain");
      }
      if (DEFINITE_REFUSALS.has(response.status))
        throw new EmailNotSentError(
          `Resend refused the email (HTTP ${response.status})`
        );
      // A conflicting idempotency key or simultaneous send can indicate a
      // prior acceptance. Keep the existing Delivery reconciliation path.
      if (!response.ok)
        throw new Error(
          `Resend email result is uncertain (HTTP ${response.status})`
        );

      const receipt = RECEIPT.safeParse(
        await response.json().catch(() => null)
      );
      if (!receipt.success)
        throw new Error("Resend returned no valid email receipt");
      console.info(`Resend accepted an email: message ${receipt.data.id}`);
    },
  };
}
