// Creating an account. FOA does it, not Better Auth, so the account, its
// identity.user_signed_up event and any consent ticked on the sign-up form
// (#64) are saved in one transaction: Better Auth 1.7 runs its after-create
// hooks once its own write has committed, and its Drizzle adapter writes
// outside any transaction, so neither could make the event exist if and
// only if the account does. Better Auth's email-OTP plugin runs with
// `disableSignUp`, so it never creates one.

import { user } from "../db/schema";
import { uuidv7 } from "../ids";
import {
  recordSignUpConsent,
  type SignUpConsentOutcome,
} from "../modules/consent";
import { emit } from "../outbox";
import type { UseCaseContext } from "../use-cases";

/** The sign-up's verified email and optional News and updates consent. */
export type NewAccount = {
  name: string;
  email: string;
  messagesConsent?: string;
};

export type CreatedAccount =
  | { created: false }
  | { created: true; messagesConsent?: SignUpConsentOutcome };

/** Creates a verified email account and welcome event, and records consent. */
export async function createAccount(
  ctx: Pick<UseCaseContext, "db" | "clock" | "actor">,
  input: NewAccount
): Promise<CreatedAccount> {
  const { db, clock } = ctx;
  return db.transaction(async (tx) => {
    const now = clock.now();
    const values = {
      id: uuidv7(now),
      name: input.name,
      createdAt: now,
      updatedAt: now,
    };
    // Only someone holding the emailed code gets this far.
    const [created] = await tx
      .insert(user)
      .values({ ...values, email: input.email, emailVerified: true })
      .onConflictDoNothing({ target: user.email })
      .returning({ id: user.id });
    if (!created) return { created: false } as const;
    await emit(tx, clock, {
      type: "identity.user_signed_up",
      aggregate: { type: "user", id: created.id },
      payload: { userId: created.id },
    });
    if (input.messagesConsent === undefined) {
      return { created: true } as const;
    }
    const messagesConsent = await recordSignUpConsent(tx, ctx, {
      userId: created.id,
      purpose: "messages",
      documentId: input.messagesConsent,
    });
    return { created: true, messagesConsent } as const;
  });
}
