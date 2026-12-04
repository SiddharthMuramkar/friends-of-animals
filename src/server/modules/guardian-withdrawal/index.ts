// A guardian withdraws a school-route child's participation, or public
// display consent they gave through a code link, with no account (#408).
//
//   guardianWithdrawalAvailable()            → whether codes can be emailed
//   requestGuardianWithdrawalCode({ email, humanCheck })
//   verifyGuardianWithdrawalCode({ email, code }) → a 15-minute session
//   viewGuardianWithdrawal({ sessionToken })      → first names and schools
//   withdrawAsGuardian({ sessionToken, childId, purpose })
//   endGuardianWithdrawalSession({ sessionToken })  → ends it early
//
// Staff record the same for phone-only families through
// consent-forms/staff-guardian-withdrawal.ts.

import { authorize } from "../../access/can";
import type { UseCaseContext } from "../../use-cases";
import {
  requestGuardianWithdrawalCode,
  type RequestGuardianWithdrawalCodeInput,
} from "./request-code";
import {
  verifyGuardianWithdrawalCode,
  type VerifyGuardianWithdrawalCodeInput,
} from "./verify-code";
import {
  endGuardianWithdrawalSession,
  viewGuardianWithdrawal,
  withdrawAsGuardian,
  type GuardianSessionInput,
  type WithdrawAsGuardianInput,
} from "./withdraw";

/** Codes go only where FOA's application email may be sent (#388). */
async function guardianWithdrawalAvailable(ctx: UseCaseContext) {
  await authorize(ctx, "guardian_withdrawal.view");
  return ctx.emailReady;
}

export const guardianWithdrawalUseCases = (ctx: UseCaseContext) => ({
  guardianWithdrawalAvailable: () => guardianWithdrawalAvailable(ctx),
  requestGuardianWithdrawalCode: (input: RequestGuardianWithdrawalCodeInput) =>
    requestGuardianWithdrawalCode(ctx, input),
  verifyGuardianWithdrawalCode: (input: VerifyGuardianWithdrawalCodeInput) =>
    verifyGuardianWithdrawalCode(ctx, input),
  viewGuardianWithdrawal: (input: GuardianSessionInput) =>
    viewGuardianWithdrawal(ctx, input),
  withdrawAsGuardian: (input: WithdrawAsGuardianInput) =>
    withdrawAsGuardian(ctx, input),
  endGuardianWithdrawalSession: (input: GuardianSessionInput) =>
    endGuardianWithdrawalSession(ctx, input),
});
