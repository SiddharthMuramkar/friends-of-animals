// What a signed-in person can do next, worked out from their own records:
// the dashboard's "Your next step", the helper's instant answer and what the
// helper knows about them all read this one list.

import type { GuideTargetId } from "../../../lib/guide-targets";
import { authorize } from "../../access/can";
import type { UseCaseContext } from "../../use-cases";

/** Words live in `nextSteps.steps.<code>`. */
export type NextStepCode = "register_school";

/** Holds no name, contact or essay: a count and a date at most. */
export type NextStep = {
  code: NextStepCode;
  href: string;
  /** Nothing to do but wait for someone else. */
  waiting: boolean;
  count?: number;
  dueAt?: Date;
  target?: GuideTargetId;
};

async function myNextSteps(ctx: UseCaseContext): Promise<NextStep[]> {
  await authorize(ctx, "access.view-own");
  return [];
}

export const nextStepsUseCases = (ctx: UseCaseContext) => ({
  /** Most useful first; empty when nothing is waiting. */
  myNextSteps: () => myNextSteps(ctx),
});
