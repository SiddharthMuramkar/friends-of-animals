// Fixes and checks the output of `vercel build` before it is uploaded. The
// production deploy runs it between `vercel build` and `vercel deploy
// --prebuilt` (.github/workflows/deploy-production.yml); by hand,
// `pnpm exec tsx scripts/check-vercel-output.ts` in a folder `vercel build`
// ran in. Exits non-zero on a failure, which stops the deploy.
//
// - The proxy's function must load as CommonJS. The builder leaves out the
//   file that says so; this adds it (#291, ./vercel-output.ts).
// - No function may carry the whole repository: a cold start loads what a
//   function carries (#324 round 2).

import {
  checkHostedImageJobBundle,
  COMMONJS_MARKER,
  ensureProxyLoadsAsCommonJs,
  PROXY_FUNCTION,
  wholeProjectTraces,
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

try {
  checkHostedImageJobBundle(process.cwd());
  console.log("The media function includes its bounded image process.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

const traced = wholeProjectTraces(process.cwd());
if (traced.length > 0) {
  console.error(
    `The build traced the whole repository into ${traced.join(", ")}. ` +
      'Find the "Dynamic filesystem access causes tracing of the whole ' +
      'project" warning in the build log and scope or mark that call.'
  );
  process.exitCode = 1;
}
