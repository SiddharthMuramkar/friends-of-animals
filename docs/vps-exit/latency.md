# Latency gate on sleeping Singapore Neon (#324)

**2 December 2026 — synthetic data only. The budgets are NOT met; do not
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
  Since #322 there is no `staging`: a hosted deployment is `production`,
  which refuses payments without live Razorpay keys. Rerunning the
  donation and competition journeys on Vercel needs `APP_ENV=ci` on the
  throwaway (#322 says `ci` is never hosted) or another way to reach the
  fallback test checkout; decide that before the next run.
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

## Budgets

| Budget                                                      | Result                                                                                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Warm: ≤ 1 s median per interactive submit (no VPS baseline) | **Not met.** Met by start donation (981), open checkout (415 / 915), request code (345), create account (926). Missed by confirm payment (1,281 donation; 1,380 competition) and registration (1,171). |
| Cold: ≤ 1 s added median over the same action warm          | **Not met.** First submit after sleep: +1,557 (donation), +1,137 (sign-up code), +2,034 (registration); the next step can add another ~2 s when it lands on a new function instance.                   |
| Zero errors and timeouts                                    | **Met in the final run** (0 of 48). Not met in the baseline (a 500 after sleep, fixed).                                                                                                                |
| Five-minute sleep between visits                            | **Met after the fixes** for all four computes. Before them, an open registration form kept its compute awake indefinitely.                                                                             |
| Visitor-driven wake (measured separately)                   | Opening the page after sleep takes +0.8 to +1.5 s, and the first submit after it is then within ~0.3 s of warm.                                                                                        |

Baseline (before the fixes, commit `3d71e7e7`) warm medians for comparison: start donation 1,183, confirm 1,485 / 1,238, request code 392, create account 1,205, registration 1,195. Cold first submits: +1,137 (donation), +1,012 (code). The warm improvement is mostly run-to-run noise on a loaded host; the fixes target errors and sleep, not speed.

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
- A profile of the warm render time (finding 4) and of function cold
  starts (finding 5): the remaining warm and cold budget misses are
  there, not in the database.
- No keep-warm, pings, pre-warming or sleep-policy change was used or is
  proposed. A visitor-driven wake (the cold-open rows) wakes the
  database while the page loads, so the first submit after it is warm.
