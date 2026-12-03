# Latency gate on sleeping Singapore Neon (#324)

**3 December 2026 — synthetic data only. With the owner's option A
(round 3), the first submit after a Visitor opens a page on a sleeping
database is within 1 s of warm for all three journeys, and the warm
medians are under 1 s except one step on a loaded host. A submit with no
page open first still pays the whole wake, and the competition page
opens 2.4–2.9 s slower; the owner decides on those before cutover (see
"What would close the cold budget"). Do not certify "no noticeable
delay" beyond that.** Starting point: the #313 benchmark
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
`attachDatabasePool` from `@vercel/functions` exists for this). Round 3 found no request and no app session behind it: see "The
competition wake, explained as a late sleep".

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

## Round 3 (#324, branch `ticket/324-latency-3`)

**Owner's decision, 3 December 2026: option A, a visitor-driven wake.**
When a Visitor opens the donation or sign-up page, the page starts the
Neon wake, so the database is awake by the time the form is submitted.
No periodic ping, keep-warm loop or background pre-warming; the
five-minute suspend is unchanged.

### What changed

1. **`<DatabaseWake />`** (`src/components/site/database-wake.tsx`) on
   `/donate`, `/sign-up` and `/sign-up/phone`: once the page is mounted in
   the Visitor's browser, it posts once to `POST /api/wake`
   (`src/app/api/wake/route.ts`), which runs `select 1` through the app's
   pool and answers 204. The page never waits for the answer, and a failure
   is ignored (the submit reports its own). An effect runs only in a
   mounted page: a link prefetch, a crawler without JavaScript and a page
   restored from the back-forward cache never post, and an open page never
   posts again.
   The competition registration page needs none: rendering it already
   reads the database, so opening it starts the wake (below).
2. **The donation and sign-up forms open from the static shell.** The
   donation terms and the ways in (email, phone) are settings; they are now
   read into the page's static shell when the server regenerates it after
   the build (`loadPublishedDonationTerms`, `loadPublishedSignInMethods`,
   `"use cache"` with `cacheLife("max")`), and refreshed by tag when an
   admin changes a donations, `auth.emailSignIn` or `sms.enabled` setting
   (`updateTag` in the settings action). Before, both were read at request
   time in a Suspense hole, from an in-memory cache that a new function
   instance doesn't have, so opening a page after a quiet spell waited for
   Neon's wake. The sign-up page's own request-time part (the signed-in
   redirect and the return path) needs no database for a Visitor, who has
   no session cookie.
3. **The bench** times a page as open once its form is usable, without
   waiting for the end of the streamed document (`waitUntil: "commit"`;
   DOMContentLoaded fires only after the last streamed part), and has a
   think-time mode, `cold-open+<n>s`: wait for idle, open the page (timed),
   fill it, and click the first submit <n> s after the page became usable.

### Round 3 runs

Same disposable setup as round 2: a new Neon project (Singapore, PG 18,
0.25–1 CU, default five-minute suspend) with one branch per journey, and
three Vercel projects in `sin1`, all deleted afterwards. The same bench
and seed ran twice, three journeys in parallel:

- **Before:** commit `53a68e44` (the round-2 code plus the bench change
  only), 05:04–05:59 UTC, host load about 6 at its end: 48 journeys (30 warm, 18
  cold open), 0 failed.
