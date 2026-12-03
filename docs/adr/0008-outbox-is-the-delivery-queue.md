---
Status: accepted
---

# The outbox is the delivery queue; Vercel wakes the Worker

A use case saves its domain event in the transaction that saves its change,
as one outbox row per handler. The relay claims due deliveries with a lease,
runs their handlers, and settles or retries them. Retrying is driven by the
injected clock, including in Seam 1 tests and manual development drains.

The original decision kept deliveries out of pg-boss (its database `now()`
would require a second retry implementation for fake-clock tests; its failed
jobs were also in a schema the app's DML-only role could not read). pg-boss
previously registered recurring scheduled jobs; the always-on Worker polled
the database every five seconds. That arrangement keeps Neon awake.

## Scheduling revision (#304, #317)

- The outbox remains the durable source of truth. A commit records work in
  the same transaction as the business change; only after commit, the app
  registers an after-response Vercel Queue signal. A failed signal cannot
  undo a saved donation or account.
- Signals carry only wake-up identifiers and times. A private Vercel Queue
  callback, with a separate pooled `foa_worker` connection, claims a bounded
  number of due default-lane deliveries. It acknowledges only after finding
  and signalling the next outstanding time. The SDK's message lease is
  distinct from the Outbox lease. Neither an early nor a duplicate signal
  changes the business due time or creates another delivery attempt while a
  claim is active. A crash leaves a claim for recovery after its lease.
- Use delayed Queue signals (up to six days, leaving one day of retention
  for redelivery) and one-minute-jitter, UTC-minute-bucketed Vercel Schedules
  for longer waits. Long wakes target the Queue and recheck the actual time;
  stale signals are harmless. Do not make a time bucket a direct message
  idempotency key: a second commit might occur after the first wake is acked.
- Ordinary Vercel Queue sends are pinned to their publishing deployment.
  Keep compatible deployments for queued-message retention; verify promotion,
  rollback and isolation in a disposable project. Deleting a deployment may
  lose its work signals, so the next drain or nightly recovery must find
  pending deliveries rather than trusting the existence of a signal. Dynamic
  schedules follow the current deployment of their environment.
- One static schedule, at 03:30 Asia/Kolkata each night, starts the durable
  scheduled jobs and repairs lost signals, including for future work and
  expired claims. Each routine job is checkpointed in bounded steps, with
  independent retry budgets. Off-site copy and essay-PDF backfill remain
  disabled. Reminder/date changes emit work immediately instead of waiting
  for routine maintenance. No production poll, preview discovery or worker
  heartbeat writes; retain the in-process relay for local development and CI.

## Pilot file queues (#349)

The Default, Scan and Media lanes have separate private Queue triggers and
concurrency. Scan and Media callbacks claim only one Delivery at a time,
with the same limited Worker database login and a hard function deadline
shorter than the lease. A commit signals the earliest due time in each
affected lane; a Drain queries its own remaining work and signals other
lanes its committed handlers emitted into. The same nightly repair checks
every enabled lane. Missing storage/processing capabilities leave affected
file Deliveries pending, without spending retries or repeatedly waking.
The Queue is still not the durable delivery source.

## Consequences

- Later tickets code against `emit(tx, clock, event, { availableAt? })`
  for work that follows a change, not a Queue SDK or `JobQueue` port.
- FOA creates accounts itself, so the sign-up event shares the account's
  transaction: Better Auth's after-create hooks run only after its own write
  commits, and its sign-up path is switched off. Sign-in codes are sent
  during the request. Confirmation of payment, receipt and its follow-up
  deliveries still commit together.
- Delivery remains **at least once**. An email/SMS provider may accept a
  message and then the Worker may crash before settlement; the next attempt
  can send that notification again. An expired claim may also finish late.
  Handlers must be safe to repeat; idempotent ledger/posting effects stay
  durable in the database, not dependent on provider queue deduplication.
- Vercel's private triggers, Schedules availability and one-minute timing,
  missed occurrences, deployment changes, and Neon idle behaviour need
  disposable hosted verification before cutover. Local/CI tests never
  implicitly send production signals.
