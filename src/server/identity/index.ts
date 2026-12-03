// The identity and access module: sign-up and sign-in by email
// code, and sessions. Its use cases join `as(actor)` through
// `identityUseCases`.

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
import { signInMethods } from "./sign-in-methods";

export type { Account } from "./account";
export type { SessionSummary, SignOutSessionResult } from "./sessions";
export type {
  RequestEmailCodeResult,
  VerifyEmailCodeResult,
} from "./email-code";
export type { SignInMethods } from "./sign-in-methods";
export { resolveActor } from "./session";
export { requestMeta } from "./request";

export const identityUseCases = (ctx: UseCaseContext) => ({
  requestEmailCode: (input: RequestEmailCodeInput) =>
    requestEmailCode(ctx, input),
  verifyEmailCode: (input: VerifyEmailCodeInput) => verifyEmailCode(ctx, input),
  signInMethods: () => signInMethods(ctx),
  getAccount: () => getAccount(ctx),
  listSessions: () => listSessions(ctx),
  signOutSession: (input: SignOutSessionInput) => signOutSession(ctx, input),
  signOutEverywhere: () => signOutEverywhere(ctx),
});
