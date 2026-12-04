import { authorize } from "../access/can";
import type { UseCaseContext } from "../use-cases";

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
