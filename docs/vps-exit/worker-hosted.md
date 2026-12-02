# Hosted Worker checks (#317)

**2 December 2026, synthetic data only.** These are the hosted checks that
#317 left as a to-do ("Before enabling in a disposable hosted project" in
the README's [Worker jobs and schedules](../../README.md#worker-jobs-and-schedules)).
They ran during the #315 review on a throwaway project. Where they are
written below, times are UTC.

## Setup

- **Neon.** Project `foa-spec315-review-worker` (`aged-heart-22533464`) in
  the Launch organization: AWS Singapore, Postgres 18, 0.25–1 CU, suspend
  after 5 minutes. Bootstrapped as production would be: `pnpm db:bootstrap`
  as `neondb_owner`, the three role passwords reset through the Neon API,
  `APP_ENV=production pnpm db:migrate` (171 migrations), then
  `pnpm db:verify`, which passed all 33 checks, including both
  `transaction_timeout` limits.
- **Vercel.** Project `foa-spec315-review-worker` (`prj_by7X6z3YIsbJp48j7AfPmbDq7DZm`,
  team `acme-ef4b`, Pro). Built with `vercel build --prod`, then deployed
  with `vercel deploy --prebuilt --prod`, as the deploy workflow does.
  `APP_ENV=production`, `DATABASE_URL` as `foa_app` and
  `WORKER_DATABASE_URL` as `foa_worker` (both pooled, `verify-full`),
  fresh random auth and field keys, and a non-routable
  `NEXT_PUBLIC_SENTRY_DSN`. No SES, MSG91, Razorpay, R2 or Worker
  `SENTRY_DSN`. No custom domain.
- **Schedule.** For this build only, the static `nightly-repair` schedule's
  cron was `*/15 * * * *` instead of `30 3 * * *` (the same name, topic,
  `Asia/Kolkata` and 1-minute jitter), so a run fired within minutes. The
  handler maps any occurrence to the day's 03:30 IST slot, so only the first
  successful fire starts a run.
- **Test rows.** Synthetic Outbox rows were inserted as `foa_migrator`: a
  `nightly.privacy_overdue` step (a no-op on an empty database), with a
  set `available_at`, or with `locked_until` for an abandoned claim.
  Nothing personal was inserted.

## Results

| Check                                              | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Queues and Schedules beta access                   | **Pass.** The deployment with both `queue/v2beta` triggers and the static schedule was accepted. `vercel schedules inspect nightly-repair` showed it `active`, `source: static`, target queue `foa-nightly`, jitter 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Private trigger rejects public HTTP                | **Pass.** `POST` and `GET` to `/api/queues/outbox` and `/api/queues/nightly` on the production alias answered 404 from the platform: `x-matched-path: /404`, served from cache, with no function invocation in the logs. On the protected deployment URL they answered 401 (POST) and 302 (GET), from Deployment Protection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A schedule fire                                    | **Failed at first: a bug, now fixed.** The 16:30:47 fire reached the current deployment's `/api/queues/nightly`, which threw `ReferenceError: Cannot access 'f' before initialization` while the module loaded. The cause was an import cycle: the Outbox barrel re-exported `SCHEDULES`, which reads each module's schedule definition, and those modules import the barrel. The same failure happens on `f51a342e` (`next start`, `POST /api/queues/nightly` answers 500). The fix (`70a1c752`) stops the re-export; that route then answers 404 locally. The 16:45:42 fire on the fixed deployment **succeeded**: the nightly callback was handled at 16:45:44, `nightly.started` was recorded, and the seven job steps and their successors (40 Deliveries) were dispatched by 16:45:50 through six Outbox callbacks. |
| Candidate gets no Schedule run                     | **Pass.** A second deployment made with `--prod --skip-domain` (`dpl_7EWHk4EuekKg5tD6wMqjioDJn9e8`) existed through the 16:30 fire and its retries. Every nightly invocation went to the current deployment (`dpl_EtaZR22AKQf7NipCWQPtGmK1b79b`); the candidate had none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Queue messages stay with their deployment          | **Observed.** After a newer deployment was promoted at 16:39:36, the failing 16:30 message kept being retried on the old deployment every 60 s (16:39:53, 16:40:53, … 16:46:53). It never moved to the new one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Delayed wake ("reminders start within one minute") | **Pass.** A Delivery due at 16:50:00 was dispatched at 16:50:01.7, from the delayed Queue message the 16:45 Drain had sent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Lease expiry                                       | **Pass.** A Delivery with an abandoned claim (`attempts` 1, `locked_until` 16:53:00, already due) was skipped by the 16:45 and 16:50 Drains. It was reclaimed as attempt 2 and dispatched at 16:53:01.7.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| One-time future wake (code path)                   | **Pass.** With a Delivery due on 10 December at 16:24:14 (8 days, past the 6-day Queue delay limit), the 16:53 Drain created the dynamic schedule `foa-outbox/wake-202612101624`: `single` at `2026-12-10T16:24:00`, UTC, jitter 1, target `foa-outbox`, `active`. The deployment's OIDC credentials were enough for `Schedules.create`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| One-time wake delivery                             | **Pass.** A one-time schedule shaped as the code makes it (`foa-outbox/wake-202612021700`, `single` at 17:00 UTC, jitter 1, payload `{kind: "wake", dueAt}`) fired at 17:00:23. Its callback dispatched a Delivery due at 17:00:00 at 17:00:24.2, with no other signal. When that Drain re-signalled the 8-day Delivery, it found the existing `wake-202612101624` and accepted it: the "already exists" path.                                                                                                                                                                                                                                                                                                                                                                                                            |
| Neon idle after jobs                               | **Pass.** The last jobs ran at 17:00:24 (the one-time wake) and 17:00:46 (a replayed nightly fire, which found the day's run already started and started nothing; the static schedule was then disabled). Neon's control plane reported the compute `idle`, `suspended_at` 17:06:01, after the 5-minute timeout. This was read with the API and opened no connection. The old deployment's failing retries every minute never reached the database.                                                                                                                                                                                                                                                                                                                                                                       |

## Not run here

- The real `30 3 * * *` occurrence, and Sentry's `foa-nightly` cron and
  error alerts: no Sentry project exists on this host. Covered by the
  owner's checks at cutover (#323,
  [sentry-monitoring.md](sentry-monitoring.md) "Verification").
- Provider failures with real SES or MSG91, and a payment or receipt
  under a failing follow-up, are covered by Seam 1 tests only. No provider
  was configured, by design.
- Duplicate and concurrent wakes are covered by Seam 1 tests
  (`consumer.test.ts`, `wake.pg.test.ts`). They were not forced on the
  hosted queue.
- Rollback to a deployment without the static schedule.

## Lessons for go-live (#323)

- A deployment whose Queue callbacks fail keeps being retried after
  promotion, until its messages expire (24 hours by default for Schedule
  messages). Promoting or rolling back doesn't stop it; deleting the
  deployment does
  ([Queues concepts](https://vercel.com/docs/queues/concepts#stopping-deliveries-to-a-deployment)).
  The CLI now asks a person to confirm a deployment deletion
  (`vercel remove … --confirm-name …`; `--yes` is not enough), so the owner
  does that step.
- Delayed wakes stay with the deployment that published them. Keep
  production deployments for 7 days after a newer one is promoted, or rely
  on the nightly run, which recovers lost signals, to repair them.
