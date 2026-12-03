---
Status: accepted
---

# CI runs the E2E journeys on `next start`; production deploys are prebuilt

Vercel builds nothing automatically. Git deployments are off (`vercel.json`
`git.deploymentEnabled: false`, plus the project's `createDeployments:
disabled`), so there are no automatic previews and no staging environment on
Vercel. GitHub Actions does all the checking: `.github/workflows/ci.yml` runs
lint, typecheck, format, Vitest, a test-integrity scan, a build with no
database, the migration checks, and the Playwright journeys with axe against
`next start` and a Postgres service on the runner (`APP_ENV=local`, the capture
mailbox on a per-run token, every provider on its fake or capture adapter).
Every job feeds one required check, "CI gate". Production deploys come only
from `.github/workflows/deploy-production.yml`: `vercel build --prod` on the
runner (with no database), then the migrations in their own step, then
`vercel deploy --prebuilt --skip-domain`, a smoke check of the unaliased URL,
and `vercel promote`. We chose this over E2E against each PR's Vercel preview
(the old `e2e.yml`) because every preview build spends Vercel build minutes
and a deployment from the plan's small budget, needs its own database, and
makes CI wait on Vercel. A runner-local server gives the same journeys at no
Vercel cost, with no bypass secret.

## Update, 2026-12-02 (#322, spec #315)

Production moved from the VPS database to Neon, and the decision holds with
these changes:

- **Production only.** No hosted staging and no previews (#305). The earlier
  allowance for a manually uploaded, protected review preview with its own
  non-production database is withdrawn: its machinery (preview databases,
  their sweeper and file purge, `APP_ENV=preview` and `staging`) was removed.
  If an online review site is ever needed, it is a new decision with its own
  synthetic database, credentials and storage.
- **The build needs no database.** `vercel-build` is `next build` and the
  build checks; it neither migrates nor seeds, and production is never seeded.
- **Migrations run in their own steps**, after the build and the proxy
  output check and before the upload: `pnpm db:migrate` as `foa_migrator` over
  Neon's direct endpoint, then the exact applied-count check. Only those two
  steps receive the GitHub environment secret `PROD_DIRECT_URL`; the workflow
  fails if Vercel's Production environment holds `DIRECT_URL` or
  `PROD_DIRECT_URL`, so the runtime never has a migration credential. The
  website and Worker use the pooled `foa_app` and `foa_worker` logins.
- **CI stays independent**: its own disposable Postgres and invented data. The
  guardian-launch-pause journeys run against a second loopback server with
  `APP_ENV=ci`, a never-hosted production-shaped mode that replaced
  `APP_ENV=staging`.
- The candidate is smoked on its unaliased, protected URL (`/`, the
  `/api/health` readiness check and an exact 200 from `/verify`) before
  promotion. Routine uptime probes only `/verify`, which never queries
  Postgres (#312). Functions run in `sin1`, next to Neon in Singapore (#307).

## Pilot rehearsal exception (#415)

The owner can manually deploy one protected Preview in a separate Vercel
project for [the pilot rehearsal](../pilot-rehearsal.md). It uses an empty
Neon database, WorkOS staging and rehearsal-only provider credentials.
The same runbook covers private media checks, owner approval and verified
teardown under #433. Normal CI stays on loopback. The production project retains its main-only
prebuilt deploy and has no permanent staging environment.

## Considered Options

- E2E on per-PR Vercel previews, triggered by `repository_dispatch`: rejected,
  as above.
- A staging environment on Vercel: rejected for the same cost, and because
  `next start` with `APP_ENV=local` (and `APP_ENV=ci` for the launch pauses)
  already exercises the production build.
- Git-triggered production builds on Vercel: rejected. A prebuilt deploy
  costs no build minutes, runs only commits already on main, and lets the
  workflow check migrations and smoke the deployment before it takes the
  domains.

## Consequences

- `deploy-production.yml` refuses a commit that isn't on main, records it in
  the deployment's `githubCommitSha` meta, and fails if the applied migrations
  don't match the journal.
- The journeys must pass against a local build. What only production shows
  (robots, the sitemap link, www → apex, no sample content) is checked by the
  read-only `prod-smoke` Playwright project, run by hand through `e2e.yml`
  against the live site.
- To fit GitHub's concurrent-job limit, E2E and the real-Postgres suite run on
  main, by hand, and on PRs from `revert/` branches or labelled
  `full-ci`. "CI gate" accepts them as skipped only on other PRs.
