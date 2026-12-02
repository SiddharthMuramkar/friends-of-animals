# Neon rehearsal (#316)

**2 December 2026 — synthetic data only.** Two disposable, independent
Launch organization projects, Postgres 18, Singapore, 0.25–1 CU;
idle suspend left at the plan's five-minute default. The first project
used its default 24-hour history; seven days and usage emails must be
configured on the production project at cutover (#323).

- The bootstrap uses Neon's project owner, which can create roles
  and databases but is not an actual PostgreSQL superuser. Neon refused a precomputed SCRAM verifier
  and refused resetting a SQL-created role with no password. Initialize
  with an unused random credential and reset through Neon's password
  API or Console before use. The final credentials never entered SQL;
  the three SQL-created roles remained plain after the resets. The final
  implementation was run from scratch on the second independent
  project, followed by all 170 migrations and all 33 verifier checks.
  A bootstrap rerun after migrations preserved those checks, including
  narrowed worker-only retention grants and the original role logins.
- Production-mode migration: 170 of 170 journal entries. Production
  seed exited without inserting anything; zero user rows.
- The verifier passed all 33 checks. App and Worker used distinct logins on the
  TLS-verified pooled endpoint, migrator the TLS-verified direct
  endpoint. ICU en-US sorted `anil < Asha < Ben < émile < esha < Zoe`;
  explicit C order and `pg_trgm` intact. All configured role timeouts,
  migration advisory lock, role memberships, table grants and four
  audit/consent triggers matched.
- A pooled App transaction inserted and read a synthetic donation,
  then rolled it back. App was refused a schema alteration,
  retention DELETE, audit mutation and consent deletion. Worker
  deleted a synthetic contact message and was refused a protected
  contact-note DELETE and consent deletion. No payment providers or
  real accounts were contacted.
- At 10:46:25.736 UTC, a synthetic contact message existed; after
  that timestamp the Worker deleted it. A new historical branch
  at that point restored its exact subject, email and message;
  an independent parent connection confirmed the row was absent.
  The branch preserved all three restricted roles' attributes.
- A separate historical branch taken **before the original SQL role
  bootstrap** unexpectedly re-created the three roles with Neon
  admin membership and attributes. The bootstrap rejected them
  rather than silently adopting them. Never restore to a point before
  initialization, and verify grants independently on any recovery
  branch before use. No production branch was involved.
- Both disposable projects (including the historical branches), the
  local throwaway database container and temporary credential files
  were removed. An independent project listing returned neither
  disposable project.

Local PostgreSQL 18.7, CI-style: `pnpm test:pg` on a freshly
migrated disposable database passed 53 files, 91 tests (including
all 8 bootstrap tests). An earlier run passed 90/91; the
unrelated historical refund race passed on an isolated fresh
database and the full fresh rerun.

See the README recovery procedure for repeating this drill quarterly
on disposable resources and reapplying the erasure ledger after a
real recovery.
