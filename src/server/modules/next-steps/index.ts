// What a signed-in person can do next, worked out from their own records:
// the dashboard's "Your next step", the helper's instant answer and what the
// helper knows about them all read this one list.

import { authorize } from "../../access/can";
import type { UseCaseContext } from "../../use-cases";
import { nextSteps, type NextStep } from "./domain/next-steps";
import { readFacts } from "./facts";

export {
  isStart,
  registrationStep,
  schoolStatusStep,
} from "./domain/next-steps";
export type {
  CompetitionDates,
  NextStep,
  NextStepCode,
} from "./domain/next-steps";

async function myNextSteps(ctx: UseCaseContext): Promise<NextStep[]> {
  await authorize(ctx, "access.view-own");
  const { facts, complete } = await readFacts(ctx);
  const steps = nextSteps(facts, ctx.clock.now());
  // An empty list says there is nothing to do, which nobody knows here.
  if (steps.length === 0 && !complete) {
    throw new Error("myNextSteps: no steps, and some parts weren't read");
  }
  return steps;
}

export const nextStepsUseCases = (ctx: UseCaseContext) => ({
  /**
   * Most useful first; empty when there is nothing to do or wait for. Throws
   * when it can't know that, because a part couldn't be read.
   */
  myNextSteps: () => myNextSteps(ctx),
});
