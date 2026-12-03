import { authorize } from "../access/can";
import type { UseCaseContext } from "../use-cases";

/** Email is the only sign-in method. */
export type SignInMethods = { email: boolean };

export async function signInMethods(
  ctx: UseCaseContext
): Promise<SignInMethods> {
  await authorize(ctx, "signInMethods");
  return { email: await ctx.settings.get("auth.emailSignIn") };
}
