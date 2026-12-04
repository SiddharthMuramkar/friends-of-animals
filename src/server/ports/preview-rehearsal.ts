// The protected Vercel Preview rehearsal (ADR 0001, docs/pilot-rehearsal.md):
// production-shaped behaviour (APP_ENV=production) on Vercel's Preview
// target, in its own project with rehearsal-only provider credentials.
// WorkOS takes its staging key there (workos-environment.ts) and Razorpay
// its test keys (payment-gateway-select.ts, #504).
//
// Loads under plain Node: no imports.

export type DeploymentTarget = {
  APP_ENV?: string | undefined;
  VERCEL?: string | undefined;
  VERCEL_ENV?: string | undefined;
};

/** A production-shaped run on Vercel's Preview target. */
export function isPreviewRehearsal(env: DeploymentTarget): boolean {
  return (
    env.APP_ENV === "production" &&
    env.VERCEL === "1" &&
    env.VERCEL_ENV === "preview"
  );
}