- **After:** commit `dac74752` (this round's changes) on donation and
  sign-up, and on competition, whose code path is unchanged; 06:14–07:43
  UTC, host load 18–23 when sampled (other work on the shared host): 57 journeys (30
  warm, 9 cold, 18 cold open), 0 failed.

Every sleeping sample (18 before, 27 after) started only after the
control plane reported its compute `idle`; the log of each check is in
the #324 round-3 report. "Cold open, n s think" opens the page on a
sleeping database (timed until the form is usable), fills it, and clicks
the first submit n s after the form became usable; "added" is over the
same step warm, in ms.

| Journey     | Step                 | Warm median (before / after) | Cold open, 3 s think: added (before / after) | Cold open, 8 s think: added (before / after) |
| ----------- | -------------------- | ---------------------------- | -------------------------------------------- | -------------------------------------------- |
| donation    | open_page            | 501 / 400                    | +763 / **+361**                              | +1,164 / **+308**                            |
| donation    | start_donation       | 567 / 677                    | +136 / +585                                  | +192 / +259                                  |
| signup      | open_page            | 453 / 504                    | +744 / **+470**                              | +2,026 / **+225**                            |
| signup      | request_email_code   | 280 / 204                    | −74 / +192                                   | −15 / +139                                   |
| competition | open_page            | 434 / 490                    | +1,710 / +2,409                              | +3,313 / +2,903                              |
| competition | register_competition | 762 / 789                    | +152 / +445                                  | +207 / +682                                  |

- **Goal 1, the first submit after a page open: met for all three
  journeys.** The worst median is +682 ms (competition registration, 8 s
  think); every other is under +600 ms. With the page no longer waiting
  for the database, the wake now runs during the think time, from the
  `/api/wake` post (donation, sign-up) or the page's own reads
  (competition), so it can still be finishing when a quick Visitor
  submits: donation +585 at 3 s, +259 at 8 s.
- **Goal 2, opening the page: donation and sign-up no longer wait for the
  wake** (+225 to +470 ms over warm, was +744 to +2,026). What is left
  is the function cold start of the page's request-time parts, not
  Neon: the form is in the static shell. **The competition page needs
  the database**: the proxy checks the slug against the published
  competitions before the page is served, the page reads the
  competition, its age groups, fees and consent documents, and the form
  depends on the signed-in Visitor. It still opens 2.4–2.9 s slower on a
  sleeping database.
- **Warm medians stay under 1 s** apart from the competition's confirm
  payment (814 before, 1,108 after) on unchanged code; the after run's
  host load was about three times the before run's, and the same
  unchanged step moved +300 ms. The other warm medians moved by −100 to
  +110 ms. Remeasure on a quiet host before reading a regression into
  them.
- **One wake per page open, none from a prefetch.** The deployments'
  logs for the after run: 19 donation journeys and 19 `POST /api/wake`,
  19 sign-up journeys and 19 `POST /api/wake`, while `/donate` and `/sign-up/phone` were requested 40 and 23 times
  (navigations plus link prefetches). Locally, a prefetch of `/donate` posted nothing, opening it
  posted once, and nothing repeated over the next 20 s.
- **The database still sleeps.** All three computes went `idle` before
  every cold sample; a single `POST /api/wake` on an idle donation
  compute let it sleep again 5 min 13 s later.
- A submit with no page open first (the "cold" rows: a form left open
  past the suspend, or restored from the back-forward cache) is
  unchanged: +1.2 to +3.1 s.

After-run table (commit `dac74752`):

| Journey     | Step                                                    | Mode         |   n | Failed | Idle verified | Median ms | p90 ms | Max ms | Cold added (median) |
| ----------- | ------------------------------------------------------- | ------------ | --: | -----: | ------------: | --------: | -----: | -----: | ------------------: |
| competition | open_page                                               | warm         |  10 |      0 |               |     489.5 |    946 |   2298 |                     |
| competition | open_page                                               | cold-open+3s |   3 |      0 |             3 |      2898 |   3051 |   3051 |                2409 |
| competition | open_page                                               | cold-open+8s |   3 |      0 |             3 |      3392 |   3916 |   3916 |                2903 |
| competition | register_competition                                    | warm         |  10 |      0 |               |       789 |   1229 |   2271 |                     |
| competition | register_competition                                    | cold         |   3 |      0 |             3 |      3840 |   5163 |   5163 |                3051 |
| competition | register_competition                                    | cold-open+3s |   3 |      0 |             3 |      1234 |   1434 |   1434 |                 445 |
| competition | register_competition                                    | cold-open+8s |   3 |      0 |             3 |      1471 |   1473 |   1473 |                 682 |
| competition | open_test_checkout                                      | warm         |  10 |      0 |               |     434.5 |    493 |   1423 |                     |
| competition | open_test_checkout                                      | cold         |   3 |      0 |             3 |      1116 |   1146 |   1146 |                 682 |
| competition | open_test_checkout                                      | cold-open+3s |   3 |      0 |             3 |       729 |    910 |    910 |                 295 |
| competition | open_test_checkout                                      | cold-open+8s |   3 |      0 |             3 |       724 |    799 |    799 |                 290 |
| competition | confirm_test_payment                                    | warm         |  10 |      0 |               |      1108 |   1598 |   1907 |                     |
| competition | confirm_test_payment                                    | cold         |   3 |      0 |             3 |       985 |    995 |    995 |                -123 |
| competition | confirm_test_payment                                    | cold-open+3s |   3 |      0 |             3 |      1121 |   1282 |   1282 |                  13 |
| competition | confirm_test_payment                                    | cold-open+8s |   3 |      0 |             3 |       947 |   1070 |   1070 |                -161 |
| competition | confirm_test_payment (app part, after the test gateway) | warm         |  10 |      0 |               |     558.5 |   1189 |   1599 |                     |
| competition | confirm_test_payment (app part, after the test gateway) | cold         |   3 |      0 |             3 |       589 |    636 |    636 |                  31 |
| competition | confirm_test_payment (app part, after the test gateway) | cold-open+3s |   3 |      0 |             3 |       686 |    926 |    926 |                 128 |
| competition | confirm_test_payment (app part, after the test gateway) | cold-open+8s |   3 |      0 |             3 |       566 |    626 |    626 |                   8 |
| competition | whole journey (actions)                                 | warm         |  10 |      0 |               |    2375.5 |   4204 |   4559 |                     |
| competition | whole journey (actions)                                 | cold         |   3 |      0 |             3 |      5951 |   7294 |   7294 |                3576 |
| competition | whole journey (actions)                                 | cold-open+3s |   3 |      0 |             3 |      3190 |   3445 |   3445 |                 815 |
| competition | whole journey (actions)                                 | cold-open+8s |   3 |      0 |             3 |      3016 |   3267 |   3267 |                 641 |
| donation    | open_page                                               | warm         |  10 |      0 |               |       400 |    712 |   1604 |                     |
| donation    | open_page                                               | cold-open+3s |   3 |      0 |             3 |       761 |    898 |    898 |                 361 |
| donation    | open_page                                               | cold-open+8s |   3 |      0 |             3 |       708 |    852 |    852 |                 308 |
| donation    | start_donation                                          | warm         |  10 |      0 |               |     676.5 |   1088 |   1166 |                     |
| donation    | start_donation                                          | cold         |   3 |      0 |             3 |      2455 |   3030 |   3030 |                1779 |
| donation    | start_donation                                          | cold-open+3s |   3 |      0 |             3 |      1261 |   1341 |   1341 |                 585 |
| donation    | start_donation                                          | cold-open+8s |   3 |      0 |             3 |       935 |   1169 |   1169 |                 259 |
| donation    | open_test_checkout                                      | warm         |  10 |      0 |               |     340.5 |    443 |    500 |                     |
| donation    | open_test_checkout                                      | cold         |   3 |      0 |             3 |       813 |    966 |    966 |                 473 |
| donation    | open_test_checkout                                      | cold-open+3s |   3 |      0 |             3 |       460 |    475 |    475 |                 120 |
| donation    | open_test_checkout                                      | cold-open+8s |   3 |      0 |             3 |       453 |    716 |    716 |                 113 |
| donation    | confirm_test_payment                                    | warm         |  10 |      0 |               |     891.5 |   1322 |   2508 |                     |
| donation    | confirm_test_payment                                    | cold         |   3 |      0 |             3 |      1448 |   1500 |   1500 |                 557 |
| donation    | confirm_test_payment                                    | cold-open+3s |   3 |      0 |             3 |      1300 |   1304 |   1304 |                 409 |
| donation    | confirm_test_payment                                    | cold-open+8s |   3 |      0 |             3 |      1104 |   1110 |   1110 |                 213 |
| donation    | confirm_test_payment (app part, after the test gateway) | warm         |  10 |      0 |               |     594.5 |    947 |   2208 |                     |
| donation    | confirm_test_payment (app part, after the test gateway) | cold         |   3 |      0 |             3 |       981 |   1060 |   1060 |                 387 |
| donation    | confirm_test_payment (app part, after the test gateway) | cold-open+3s |   3 |      0 |             3 |       836 |    854 |    854 |                 242 |
| donation    | confirm_test_payment (app part, after the test gateway) | cold-open+8s |   3 |      0 |             3 |       698 |    742 |    742 |                 104 |
| donation    | whole journey (actions)                                 | warm         |  10 |      0 |               |      2011 |   2276 |   4174 |                     |
| donation    | whole journey (actions)                                 | cold         |   3 |      0 |             3 |      4417 |   5026 |   5026 |                2406 |
| donation    | whole journey (actions)                                 | cold-open+3s |   3 |      0 |             3 |      3017 |   3105 |   3105 |                1006 |
| donation    | whole journey (actions)                                 | cold-open+8s |   3 |      0 |             3 |      2664 |   2726 |   2726 |                 653 |
| signup      | open_page                                               | warm         |  10 |      0 |               |       504 |    585 |   2017 |                     |
| signup      | open_page                                               | cold-open+3s |   3 |      0 |             3 |       974 |   1009 |   1009 |                 470 |
| signup      | open_page                                               | cold-open+8s |   3 |      0 |             3 |       729 |    742 |    742 |                 225 |
| signup      | request_email_code                                      | warm         |  10 |      0 |               |       204 |    251 |    343 |                     |
| signup      | request_email_code                                      | cold         |   3 |      0 |             3 |      1384 |   1829 |   1829 |                1180 |
| signup      | request_email_code                                      | cold-open+3s |   3 |      0 |             3 |       396 |    523 |    523 |                 192 |
| signup      | request_email_code                                      | cold-open+8s |   3 |      0 |             3 |       343 |    546 |    546 |                 139 |
| signup      | create_account                                          | warm         |  10 |      0 |               |       634 |   1556 |   2054 |                     |
| signup      | create_account                                          | cold         |   3 |      0 |             3 |      1095 |   1329 |   1329 |                 461 |
| signup      | create_account                                          | cold-open+3s |   3 |      0 |             3 |       778 |   1011 |   1011 |                 144 |
| signup      | create_account                                          | cold-open+8s |   3 |      0 |             3 |       765 |    920 |    920 |                 131 |
| signup      | whole journey (actions)                                 | warm         |  10 |      0 |               |     827.5 |   1899 |   2305 |                     |
| signup      | whole journey (actions)                                 | cold         |   3 |      0 |             3 |      2713 |   2924 |   2924 |                1886 |
| signup      | whole journey (actions)                                 | cold-open+3s |   3 |      0 |             3 |      1301 |   1407 |   1407 |                 474 |
| signup      | whole journey (actions)                                 | cold-open+8s |   3 |      0 |             3 |      1108 |   1466 |   1466 |                 281 |

### The competition wake, explained as a late sleep

Round 2 saw the competition compute woken about 6 min after each
registration. Round 3 finds a late sleep, not a wake, and not only on the
competition compute. Times are from the last request in the deployment's
logs (or the compute's `last_active`) to the control plane's
`suspended_at`:

- Donation and sign-up usually slept 5 min 15 s (± 10 s) after the last
  request; once each they stayed up longer (donation still awake 10 min
  after its last request, sign-up 6 min).
- The competition compute usually slept late: +65–70 s in the before run
  (every check), and 6–8 min after the last activity in the after run (7
  of the 8 samples without a diagnostic query; the other 5 min 16 s). Vercel's logs
  show no request to the app in between.
- Three looks inside a late compute, as `foa_app` (which sees every
  `foa_app` session): donation at 06:42:32, ten minutes after its last
  request; sign-up at 07:14:11 and competition at 07:26:15, six minutes
  after. Each held only idle `foa_app` server connections behind Neon's
  PgBouncer (`application_name` `postgres.js`, opened during the sample,
  `idle`, no open transaction, untouched since the sample), and nothing
  else of the app's. The donation ones closed 17 s later, about
  PgBouncer's default `server_idle_timeout` (600 s) after the last
  request.
- Neither a single `POST /api/wake` (donation, slept 5 min 13 s later)
  nor a single competition page open with the proxy's slug lookup (slept
  5 min 15 s later) reproduced it.

Nothing in the app runs after the last request: no timer, no `after()`
work (Queues are off outside production), and the per-transaction limits
end any half-sent transaction within 60 s. The late computes held only
the pooler's own idle server connections, which the app does not
control (its client connections close after 20 s idle), so the delay
looks to be on Neon's side: PgBouncer keeps an idle server connection up
to 10 min, and sometimes that keeps the compute counted as active. One
late sleep fits it closely: the competition connections last used at
07:20:21 would close at 07:30:21, and the compute slept at 07:35:31,
although a diagnostic query at 07:26:26 should have let it sleep by about
07:31:40. Others came 6–8 min after the last activity, so it is not
proven, and it is not a small fix in the app: the journeys that use more
pooled connections at once (competition) are the ones that sleep late.
Ask Neon support, or check the production compute's sleep after cutover.
Every compute still slept after every sample: within about 8 min of the
last request, and within 15 min when a diagnostic query of mine kept it
up.

## Budgets

Round 3 after run (above), with the owner's option A of 3 December 2026
(the cold budget is read as the first submit after a Visitor opens the
page on a sleeping database). Rounds 2 and 1 follow it.

| Budget                                                         | Result (round 3)                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warm: ≤ 1 s median per interactive submit (no VPS baseline)    | **Met on medians except one step under load**: start donation 677, open checkout 341 / 435, confirm payment 892 / 1,108 (app's part 595 / 559), registration 789, request code 204, create account 634. The competition confirm (unchanged code, 814 in the before run) went over on a host at load 18–23; p90s reach 1.1–1.6 s. |
| Cold, option A: first submit after a page open ≤ 1 s over warm | **Met for all three**, at 3 s and 8 s think time: donation +585 / +259, sign-up code +192 / +139, registration +445 / +682.                                                                                                                                                                                                      |
| Cold page open, where the first view needs no database         | **Met for donation and sign-up**: +361 / +308 and +470 / +225 over warm (before: +763 / +1,164 and +744 / +2,026), no longer waiting for Neon. The competition page needs the database and still adds 2.4–2.9 s.                                                                                                                 |
| Cold, a submit with no page open first                         | **Not met** (unchanged by design): +1,779 (donation), +1,180 (sign-up code), +3,051 (registration). This is a form left open past the five-minute suspend.                                                                                                                                                                       |
| Zero errors and timeouts                                       | **Met** (0 of 57; 0 of 48 before).                                                                                                                                                                                                                                                                                               |
| Five-minute sleep between visits                               | **Met, sometimes late.** Every compute slept before every cold sample. Donation and sign-up mostly 5 min 15 s after the last request; the competition compute usually 6–8 min, holding only the pooler's idle connections (above). One wake per page open, none from prefetch.                                                   |

Round 2 final run. Round 1's results follow it.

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

Round 3 closes it as the owner read it on 3 December 2026 (option A): a
Visitor who opens the donation, sign-up or competition registration page
on a sleeping database submits within 1 s of warm. Before cutover the
owner still decides on what is left, rather than this report:

- A submit with no page open first still pays the whole wake (+1.2 to
  +3.1 s): a form left open past the five-minute suspend. Closing that
  would need a longer suspend or a ping, both outside #315.
- The competition page opens 2.4–2.9 s slower on a sleeping database; it
  needs the database to render.
- The warm competition confirm went over 1 s (1,108) on a heavily loaded
  host, on code the before run measured at 814. Remeasure on a quiet host
  before cutover.
- The late sleep (above) costs compute time, not Visitor time; check it on
  the production compute after cutover.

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
  through the Server Action redirect. Round 3 traced the competition
  compute's late sleep to the pooler (above) but did not prove it.
- No keep-warm, pings, pre-warming or sleep-policy change was used or is
  proposed. The only wake is the visitor-driven one of option A: one
  `POST /api/wake` per opened donation or sign-up page, and the
  competition page's own reads.
