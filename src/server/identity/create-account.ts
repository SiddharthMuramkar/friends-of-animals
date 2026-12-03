import type { AppDb } from "../db/app-db";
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
  tx: AppDb,
  ctx: Pick<UseCaseContext, "clock" | "actor">,
  input: NewAccount
): Promise<CreatedAccount> {
  const { clock } = ctx;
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
  const messagesConsent = await recordSignUpConsent(
    tx,
    { ...ctx, db: tx },
    {
      userId: created.id,
      purpose: "messages",
      documentId: input.messagesConsent,
    }
  );
  return { created: true, messagesConsent } as const;
}
