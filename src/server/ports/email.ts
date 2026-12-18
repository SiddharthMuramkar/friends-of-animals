// The email port. Use cases send through it and never pick a provider.
// Adapters:
//   - capture (src/server/ports/email-capture.ts): stores each message in the
//     capture mailbox; every environment except production.
//   - the in-memory fake (src/test/fakes/email.ts): unit-test tests.
//   - Resend (src/server/ports/email-resend.ts): production, for the
//     templates email-sender-for.ts allows.
//   - unconfiguredEmailSender: refuses email when the provider is missing.
// Adapters that deliver messages pass ./email.contract.ts.

/** One email. `text` is required; `html` is an optional alternative. */
export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
};

/** A message as a mailbox holds it: address normalised, time sent. */
export type ReceivedEmail = {
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
  sentAt: Date;
};

/** What a send says about itself besides the message. */
export type EmailSendOptions = {
  /**
   * The delivery row this send is for. Make one provider attempt and use
   * the ID for correlation and deduplication where supported (Resend's
   * idempotency key).
   */
  deliveryId?: string | undefined;
  /**
   * The message template it renders. Production enforces the active
   * `RESEND_EMAIL_SCOPE` policy in `email-sender-for.ts`; a send without a
   * non-empty `templateKey` is always refused.
   */
  templateKey?: string | undefined;
};

export interface EmailSender {
  /** Sends one message. */
  send(message: EmailMessage, options?: EmailSendOptions): Promise<void>;
}

/** The provider definitely did not accept this send. */
export class EmailNotSentError extends Error {
  override name = "EmailNotSentError";
}

/**
 * How mailboxes compare and store addresses: trimmed and lower-cased, so
 * "Asha@Example.test" and "asha@example.test" are one recipient.
 */
export function normaliseEmailAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * What may not appear in a subject: line breaks (CR, LF, U+2028, U+2029),
 * tabs and every other control character. A subject is one header line,
 * so a line break in it could start another header (a Bcc).
 */
const SUBJECT_BREAK = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;

/** Whether `subject` holds a line break or a control character. */
export function subjectHasBreak(subject: string): boolean {
  return new RegExp(SUBJECT_BREAK.source, "u").test(subject);
}

/**
 * `subject` on one line: each run of line breaks and control characters
 * becomes one space, and the ends are trimmed. For subjects rendered from
 * stored templates and people's names.
 */
export function oneLineSubject(subject: string): string {
  return subject.replace(SUBJECT_BREAK, " ").trim();
}

/**
 * Thrown in production for a message it may not send: no provider is
 * configured, or the template is not yet allowed there.
 */
export class EmailNotConfiguredError extends EmailNotSentError {
  constructor() {
    super("Application email is unavailable in this environment.");
    this.name = "EmailNotConfiguredError";
  }
}

/**
 * Thrown when production policy permanently refuses a send whose `templateKey`
 * is missing or outside the active `RESEND_EMAIL_SCOPE` in `email-sender-for.ts`.
 */
export class EmailTemplateNotAllowedError extends EmailNotConfiguredError {
  constructor() {
    super();
    this.name = "EmailTemplateNotAllowedError";
  }
}

/**
 * Production's fallback when the email provider is unconfigured.
 * WorkOS sends auth email separately.
 */
export const unconfiguredEmailSender: EmailSender = {
  send: () => Promise.reject(new EmailNotConfiguredError()),
};
