// Sign-up by email code, sign-in methods and sessions. The use cases join
// `as(actor)` through `identityUseCases`.

import type { UseCaseContext } from "../use-cases";
import { getAccount } from "./account";
import {
  listSessions,
  signOutEverywhere,
  signOutSession,
  type SignOutSessionInput,
} from "./sessions";
import {
  requestEmailCode,
  verifyEmailCode,
  type RequestEmailCodeInput,
  type VerifyEmailCodeInput,
} from "./email-code";
import {
  completeGoogleSignIn,
  startGoogleSignIn,
  type CompleteGoogleSignInInput,
  type StartGoogleSignInInput,
} from "./google-sign-in";
import { signInMethods, signUpMode } from "./sign-in-methods";
import {
  getAccountSuspension,
  liftSuspension,
  suspendAccount,
} from "./suspension";

export type { Account } from "./account";
export type { SessionSummary, SignOutSessionResult } from "./sessions";
export type {
  RequestEmailCodeResult,
  VerifyEmailCodeResult,
} from "./email-code";
export type {
  CompleteGoogleSignInResult,
  StartGoogleSignInResult,
} from "./google-sign-in";
export type { SignInMethods } from "./sign-in-methods";
export type {
  AccountSuspensionView,
  LiftSuspensionResult,
  SuspendAccountResult,
} from "./suspension";
export { resolveActor } from "./session";
export { requestMeta } from "./request";

export const identityUseCases = (ctx: UseCaseContext) => ({
  requestEmailCode: (input: RequestEmailCodeInput) =>
    requestEmailCode(ctx, input),
  verifyEmailCode: (input: VerifyEmailCodeInput) => verifyEmailCode(ctx, input),
  startGoogleSignIn: (input: StartGoogleSignInInput) =>
    startGoogleSignIn(ctx, input),
  completeGoogleSignIn: (input: CompleteGoogleSignInInput) =>
    completeGoogleSignIn(ctx, input),
  signInMethods: () => signInMethods(ctx),
  signUpMode: () => signUpMode(ctx),
  getAccount: () => getAccount(ctx),
  listSessions: () => listSessions(ctx),
  signOutSession: (input: SignOutSessionInput) => signOutSession(ctx, input),
  signOutEverywhere: () => signOutEverywhere(ctx),
  suspendAccount: (input: { userId: string; reason: string }) =>
    suspendAccount(ctx, input),
  liftSuspension: (input: { userId: string }) => liftSuspension(ctx, input),
  getAccountSuspension: (input: { userId: string }) =>
    getAccountSuspension(ctx, input),
});
