// The Resend adapter for the email port (ADR-0011): production's sender,
// and only for the templates email-sender-for.ts lets through. It calls
// Resend's send endpoint (https://resend.com/docs/api-reference/emails/send-email)
// with the key the Vercel Marketplace integration provisions
// (RESEND_API_KEY).
//
// A tracked delivery ID goes as the Idempotency-Key header: Resend keeps a
// key's first successful send for 24 hours and replays it for the same
// body. A failed request is not stored, so the same key retries freely.
// The same key with a different body (a thank-you retried after an unclear
// failure mints a new receipt link) answers 409 invalid_idempotent_request:
// the first send went, so that counts as sent.
//
// Answers that prove Resend did not send (400, 401, 403, 404, 422, 429)
// throw EmailNotSentError; a timeout, a network error, a 5xx or a
// concurrent request with the same key leave the send uncertain.
//
// Errors name Resend's status and error name only, never the address, the
// body or the key. `fetch` is injected, so tests never touch the network.
// Loads under plain Node (the worker).

import {
  EmailNotSentError,
  normaliseEmailAddress,
  type EmailSender,
} from "./email";

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";

/** How long to wait for Resend before leaving the send uncertain. */
const TIMEOUT_MS = 10_000;

/** Statuses after which Resend has definitely not sent the message. */
const DEFINITE_REFUSALS = new Set([400, 401, 403, 404, 405, 422, 429]);

export type ResendConfig = {
  apiKey: string;
  /** "Name <address>" on a domain verified in the Resend account. */
  from: string;
  /** Where a reply goes: FOA's contact address. */
  replyTo: string;
};

/** Resend's answer did not show the message was accepted. */
export class ResendUncertainError extends Error {
  constructor(problem: string) {
    super(`Resend email may not have been sent: ${problem}`);
    this.name = "ResendUncertainError";
  }
}

/** Resend refused the message; it was not sent. */
export class ResendRefusedError extends EmailNotSentError {
  constructor(problem: string) {
    super(`Resend refused the email: ${problem}`);
    this.name = "ResendRefusedError";
  }
}

/** Resend's error name, if the body is its error JSON and the name is plain. */
async function errorName(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const name =
    typeof body === "object" && body !== null
      ? (body as { name?: unknown }).name
      : undefined;
  return typeof name === "string" && /^[a-z_]{1,64}$/.test(name)
    ? name
    : "unknown_error";
}

export function resendEmailSender(
  { apiKey, from, replyTo }: ResendConfig,
  fetchImpl: typeof fetch = fetch
): EmailSender {
  return {
    async send(message, options) {
      let response: Response;
      try {
        response = await fetchImpl(RESEND_EMAILS_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            ...(options?.deliveryId
              ? { "idempotency-key": options.deliveryId }
              : {}),
          },
          body: JSON.stringify({
            from,
            to: [normaliseEmailAddress(message.to)],
            reply_to: [replyTo],
            subject: message.subject,
            text: message.text,
            ...(message.html === undefined ? {} : { html: message.html }),
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        // Without `cause`: a network error can carry the request.
        const kind = error instanceof Error ? error.name : typeof error;
        throw new ResendUncertainError(`could not reach Resend (${kind})`);
      }
      if (response.ok) return;
      const name = await errorName(response);
      if (response.status === 409 && name === "invalid_idempotent_request") {
        return;
      }
      const problem = `HTTP ${response.status} ${name}`;
      throw DEFINITE_REFUSALS.has(response.status)
        ? new ResendRefusedError(problem)
        : new ResendUncertainError(problem);
    },
  };
}
