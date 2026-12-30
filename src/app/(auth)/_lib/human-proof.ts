// The human check's proof for the email code form. Its own module, so the
// browser loads it when someone reaches the form, not with the page.

import { issueChallengeAction } from "@/app/(public)/contact/_lib/actions";
import { EMPTY } from "@/app/(public)/contact/_lib/form-state";
import {
  proofKeeper,
  type Proof,
} from "@/app/(public)/contact/_lib/proof-keeper";
import { solveProofOfWork } from "@/lib/proof-of-work";

const keeper = proofKeeper({
  // Only the contact form's bot screen counts a fill time.
  fetchChallenge: async () => ({
    ...(await issueChallengeAction()),
    sendAfterMs: 0,
  }),
  solve: solveProofOfWork,
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

/** Starts solving in the background. */
export const warmProof = () => keeper.warm();

export const takeProof = (): Promise<Proof> => keeper.forSend();

/** Once sent, a proof is spent, unless the form had a mistake in it. */
export function proofSent(outcome: {
  mistyped: boolean;
  /** The form is still on its first step, so it needs another. */
  again: boolean;
}): void {
  keeper.afterSend({
    step: outcome.again ? "form" : "sent",
    entered: EMPTY,
    alert: outcome.mistyped ? undefined : "failed",
  });
}
