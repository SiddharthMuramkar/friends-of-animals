# Owner: Sentry, uptime and nightly work (#308, #312, #319)

**Do not activate or retire live services in this code change.** Configure
the hosted destinations before coordinated cutover (#323), and keep the
old VPS error/stats DNS and services until the final switch-off.

## Setup (owner)

1. Create one FOA Sentry organization on the hosted Developer Free plan;
   select **EU (Frankfurt, Germany)** storage during creation. A region
   change later needs a new organization. One owner account, 5,000 errors
   per month. [Plans](https://sentry.io/pricing/) ·
   [Storage regions](https://docs.sentry.io/organization/data-storage-location/).
2. Create separate app and Worker projects. Set the app project's
   `NEXT_PUBLIC_SENTRY_DSN` on Vercel at build **and** runtime; set the
   Worker project's `SENTRY_DSN` at runtime. Do not enable replay,
   performance traces, extra data collection or visitor analytics.
   No prior GlitchTip or Umami history is imported.
3. Create and route an error alert in each project to the owner's confirmed
   account email. The Worker reports exhausted retry/lease failures as
   errors tagged `where=outbox.delivery`, handler and categorical reason,
   with an operational Delivery ID and attempt count, never its payload,
   recipient, raw error, or provider response.
4. In the app project create the single
   [Uptime monitor](https://docs.sentry.io/product/monitors-and-alerts/monitors/uptime-monitoring/):
   HTTPS GET `https://friendsofanimals.dev/verify`, no cookies, every 5 min,
   10 s timeout, alert after two failures, recovery after one successful
   probe. Disable automatic homepage probing. Route alert/recovery to
   owner email. The GitHub backup checks exact 200 without following
   redirects. Do not routinely poll `/api/health` (DB readiness only).
5. In the Worker project create the single
   [Cron monitor](https://docs.sentry.io/product/monitors-and-alerts/monitors/crons/job-monitoring/)
   with slug `foa-nightly`, crontab `30 3 * * *`, timezone
   `Asia/Kolkata` (22:00 UTC previous date), 15-minute check-in margin,
   120-minute maximum runtime (includes the bounded page retries; revisit
   from real job duration as volume grows), failure and recovery thresholds
   of one. Route failures, missed starts, timeouts and recovery email to
   owner. The deployed worker sends an `in_progress` report once the first
   actual durable job begins and `ok` or `error` once all seven jobs and
   successive pages settle. It uses the same synthetic run ID across
   function invocations. Queue signal duplicates and offset-replanning
   reminder work do not count as new scheduled runs. No monitor-driven DB
   polling. Check-ins are best effort; collector/logging failure does not
   retry working deliveries, and missing/overdue check-ins surface as
   monitor incidents, even if the work was successful.

## Verification (isolated disposable deployment, not live)

- Build and run the actual app; `APP_ENV=local pnpm build`, then
  `node scripts/verify-readiness-outage.mjs` runs a loopback DB outage.
  It asserts real proxy and complete header/form/footer render, exact
  HTTP 200 for repeated cookie-free and cookie-bearing probes, zero DB
  connections, and HTTP 503 plus a connection attempt for readiness.
  **Evidence (2026-12-02):** combined #318/#319 integration `04631794`
  passed the no-DB build, build check and this outage smoke on the laptop.
- At cutover, send a harmless synthetic browser error (same-origin
  tunnel), caught server error, and Worker error with fake contacts.
  Confirm each reaches the intended EU project, with no personal data,
  tokens or provider payload. Verify production invalid/missing app DSN
  still fails configuration; a collector outage does not affect a test
  signup or donation. Confirm Sentry receives no traces or recordings.
- On an isolated test monitor/deployment simulate 503 then recovery;
  confirm owner receives and acknowledges both emails. Confirm an
  exhausted Delivery produces a scrubbed Worker alert; skip one nightly
  run and confirm missed-start alert; fail one durable nightly job and
  confirm failure alert, then verify the next successful run recovers.
  Never break the live service, payment, or actual signup to test alerts.
- Watch Neon activity in a quiet isolated deployment while the uptime
  monitor runs; verify compute goes idle. `/verify` means availability,
  not DB readiness; confirm the existing candidate/live deploy smoke
  checks still run `/api/health`. Verify no visitor-statistics script,
  request or cookie remains and normal donation/registration business
  reports remain available.
- After a successful coordinated cutover only, retire VPS GlitchTip,
  Umami, `errors.` and `stats.` DNS. No Vercel Web Analytics, Umami Cloud
  or paid monitor.
