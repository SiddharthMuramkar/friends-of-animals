// Fixes and checks the output of `vercel build` before it is uploaded. The
// production deploy runs it between `vercel build` and `vercel deploy
// --prebuilt` (.github/workflows/deploy-production.yml); by hand,
// `pnpm exec tsx scripts/check-vercel-output.ts` in a folder `vercel build`
// ran in. Exits non-zero on a failure, which stops the deploy.
//
// - The proxy's function must load as CommonJS. The builder leaves out the
//   file that says so; this adds it (#291, ./vercel-output.ts).

import {
  COMMONJS_MARKER,
  ensureProxyLoadsAsCommonJs,
  PROXY_FUNCTION,
} from "./vercel-output";

try {
  const { added } = ensureProxyLoadsAsCommonJs(process.cwd());
  console.log(
    added
      ? `Added ${COMMONJS_MARKER} to ${PROXY_FUNCTION}: the proxy loads as CommonJS.`
      : `${PROXY_FUNCTION} already has ${COMMONJS_MARKER}.`
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
