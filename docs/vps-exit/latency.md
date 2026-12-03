# Latency gate on sleeping Singapore Neon (#324)

**2 December 2026 — synthetic data only. The budgets are NOT met (the
warm one is, on medians, since round 2; the cold one is not); do not
certify "no noticeable delay".** Starting point: the #313 benchmark
(`research/neon-singapore-timings`).

## Setup

- One disposable Neon project (Launch organization, AWS Singapore,
  Postgres 18, database `foa` with ICU `en-US`, 0.25–1 CU, five-minute
  suspend left at the default), set up with `pnpm db:bootstrap` (#316):
  the app used `foa_app` and the Worker `foa_worker`, both on the
  TLS-verified pooled endpoint. Migrated, then seeded with
  `scripts/latency-seed.ts` (the local seed's synthetic accounts,
  competition and settings; refuses anything but a marked disposable
  Singapore host). One branch per journey, each with its own compute,
  so each could sleep on its own.
- Four disposable Vercel projects, function region `sin1` only, prebuilt
  production deployments behind deployment protection. Journeys ran on
  `APP_ENV=staging` (capture mailbox, the fallback test gateway, no real
  provider), with `FOA_LATENCY_TRACE=1` and a non-routable Sentry DSN so
  the Sentry SDK loads at cold start as in production. The fourth ran
  `APP_ENV=production` with Vercel Queues on, for the Queue wake check.
  Since #322 there is no `staging`: the checked-in environment schema
  refuses hosted `APP_ENV=ci`, AND production refuses simulated payments
  and captures. The journey scripts therefore cannot be rerun against a
  hosted build of unmodified main. For the next run, use a separate scratch
  checkout of the chosen candidate and explicitly adapt its test harness
  to run the CI fakes on a protected, disposable Vercel project only.
  One approach is a scratch-only adaptation permitting `APP_ENV=ci` there,
  using the existing fallback gateway and capture mailbox. Keep that
  adaptation out of main and all real production builds. Record the
  adaptation and commit in the report. Use only new disposable Neon
  projects, synthetic data and independent keys; no live provider
  credentials, production environment variables, domains or data.
  Run a separate production-shaped disposable deployment with real
  Queue triggers for Worker/due-time/sleep checks (CI mode does not publish
  Queues), and disclose which timings were taken in which mode. Delete
  the disposable resources after verification. Never relax the real
  production guards or recreate a persistent hosted staging environment.
- Browser: Playwright Chromium on the VPS (near `bom1`, about 7 ms from
  Vercel's edge), every non-target host blocked, browser cache on as for
  a returning visitor. The VPS was shared with other agents' builds and
  tests (load average 12 on 8 cores), which inflates client-side work
  (script parsing, hydration) in every number below.
- `scripts/latency-bench.mjs`: 10 warm and 3 cold journeys each, plus 3
  "cold-open" journeys (sleep first, then open the page; visitor-driven
  wake, reported separately). Steps time the visible wait from the click
  to the next usable page or control; typing, reading the OTP and think
  time are excluded. Cold samples prepare the form, wait 330 s, then
  wait for Neon's control plane to report the branch's compute `idle`
  (read-only API; no SQL), and only then click. Steps after a cold
  sample's first are normally warm again.
- `src/server/db/latency-trace.ts` (only with `FOA_LATENCY_TRACE=1`,
  never in production) logs each query's queue, send, first-byte and
  completion times, each new connection's setup time and new function
  instances, with the SQL's first words and never its parameters.
  `scripts/latency-traces.mjs` summarises them per request from
  `vercel logs --json`; `scripts/latency-summary.mjs` builds the tables.

There is no safe test-mode baseline from the VPS, so the warm budget is
the fallback: at most 1 s median per interactive submit.

## What the baseline run found

1. **A 500 after a quiet spell.** The first cold competition
   registration failed with "Session lookup failed". A prefetch had
   started database work and its response ended; Vercel froze the
   instance with two connections still opening. On thaw, their connect
   timeout had passed, and the registration's session query, queued on
   one of them, failed. Fixed: `src/server/db/fresh-after-idle.ts`
   starts a new pool when the old one has had no use for 20 s by the wall
   clock (the pool's own idle timeout), closing the old one in the
   background.
2. **An open tab kept the database awake.** On a registration form left
   open, Next.js prefetched the consent documents' links again when the
   prefetch went stale (about every 5 min). One such re-prefetch looped on
   a `@exit` slot segment (about 2,000 conditional requests in 30 s, all 304) and then fetched the page's dynamic data, which reads the
   session: database activity every 5 min, so the compute never slept.
   Fixed for these links: `SiteLink` never prefetches `/documents/…`
   (`neverPrefetched`), as with galleries. The loop itself is a Next.js
   client behaviour; it was not seen on other links but was not ruled out.
3. **A half-sent query kept the database awake.** With the above fixed,
   the competition compute still didn't sleep. `pg_stat_activity` showed
   a `foa_app` session `active`, waiting in `ClientRead`, in a transaction
   open for 15 min: an instance frozen partway through sending a query.
   Neither the statement timeout nor the idle-in-transaction timeout ends
   that state; Postgres 17's `transaction_timeout` does (checked on the
   local Postgres 18 with an unsynced pipeline). Fixed in
   `src/server/db/bootstrap/roles.sql`: `foa_app` 60 s, `foa_worker`
   3 min; `pnpm db:verify` checks both. Applied by hand to the
   competition branch mid-run; production needs `pnpm db:bootstrap`
   rerun before cutover (#323).
4. Warm requests spend little time in the database: in-region queries
   take 2–3 ms; a donation confirmation runs 30 queries in about 90 ms,
   a registration about 45 in under 300 ms. The rest of a warm submit is
   Next.js rendering (a 400–500 ms stretch with no queries before the
   thank-you page renders after confirmation), navigation and the
   browser's work.
5. Cold: waking Neon showed up as a first connection of 560–930 ms
   (warm: 15–35 ms). A cold first submit's response came 0.9–1.7 s
   after the click, against about 0.17 s warm. Often the next request
   landed on a new function instance, which took 1.3–2 s to start.

## Final run

Commit `13646e2a` (fixes 1 and 2 deployed). Fix 3 was applied to the
competition branch at 13:03 UTC, during the run, after its first cold
sample. All 48 journeys passed (30 warm, 9 cold, 9 cold-open); all 18
sleeping samples were confirmed `idle` by the control plane. Times in
ms; "cold added" is the median over the same step warm.

| Journey     | Step                    | Mode      |   n | Failed | Idle verified | Median ms | p90 ms | Max ms | Cold added (median) |
| ----------- | ----------------------- | --------- | --: | -----: | ------------: | --------: | -----: | -----: | ------------------: |
| competition | open_page               | warm      |  10 |      0 |               |       925 |   1223 |   4105 |                     |
| competition | open_page               | cold-open |   3 |      0 |             3 |      2416 |   3175 |   3175 |                1491 |
| competition | register_competition    | warm      |  10 |      0 |               |      1171 |   1667 |   1695 |                     |
| competition | register_competition    | cold      |   3 |      0 |             3 |      3205 |   3521 |   3521 |                2034 |
| competition | register_competition    | cold-open |   3 |      0 |             3 |      1451 |   3480 |   3480 |                 280 |
| competition | open_test_checkout      | warm      |  10 |      0 |               |     914.5 |   2000 |   2892 |                     |
| competition | open_test_checkout      | cold      |   3 |      0 |             3 |      2917 |   2979 |   2979 |                2003 |
| competition | open_test_checkout      | cold-open |   3 |      0 |             3 |       883 |   1345 |   1345 |                 -31 |
| competition | confirm_test_payment    | warm      |  10 |      0 |               |      1380 |   1874 |   1891 |                     |
| competition | confirm_test_payment    | cold      |   3 |      0 |             3 |      1434 |   1945 |   1945 |                  54 |
| competition | confirm_test_payment    | cold-open |   3 |      0 |             3 |      1353 |   1363 |   1363 |                 -27 |
| competition | whole journey (actions) | warm      |  10 |      0 |               |      3242 |   5081 |   6450 |                     |
| competition | whole journey (actions) | cold      |   3 |      0 |             3 |      7160 |   7872 |   7872 |                3918 |
| competition | whole journey (actions) | cold-open |   3 |      0 |             3 |      3697 |   6174 |   6174 |                 455 |
| donation    | open_page               | warm      |  10 |      0 |               |     649.5 |    944 |   3653 |                     |
| donation    | open_page               | cold-open |   3 |      0 |             3 |      1430 |   1892 |   1892 |                 781 |
| donation    | start_donation          | warm      |  10 |      0 |               |       981 |   2683 |   3848 |                     |
| donation    | start_donation          | cold      |   3 |      0 |             3 |      2538 |   2676 |   2676 |                1557 |
| donation    | start_donation          | cold-open |   3 |      0 |             3 |      1092 |   1441 |   1441 |                 111 |
| donation    | open_test_checkout      | warm      |  10 |      0 |               |     414.5 |    893 |    921 |                     |
| donation    | open_test_checkout      | cold      |   3 |      0 |             3 |      2532 |   2926 |   2926 |                2118 |
| donation    | open_test_checkout      | cold-open |   3 |      0 |             3 |       897 |   1104 |   1104 |                 483 |
| donation    | confirm_test_payment    | warm      |  10 |      0 |               |    1280.5 |   1661 |   2392 |                     |
| donation    | confirm_test_payment    | cold      |   3 |      0 |             3 |      1465 |   1500 |   1500 |                 185 |
| donation    | confirm_test_payment    | cold-open |   3 |      0 |             3 |      1233 |   1369 |   1369 |                 -47 |
| donation    | whole journey (actions) | warm      |  10 |      0 |               |      2898 |   4766 |   7161 |                     |
| donation    | whole journey (actions) | cold      |   3 |      0 |             3 |      6482 |   6623 |   6623 |                3584 |
| donation    | whole journey (actions) | cold-open |   3 |      0 |             3 |      3222 |   3707 |   3707 |                 324 |
| signup      | open_page               | warm      |  10 |      0 |               |       569 |    658 |   2877 |                     |
| signup      | open_page               | cold-open |   3 |      0 |             3 |      1789 |   1878 |   1878 |                1220 |
| signup      | request_email_code      | warm      |  10 |      0 |               |     344.5 |    518 |    859 |                     |
| signup      | request_email_code      | cold      |   3 |      0 |             3 |      1481 |   2008 |   2008 |                1137 |
| signup      | request_email_code      | cold-open |   3 |      0 |             3 |       500 |    989 |    989 |                 156 |
| signup      | create_account          | warm      |  10 |      0 |               |     925.5 |   2481 |   2490 |                     |
| signup      | create_account          | cold      |   3 |      0 |             3 |       924 |   1059 |   1059 |                  -1 |
| signup      | create_account          | cold-open |   3 |      0 |             3 |       905 |   1508 |   1508 |                 -20 |
| signup      | whole journey (actions) | warm      |  10 |      0 |               |      1498 |   2784 |   2872 |                     |
| signup      | whole journey (actions) | cold      |   3 |      0 |             3 |      2405 |   3067 |   3067 |                 907 |
| signup      | whole journey (actions) | cold-open |   3 |      0 |             3 |      1894 |   2008 |   2008 |                 396 |

## Round 2 (#324, branch `ticket/324-latency-2`)

Same disposable setup (Neon project and three Vercel projects, all
deleted afterwards), now deployed from the round-1 head plus the changes
below, merged with `spec/315-no-vps` (including #322). Host load 4–7
during the runs (shared host); browser in this host's region, functions
in `sin1`.

### What changed

1. **Every function carried the whole repository.** One `readFileSync`
   of an operator-supplied path (`src/server/modules/offsite-copy/config.ts`)
   made Turbopack trace the whole project into every function: 114–128 MB
   each instead of 13–24 MB. Marked `/* turbopackIgnore: true */`; the
   deploy (`scripts/check-vercel-output.ts`) now refuses any function
   that carries the README, `docs/` or `drizzle/meta/`. Effect on the
   instance start was small: uptime before `register` stayed about
   340–490 ms.
2. **Sentry no longer holds up a new instance.** Starting the SDK took
   about 220–275 ms of every new instance's first request, in the proxy
   and in the page function. `register` now starts it without waiting;
   reports made meanwhile are queued and sent once it has started
   (`src/server/ports/errors-deferred.ts`), and a flush waits for the
   start within its own timeout. Nothing is dropped below 100 queued
   reports.
3. **The proxy loads its database lookups on first use**, not at start.
4. **Runtime shells were failing to revalidate.** Round 1's idle clock
   read `Date.now()`, which Next.js refuses while prerendering, so every
   revalidation of a page that touched the database failed. It now uses
   `performance.now()`.
5. **React's 300 ms reveal throttle.** The donation checkout, thank-you
   and registration pay pages rendered their content inside a Suspense
   boundary; React shows streamed content no sooner than 300 ms after a
   fallback, in the browser and in server-rendered HTML alike. These
   pages are per request anyway, so they now block (`instant = false`)
   and render in one piece. Locally the confirm step went from
   420–450 ms to 120–220 ms.
6. **The bench measured Playwright's polling, not the page.** Its
   `expect().toBeVisible()` waits retry on a back-off, which rounded
   timings up by as much as ~500 ms (one step: 840 ms measured, 415 ms
   real). Every step now waits with `requestAnimationFrame` polling in
   the page first. Round-1 numbers are therefore not directly
   comparable: they include that overstatement.
7. **The confirm step is split.** Its first POST is the fallback's test
   checkout, standing in for the gateway (third-party time in
   production); the summary also reports the app's part, from the
   confirmation POST to the thank-you page.

Not changed, and why: the confirmation's Server Action `redirect()`
makes Next.js fetch the thank-you page from the same deployment
(`createRedirectRenderResult`), so a confirmation pays for two renders
(about 375–650 ms warm, of which 60–150 ms is database work). Replacing
it with a client navigation would change the error and back-button
behaviour of a payment step; left for a ticket of its own. New Fluid
instances are started often during bursts, and a route's first request
on a new instance costs about 1 s of CPU (module evaluation); measured,
not changed.

### Neon wake, measured separately

A cold first submit is almost entirely Neon waking: in the request
traces its first new connection took 0.6–2.6 s (warm 15–55 ms), and the
rest of the request was as fast as warm. The function cold start adds
well under 0.5 s. Opening a page while the database sleeps wakes it
during the page load (the cold-open rows), after which the first submit
is within ~0.3 s of warm.

The competition compute slept later than the others: after each
registration it was woken once more about 6–6.5 min later with no
request to the app in the deployment's logs (16:31:00, 16:45:07,
16:58:07 UTC), which pushed its sleep to about 11–12 min after the last
visitor. Not attributed in this round; probably delayed outbox work
delivered through the Queue, or a connection left open in a frozen
instance being closed when the instance is reaped (the pool's 20 s idle
timeout cannot fire while Vercel has the instance frozen;
`attachDatabasePool` from `@vercel/functions` exists for this).

### Round 2 final run

Merge commit `a9f3108d` (round 2 merged with `spec/315-no-vps`, which
includes #322), deployed to all three projects at 15:53 UTC; run
15:57–17:06 UTC, host load 0–9.4 (mostly 4–7). All 48 journeys passed
(30 warm, 9 cold, 9 cold-open); all 18 sleeping samples were confirmed
`idle` by the control plane before they started (the log of each check
is in the #324 round-2 report). Times in ms, measured with the
in-page timing above, so lower than round 1 for the same server work.

| Journey     | Step                                                    | Mode      |   n | Failed | Idle verified | Median ms | p90 ms | Max ms | Cold added (median) |
| ----------- | ------------------------------------------------------- | --------- | --: | -----: | ------------: | --------: | -----: | -----: | ------------------: |
| competition | open_page                                               | warm      |  10 |      0 |               |     698.5 |   3171 |   5395 |                     |
| competition | open_page                                               | cold-open |   3 |      0 |             3 |      3639 |   4118 |   4118 |                2941 |
| competition | register_competition                                    | warm      |  10 |      0 |               |     819.5 |    994 |   1769 |                     |
| competition | register_competition                                    | cold      |   3 |      0 |             3 |      2970 |   3972 |   3972 |                2151 |
| competition | register_competition                                    | cold-open |   3 |      0 |             3 |      1066 |   3459 |   3459 |                 247 |
| competition | open_test_checkout                                      | warm      |  10 |      0 |               |       469 |    498 |   1672 |                     |
| competition | open_test_checkout                                      | cold      |   3 |      0 |             3 |      2245 |   2566 |   2566 |                1776 |
| competition | open_test_checkout                                      | cold-open |   3 |      0 |             3 |       685 |   2375 |   2375 |                 216 |
| competition | confirm_test_payment                                    | warm      |  10 |      0 |               |     887.5 |   1301 |   2202 |                     |
| competition | confirm_test_payment                                    | cold      |   3 |      0 |             3 |       998 |   1113 |   1113 |                 111 |
| competition | confirm_test_payment                                    | cold-open |   3 |      0 |             3 |      1101 |   1514 |   1514 |                 214 |
| competition | confirm_test_payment (app part, after the test gateway) | warm      |  10 |      0 |               |     547.5 |    999 |   1640 |                     |
| competition | confirm_test_payment (app part, after the test gateway) | cold      |   3 |      0 |             3 |       670 |    803 |    803 |                 123 |
| competition | confirm_test_payment (app part, after the test gateway) | cold-open |   3 |      0 |             3 |       771 |   1186 |   1186 |                 224 |
| competition | whole journey (actions)                                 | warm      |  10 |      0 |               |      2182 |   2760 |   5643 |                     |
| competition | whole journey (actions)                                 | cold      |   3 |      0 |             3 |      6328 |   7536 |   7536 |                4146 |
| competition | whole journey (actions)                                 | cold-open |   3 |      0 |             3 |      4542 |   5242 |   5242 |                2360 |
| donation    | open_page                                               | warm      |  10 |      0 |               |       531 |    645 |   2744 |                     |
| donation    | open_page                                               | cold-open |   3 |      0 |             3 |      1650 |   2362 |   2362 |                1119 |
| donation    | start_donation                                          | warm      |  10 |      0 |               |       611 |   1104 |   1279 |                     |
| donation    | start_donation                                          | cold      |   3 |      0 |             3 |      2824 |   3700 |   3700 |                2213 |
| donation    | start_donation                                          | cold-open |   3 |      0 |             3 |       944 |   1016 |   1016 |                 333 |
| donation    | open_test_checkout                                      | warm      |  10 |      0 |               |       407 |    469 |    550 |                     |
| donation    | open_test_checkout                                      | cold      |   3 |      0 |             3 |       538 |    559 |    559 |                 131 |
| donation    | open_test_checkout                                      | cold-open |   3 |      0 |             3 |       406 |    435 |    435 |                  -1 |
| donation    | confirm_test_payment                                    | warm      |  10 |      0 |               |       944 |   1128 |   2196 |                     |
| donation    | confirm_test_payment                                    | cold      |   3 |      0 |             3 |      1262 |   1489 |   1489 |                 318 |
| donation    | confirm_test_payment                                    | cold-open |   3 |      0 |             3 |       964 |   1270 |   1270 |                  20 |
| donation    | confirm_test_payment (app part, after the test gateway) | warm      |  10 |      0 |               |     656.5 |    848 |   1778 |                     |
| donation    | confirm_test_payment (app part, after the test gateway) | cold      |   3 |      0 |             3 |       737 |    786 |    786 |                  81 |
| donation    | confirm_test_payment (app part, after the test gateway) | cold-open |   3 |      0 |             3 |       673 |    680 |    680 |                  17 |
| donation    | whole journey (actions)                                 | warm      |  10 |      0 |               |      1919 |   2848 |   3769 |                     |
| donation    | whole journey (actions)                                 | cold      |   3 |      0 |             3 |      4872 |   5053 |   5053 |                2953 |
| donation    | whole journey (actions)                                 | cold-open |   3 |      0 |             3 |      2386 |   2465 |   2465 |                 467 |
| signup      | open_page                                               | warm      |  10 |      0 |               |     492.5 |    560 |   3036 |                     |
| signup      | open_page                                               | cold-open |   3 |      0 |             3 |      2019 |   2296 |   2296 |                1527 |
| signup      | request_email_code                                      | warm      |  10 |      0 |               |     257.5 |    307 |    398 |                     |
| signup      | request_email_code                                      | cold      |   3 |      0 |             3 |      1884 |   2400 |   2400 |                1627 |
| signup      | request_email_code                                      | cold-open |   3 |      0 |             3 |       316 |    408 |    408 |                  59 |
| signup      | create_account                                          | warm      |  10 |      0 |               |       912 |   1260 |   2392 |                     |
| signup      | create_account                                          | cold      |   3 |      0 |             3 |       633 |    903 |    903 |                -279 |
| signup      | create_account                                          | cold-open |   3 |      0 |             3 |       597 |    824 |    824 |                -315 |
| signup      | whole journey (actions)                                 | warm      |  10 |      0 |               |      1167 |   1485 |   2652 |                     |
| signup      | whole journey (actions)                                 | cold      |   3 |      0 |             3 |      2787 |   3033 |   3033 |                1620 |
| signup      | whole journey (actions)                                 | cold-open |   3 |      0 |             3 |       913 |   1232 |   1232 |                -254 |

## Budgets

Round 2 final run (above). Round 1's results follow it.

| Budget                                                      | Result (round 2)                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Warm: ≤ 1 s median per interactive submit (no VPS baseline) | **Met on medians**: start donation 611, open checkout 407 / 469, confirm payment 944 / 888 (of which the app's part 657 / 548), registration 820, request code 258, create account 912. p90s still reach 1.1–1.3 s, and single samples 1.3–2.4 s on new instances. |
| Cold: ≤ 1 s added median over the same action warm          | **Not met.** First submit after sleep: +2,213 (donation), +1,627 (sign-up code), +2,151 (registration); the competition checkout after it +1,776. Almost all of it is Neon waking (0.6–2.6 s to connect), not the function.                                        |
| Zero errors and timeouts                                    | **Met** (0 of 48).                                                                                                                                                                                                                                                 |
| Five-minute sleep between visits                            | **Met for donation and sign-up.** The competition compute slept, but about 11–12 min after the last visitor: one unexplained wake about 6 min after each registration (above).                                                                                     |
| Visitor-driven wake (measured separately)                   | Opening the page after sleep takes +1.1 s (donation), +1.7 s (sign-up), +2.9 s (competition); the first submit after it is then +333, +105 and +247 over warm.                                                                                                     |

Round 1 (commit `13646e2a`, Playwright-polled timings):

| Budget                                                      | Result                                                                                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Warm: ≤ 1 s median per interactive submit (no VPS baseline) | **Not met.** Met by start donation (981), open checkout (415 / 915), request code (345), create account (926). Missed by confirm payment (1,281 donation; 1,380 competition) and registration (1,171). |
| Cold: ≤ 1 s added median over the same action warm          | **Not met.** First submit after sleep: +1,557 (donation), +1,137 (sign-up code), +2,034 (registration); the next step can add another ~2 s when it lands on a new function instance.                   |
| Zero errors and timeouts                                    | **Met in the final run** (0 of 48). Not met in the baseline (a 500 after sleep, fixed).                                                                                                                |
| Five-minute sleep between visits                            | **Met after the fixes** for all four computes. Before them, an open registration form kept its compute awake indefinitely.                                                                             |
| Visitor-driven wake (measured separately)                   | Opening the page after sleep takes +0.8 to +1.5 s, and the first submit after it is then within ~0.3 s of warm.                                                                                        |

Baseline (before the fixes, commit `3d71e7e7`) warm medians for comparison: start donation 1,183, confirm 1,485 / 1,238, request code 392, create account 1,205, registration 1,195. Cold first submits: +1,137 (donation), +1,012 (code). The warm improvement is mostly run-to-run noise on a loaded host; the fixes target errors and sleep, not speed.

### What would close the cold budget

Most of the remaining time is Neon's wake. The gate remains **open**:
do not approve cutover on these measurements. Investigate the competition
wake and retest the final configuration, retaining five-minute suspend.

- Measure a visitor-driven wake when the visitor actively opens a flow:
  the cold-open rows show that the first submit then stays within ~0.3 s
  of warm, but the page itself opens more slowly. This may help, but does
  not establish that the complete experience meets the budget.
- If the budget remains unattainable, the owner must explicitly decide
  whether to amend the spec before cutover. Accepting about 2 s on the
  first submit after a quiet spell would be such an amendment, not a
  passing result. A longer suspend timeout is outside #315's scope and
  would also require an explicit amendment; leave the five-minute policy
  unchanged. No background pre-warming or routine database probes.

## Queue wake and five-minute sleep

On the production-mode project, a synthetic contact message at
12:22:36 UTC: the Queue delivered the first Worker callback 0.9 s later
(a cold instance; handled at +4 s), and the `contact_message.received`
outbox rows were drained by `foa_worker` (notification dispatched at
+9 s). With no email provider configured, the acknowledgement retried on
the policy's 30 s, 1, 2 and 4 min and failed after five attempts at
12:30:20, as designed. The compute's last activity was 12:30:13; the
control plane reported it `idle` (suspended) at 12:38:16, with monitoring
and the default suspend policy unchanged. The three journey computes also
slept between every verified cold sample, apart from the competition
branch while it had the stale-prefetch and half-sent-query problems
above.

## Not done here

- Real Razorpay test mode, SES and real email delivery: none configured
  (the fallback gateway and capture mailbox stand in), so provider time
  isn't measured. Both are needed before real donations and sign-ups.
- A VPS baseline (none safe exists).
- Round 2 profiled both (above). Left: the confirmation's second render
  through the Server Action redirect, and what wakes the competition
  compute about 6 min after a registration.
- No keep-warm, pings, pre-warming or sleep-policy change was used or is
  proposed. A visitor-driven wake (the cold-open rows) wakes the
  database while the page loads, so the first submit after it is warm.
