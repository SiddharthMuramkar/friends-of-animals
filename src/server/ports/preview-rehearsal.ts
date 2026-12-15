// The protected Vercel Preview rehearsal:
// production-shaped behaviour (APP_ENV=production) on Vercel's Preview
// target, in its own project with rehearsal-only provider credentials.
// WorkOS takes its staging key there (workos-environment.ts) and Razorpay
// its test keys (payment-gateway-select.ts).
//
// Loads under plain Node: no imports.

export type RehearsalEnv = {
  APP_ENV?: string | undefined;
  VERCEL?: string | undefined;
  VERCEL_ENV?: string | undefined;
};

/** A production-shaped run on Vercel's Preview target. */
export function isPreviewRehearsal(env: RehearsalEnv): boolean {
  return (
    env.APP_ENV === "production" &&
    env.VERCEL === "1" &&
    env.VERCEL_ENV === "preview"
  );
}
