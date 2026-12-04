import { authorize } from "../access/can";
import type { UseCaseContext } from "../use-cases";
import { signupAccessMode } from "./signup-eligibility";

export type SignInMethods = { email: boolean; google: boolean };

export async function signInMethods(
  ctx: UseCaseContext
): Promise<SignInMethods> {
  await authorize(ctx, "signInMethods");
  const [email, google] = await Promise.all([
    ctx.settings.get("auth.emailSignIn"),
    ctx.settings.get("auth.googleSignIn"),
  ]);
  return { email, google };
}

export async function signUpMode(ctx: UseCaseContext) {
  await authorize(ctx, "signUpMode");
  return signupAccessMode(ctx.db, { appEnv: ctx.appEnv, now: ctx.clock.now() });
}
