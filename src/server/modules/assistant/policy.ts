// Who may use the helper. The setting `assistant.access` decides whether it
// is open, and to whom; these rules only say who could ever ask.

import { signedIn, type Policy, type Rule } from "../../access/domain/policy";

/** Allows everyone, signed in or not. */
const anyone: Rule = () => ({ allowed: true, role: null });

export const ASSISTANT_POLICY = {
  /** Whether the helper is off, for staff, or for everyone signed in. */
  "assistant.read-access": anyone,
  /** Ask a question, read back one's own conversation, or clear it. */
  "assistant.ask": signedIn,
} satisfies Policy<string>;
