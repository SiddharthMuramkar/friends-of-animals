import { describe, expect, it } from "vitest";

import { serverLogProblems, upstreamNextBugs } from "./server-log";

// Lines as `next start` writes them in CI (.github/workflows/ci.yml).
const START = [
  "$ next start",
  "▲ Next.js 16.4.6",
  "- Local:         http://localhost:3000",
  "✓ Ready in 105ms",
];

const CACHE_MISS = [
  'Error: Route "/": Unexpected cache miss after cache warming phase during prerendering. This is likely caused by non-deterministic arguments that differ between the cache warming phase and the final prerender phase (e.g. unstable array order). Ensure that arguments passed to cached functions are deterministic.',
  "    at ah (.next/server/chunks/ssr/1wxc_next_dist_0y8-_9gd_3od-._.js:7:23124)",
  "    at async p (.next/server/chunks/ssr/src_components_site-footer_tsx_1ysw6t7r0jj0a._.js:1:478)",
];

// A staff page refusing a session that hasn't passed its second factor:
// the app's own refusal, logged by Next.js, and not a fault.
const REFUSAL = [
  "⨯ Error [DomainError]: user may not cms.read_drafts",
  "    at d (.next/server/chunks/ssr/_08p8u_u1naqji._.js:2:37675)",
  "    at async s (.next/server/chunks/ssr/src_app_(staff)_admin_cms_page_tsx_12y9um4xr7vve._.js:1:997) {",
  "  code: 'second_factor_required',",
  "  digest: '807451182'",
  "}",
];

describe("serverLogProblems", () => {
  it("finds nothing in a clean start", () => {
    expect(serverLogProblems(START.join("\n"))).toEqual([]);
  });

  it("reports a prerender's unexpected cache miss, once per route", () => {
    const log = [...START, ...CACHE_MISS, ...CACHE_MISS].join("\n");
    expect(serverLogProblems(log)).toEqual([`${CACHE_MISS[0]} (2 times)`]);
  });

  it("leaves out a use case's refusal, but not an error beside it", () => {
    const thrown =
      "⨯ TypeError: Cannot read properties of undefined (reading 'id')";
    const log = [...START, ...REFUSAL, thrown, "    at x (y.js:1:1)"].join(
      "\n"
    );
    expect(serverLogProblems(log)).toEqual([thrown]);
  });
});

describe("upstreamNextBugs", () => {
  const log = [...START, ...CACHE_MISS].join("\n");

  // vercel/next.js#100680: with Partial Prefetching, a Draft Mode (CMS
  // preview) request logs a cache miss for every cached read on the
  // prefetched routes. Fixed in Next.js 16.5.0.
  it("names the cache misses a Draft Mode request logs before Next.js 16.5.0", () => {
    expect(upstreamNextBugs(serverLogProblems(log), "16.4.6")).toEqual({
      faults: [],
      upstream: [
        `${CACHE_MISS[0]} (vercel/next.js#100680, fixed in Next.js 16.5.0)`,
      ],
    });
  });

  it("counts them as faults from Next.js 16.5.0", () => {
    expect(upstreamNextBugs(serverLogProblems(log), "16.5.0")).toEqual({
      faults: [CACHE_MISS[0]],
      upstream: [],
    });
  });

  it("never sets aside another error", () => {
    const thrown = "⨯ TypeError: x is not a function";
    expect(upstreamNextBugs([thrown], "16.4.6")).toEqual({
      faults: [thrown],
      upstream: [],
    });
  });
});
