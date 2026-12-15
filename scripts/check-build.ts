// Checks the client output of `next build`. Runs after the build in
// `vercel-build`, and by hand with `pnpm check:build`. Exits non-zero on a
// failure, which fails the deploy.
//
// - No client chunk may use syntax newer than the browserslist floor
//   (iOS 16.0): a Next.js or React upgrade could ship it again.
// - Each prerendered page's initial JS, gzipped, stays within the §13.2
//   budget.
// - Public pages stay prerendered, signed-in pages don't, and no page has
//   an inline handler: the Content-Security-Policy relies on all three
// (./csp-output.ts).

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import {
  DONATION_CHECKOUT_PREFIX,
  CERTIFICATE_VERIFY_PREFIX,
  GALLERY_REPORT_PREFIX,
  SIGNED_IN_PREFIXES,
  isUnderPrefix,
} from "../src/lib/app-routes";
import { ROUTES } from "../src/lib/routes";
import {
  INITIAL_JS_BUDGET,
  initialScripts,
  isClientChunk,
  newerSyntax,
  prerenderedPage,
} from "./client-bundle";
import { cspOutputFailures, type PrerenderManifest } from "./csp-output";
import {
  COMMONJS_MARKER,
  ensureMiddlewareTraceHasCommonJsMarker,
  MIDDLEWARE_NFT_TRACE,
} from "./vercel-output";

const NEXT_DIR = path.resolve(process.argv[2] ?? ".next");
const STATIC_DIR = path.join(NEXT_DIR, "static");
const SERVER_DIR = path.join(NEXT_DIR, "server");

/** Every file under `dir` whose name ends with `ext`, recursively. */
function filesUnder(dir: string, ext: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(ext))
    .map((name) => path.join(dir, name));
}

const kB = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;

function checkSyntax(): string[] {
  const failures: string[] = [];
  const chunks = filesUnder(STATIC_DIR, ".js").filter((file) =>
    isClientChunk(path.relative(STATIC_DIR, file).split(path.sep).join("/"))
  );
  if (chunks.length === 0) failures.push(`No client chunks in ${STATIC_DIR}.`);
  for (const file of chunks) {
    for (const name of newerSyntax(readFileSync(file, "utf8"))) {
      failures.push(
        `${path.relative(NEXT_DIR, file)} has a ${name}, which iOS 16.0-16.3 ` +
          "cannot parse. Check package.json's browserslist."
      );
    }
  }
  console.log(`Checked ${chunks.length} client chunks for Safari 16.4 syntax.`);
  return failures;
}

function checkInitialJs(): string[] {
  const failures: string[] = [];
  const gzipped = new Map<string, number>();
  const sizeOf = (src: string) => {
    let size = gzipped.get(src);
    if (size === undefined) {
      const file = path.join(NEXT_DIR, src.replace(/^\/_next\//, ""));
      size = gzipSync(readFileSync(file)).length;
      gzipped.set(src, size);
    }
    return size;
  };

  const pages = filesUnder(SERVER_DIR, ".html").flatMap((file) => {
    const page = prerenderedPage(path.relative(SERVER_DIR, file));
    if (page === undefined) return [];
    const html = readFileSync(file, "utf8");
    // A dynamic route's fallback shell (e.g. blog/[slug].html) is empty.
    if (html === "") return [];
    const scripts = initialScripts(html);
    const bytes = scripts.reduce((sum, src) => sum + sizeOf(src), 0);
    return [{ page, bytes }];
  });
  if (!pages.some(({ bytes }) => bytes > 0)) {
    failures.push(`No prerendered page in ${SERVER_DIR} loads a script.`);
  }

  for (const { page, bytes } of pages) {
    if (bytes > INITIAL_JS_BUDGET) {
      failures.push(
        `${page} loads ${kB(bytes)} of JS gzipped, over the ` +
          `${kB(INITIAL_JS_BUDGET)} budget (SPEC §13.2).`
      );
    }
  }
  const largest = pages.toSorted((a, b) => b.bytes - a.bytes).slice(0, 3);
  console.log(
    `Initial JS (gzip) on ${pages.length} pages, budget ` +
      `${kB(INITIAL_JS_BUDGET)}. Largest: ` +
      largest.map(({ page, bytes }) => `${page} ${kB(bytes)}`).join(", ")
  );
  return failures;
}

function checkCsp(): string[] {
  const manifest = JSON.parse(
    readFileSync(path.join(NEXT_DIR, "prerender-manifest.json"), "utf8")
  ) as PrerenderManifest;
  const pages = filesUnder(SERVER_DIR, ".html").flatMap((file) => {
    const page = prerenderedPage(path.relative(SERVER_DIR, file));
    return page === undefined
      ? []
      : [{ page, html: readFileSync(file, "utf8") }];
  });
  console.log(
    `Checked ${Object.keys(manifest.routes).length} prerendered routes and ` +
      `${pages.length} pages against the CSP.`
  );
  const noncePrefixes = [
    ...SIGNED_IN_PREFIXES,
    DONATION_CHECKOUT_PREFIX,
    CERTIFICATE_VERIFY_PREFIX,
    GALLERY_REPORT_PREFIX,
  ];
  return cspOutputFailures({
    manifest,
    // The public registry now also lists certificate verification for
    // discovery; that public form still needs a request-time nonce.
    routes: Object.values(ROUTES).filter(
      ({ path }) => !isUnderPrefix(path, noncePrefixes)
    ),
    signedInPrefixes: noncePrefixes,
    pages,
  });
}

function checkMiddlewareTrace(): string[] {
  try {
    const { added } = ensureMiddlewareTraceHasCommonJsMarker(NEXT_DIR);
    console.log(
      added
        ? `Added ${COMMONJS_MARKER} to .next/${MIDDLEWARE_NFT_TRACE}: the proxy loads as CommonJS.`
        : `.next/${MIDDLEWARE_NFT_TRACE} already includes ${COMMONJS_MARKER}.`
    );
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

const failures = [
  ...checkSyntax(),
  ...checkInitialJs(),
  ...checkCsp(),
  ...checkMiddlewareTrace(),
];
if (failures.length > 0) {
  console.error(`\nBuild check failed:\n- ${failures.join("\n- ")}`);
  process.exitCode = 1;
} else {
  console.log("Build check passed.");
}
