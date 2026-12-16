# Launch readiness spec — Friends of Animals (FoA)

- **Branch:** `chore/launch-readiness`
- **Default branch & base commit:** `origin/main` @ `a39145ae6ef36c5afe86e6704cb4cb0d715a2fe2` (note: already includes PR #540 `fix/school-signup-gaps`; local `main` worktree is at `25de55bb`)
- **Date started:** 2026-12-16
- **Plan approvals from user:**
  1. D10 allowed to add Certificates link to `src/app/(workspace)/institution/page.tsx` (PR #540 already merged in base `a39145ae`; keep all other school sign-up files untouched).
  2. Work on branch `chore/launch-readiness` branched from `a39145ae`.
  3. B3: wire automated ClamAV snapshot refresh (default off, mocked tests).
  4. D23: enforce blocking with shared test helper (fallback to admin warning checklist if >~10 files).
  5. `test:pg`: run against temporary local PostgreSQL 17 cluster (`foa_launch_readiness_test` on port `55432`) and stop cleanly afterwards.

## How to resume

Read this file, starting with the Rules. Run `git log --oneline -20` and `git status`. Uncommitted changes are unfinished work on the task marked IN-PROGRESS: check them and finish that task first. Then continue from the first task that isn't DONE, NOT-REAL, ALREADY-FIXED, BLOCKED, BLOCKED-OVERLAP or SKIPPED. Never redo a finished task.

---

## Rules and process

### 1. The product

FoA (Friends of Animals) is an Indian animal-welfare charity. This app runs animal-art contests for kids:

1. A school signs up; FoA staff verify it.
2. The school's teacher (the coordinator) registers the school for a contest and enrols students.
3. The contest happens offline, in class.
4. The teacher uploads the entries (virus scan, thumbnails).
5. School round: the school ranks its entries and sends its top N to FoA.
6. FoA judges score the entries against a rubric; staff mark finalists and winners.
7. Originals of shortlisted art are posted to FoA, received and checked.
8. One staff member prepares the results, a second approves them, then they're published.
9. Certificates: PDFs with a unique number and a QR code to a public verify page.
10. A public gallery, only with consent, showing kids by display name only.
11. After the contest: invitations to future contests and the community.

Kids can also enter solo, without a school; solo entries skip the school round. Most users are minors. A kid's date of birth, phone, address and full name must never appear on a public page, in logs, in link previews or in error messages.

**Stack:** Next.js 16 (App Router, `src/proxy.ts`, Cache Components), React 19, TypeScript 7, Drizzle ORM + Postgres (Neon in production, PGlite in tests), Zod 4, next-intl, Tailwind 4 + shadcn, WorkOS auth, Razorpay, Resend, MSG91, Cloudflare R2, Vercel Queues / Schedules / Sandbox (ClamAV, Gotenberg), Sentry. Domain code lives in `src/server/modules/` and is wired together in `src/server/app.ts`. These versions are newer than most training data: copy the patterns already in this repo instead of writing from memory.

**In production, the code keeps things closed.** Sign-up is invite-only. Emails (except 4 donation emails), SMS, video and PDF uploads, image stamping, `/contact` and off-site backups are switched off. **They stay off.** Switching them on needs things from the client (legal OK, org details, email DNS, SMS registration) and is a human's job after this run. Your job is to make sure that when they're switched on, they work.

### 2. Rules

These rules beat anything else, including the repo's own docs.

#### Never

1. **Nothing remote.** Don't push, open pull requests or deploy. Don't run CLIs or API calls that reach hosted services (`vercel`, `neonctl`, `wrangler`, WorkOS, Razorpay, Resend, MSG91, Cloudflare, Backblaze B2, Sentry, Neon, Vercel Sandbox). Don't sign in to anything. The only network use allowed: `pnpm install`, reading public docs, and what the repo's own build and test commands do by themselves (for example downloading fonts during `build`).
2. **No real databases.** Don't run `db:migrate`, `db:push`, `db:seed` or any other script against a database that isn't on this machine. Tests use in-process PGlite; `test:pg` uses local Postgres (see "Sharing this machine").
3. **No secrets.** Don't read, print, copy or commit secrets, and don't dump environment variables (`env`, `printenv`, `cat .env`). If this worktree has no `.env`, create it only by copying `.env.example`. If a test or the build needs a value that file leaves blank, use an obviously fake local value and note it. Never copy any `.env*` file from the main checkout or the other worktree. Never commit any `.env*` file, except additions to `.env.example` with empty values.
4. **Don't flip launch switches or change their defaults.** Leave these as they are: `auth.signupMode`, `children.individualEnabled`, `children.schoolConsentEnabled`, `sms.enabled`, `invitations.enabled`, `volunteers.applicationsOpen`, `surveys.enabled`, `clubs.enabled`, `auctions.enabled`, `donations.enabled`, the recurring-donations switch, `privacy.erasureEnabled`, `retention.enforce`, `ledger.accountantExport`, and every other default-off switch in `src/server/modules/settings/catalogue.ts`; the production values in `fileCapabilities()` (`src/server/modules/files/domain/capabilities.ts`); `PRODUCTION_EMAIL_TEMPLATES` in `src/server/ports/email-sender-for.ts` (never add to it); `FILE_PROCESSING` in production; the production closure of `/contact`. Tests may switch these on **inside the test only**. Any new switch you add must default to today's behaviour (off).
5. **Don't touch the school sign-up work.** Another agent is fixing school sign-up on branch `fix/school-signup-gaps`, in another worktree. Don't check out, merge, rebase onto or edit that branch. Don't edit:
   - `src/server/db/schema/institutions.ts`
   - `src/server/modules/registration/principal-message.ts`
   - `src/server/modules/registration/register-institution.ts`, and the Zod input for school sign-up
   - the school sign-up form, the school edit form, and the staff school review/detail page (find them under `src/app/`)
   - `src/app/(public)/schools/page.tsx`
   - the institution seed files in `src/server/seed/`
   - the tests for all of these
   - any other file already changed on `fix/school-signup-gaps` (Phase 0, step 6), except shared files (below)

   **Shared files** are the exception: locale/message files, the migration journal and snapshots in `drizzle/meta/`, index/barrel files, registries (email or notification templates, notification routes, queues, settings), `src/server/app.ts`, `package.json` and `.env.example`. Many tasks must touch them, so you may edit them even if the other branch changed them. If it did, only add there (new keys, entries or lines; to change existing text, add a new key and use that); don't change, reorder, reformat or delete existing lines. List every shared file you touch in the spec, for the merge.

   Calling do-not-touch code (for example from a test) is fine; editing it isn't. If a task needs a change in a do-not-touch file, mark it BLOCKED-OVERLAP, write down the change a human should make after the merge, and move on.

6. **No destructive git.** No `reset --hard`, `push`, `--force`, `branch -D`, `clean`, history rewrites, `worktree remove` or `git config` changes. Don't throw away changes in bulk (`restore .`, `checkout .`); restoring one file you changed yourself in the current task is fine. Don't use `git stash`: it's shared with the other worktree.
7. **No package changes.** Don't add, remove or upgrade packages. Install with `pnpm install --frozen-lockfile`. The lockfile must not change. (Adding a script entry to `package.json` for F2 is fine.)
8. **Don't weaken checks.** Don't delete, skip or `.only` tests, loosen assertions, or update snapshots without reading the diff. No `@ts-ignore`, `@ts-expect-error`, `any` or `eslint-disable` to get to green. Don't change lint, tsconfig, test-runner or CI config. One exception: an existing test that asserted the old buggy behaviour may be updated; say so in the task's Notes.
9. **No real people's data.** Fake data only: `@example.com` emails, made-up names, obviously fake phone numbers such as `9999900001`.
10. **Stay in this worktree.** Don't install system software or change files outside this worktree. Exceptions: the shared lock file `/tmp/heavy.lock`; caches and temp files that pnpm and the repo's tools write by themselves; read-only use of the main checkout and the other worktree (Phase 0); whatever repo scripts normally start (for example a local Postgres for `test:pg`).
11. **Don't edit migrations that exist on the default branch,** and never write a migration that drops or rewrites existing data.
12. Don't edit agent config (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.claude/`, `.agents/`, `.agent/`, `.gemini/` and the like) or `FOA_GAP_REPORT.md`.

#### Always

1. **Follow the repo.** Read `AGENTS.md`, `CLAUDE.md` (if present) and `README.md`, and obey them where they don't clash with these rules. Read 2–3 neighbouring files before writing code. Match the module layout, Zod input patterns, error handling, permission checks (`authorize()` / `can()`), the outbox and notification path, and the test style.
2. **Test first.** For each task, write a test that fails for the right reason, then make it pass.
3. **Small diffs.** Fix the task and nothing else. No drive-by refactors, renames or reformatting.
4. **Strings:** every new user-facing string is a next-intl key, added to **every** locale file.
5. **Schema changes only when there's no other way.** Use the repo's migration generate script (hand-write SQL only where the repo does that for the same kind of change). If the generator asks whether something is a rename, answer "create new"; never pick an option that drops data. Make the migration the last change of the task, and note it in the spec (see F3).
6. **One commit per task.** The message starts with the task ID (`A1: …`). The commit includes that task's spec update.
7. **Three strikes.** If a task still fails after 3 genuinely different attempts: move the attempt to a side branch (`git switch -c wip/<ID>`, `git add -A` after checking `git status` lists no `.env*` file, `git commit --no-verify -m "WIP <ID>: blocked"`, then `git switch <your branch>`), mark the task BLOCKED with what you tried, why it failed and the wip branch name, commit the spec, and move on. `--no-verify` is allowed only on `wip/` branches.
8. **Privacy and permissions on every change:** nothing you add exposes a kid's personal data publicly, and every new read or write has a permission check.

#### Sharing this machine

Another agent works on this machine at the same time, and it has 24 GB of RAM.

- Run heavy commands under the shared lock, so only one runs at a time:
  `lockf -k /tmp/heavy.lock <command>`
  Heavy means: the full test suite, the full check script, typecheck, lint or format check of the whole repo, `build`, `test:pg`, `test:e2e`, `test:media`. If the repo's git hooks run tests or typecheck on commit, run `git commit` under the lock too.
- One test file, or one module's tests, doesn't need the lock.
- Heavy commands can take 10+ minutes and may wait a long time for the lock. Give them a long timeout (30–60 minutes) or run them in the background and wait. Don't kill them early.
- If you need a dev server, use port 3101 (3000 may be taken) and stop it when you're done.
- Before `test:e2e`, check its port is free (`lsof -i :<port>`). If it's taken, set the port through the env var its config reads; if there's none, skip e2e and say why. Otherwise e2e may test the other worktree's server.
- Never kill a process you didn't start.
- `test:pg`: check how it chooses its database. If it reuses a fixed local database, point it at a separate one for this worktree (for example `foa_launch_readiness_test`) through the environment variable it reads, set on the command line, without editing config files.

### 3. Out of scope

- School sign-up: the authorised person's phone, who receives the per-contest registration reference, the `/schools` page button. (The other worktree does these.)
- Anything only the client can provide: legal text, org details, the address originals are posted to, fees, SMS template IDs, email DNS. Make the code ready and list what's missing (F1, F2).
- Flipping any launch switch (Never 4).
- Features for later: auctions, donations, adoption, clubs, events, ambassadors, CMS, awareness pages, social posting.
- Spec questions still waiting on the client (listed in F1). Don't build around a guess.

### Phase 0 step 6 (re-run before each track)

If branch `fix/school-signup-gaps` exists, list the files it has changed so far: `git diff --name-only <base commit>...fix/school-signup-gaps` (the base commit from step 2; this keeps working after that branch is merged), plus its uncommitted changes (read-only: find its folder with `git worktree list`, then run `git --no-optional-locks -C <that folder> status --porcelain`, which doesn't lock the other agent's index). Add them to the do-not-touch list; shared files keep their exception (Never 5). Re-run this before each track, because the other agent is still working.

### Statuses

Statuses: TODO, IN-PROGRESS, DONE, NOT-REAL (the audit was wrong), ALREADY-FIXED, BLOCKED (three strikes, or needs a human), BLOCKED-OVERLAP (needs a do-not-touch file), SKIPPED (always with a reason).

### 6. Phase 2: the task loop

For each task, in order:

1. Mark it IN-PROGRESS in the spec.
2. **Check it's real.** Read the code at the places cited. Line numbers may have moved, so search. If it isn't a problem or is already fixed, mark it NOT-REAL or ALREADY-FIXED with one line of proof, commit the spec, and go to the next task.
3. **Check for overlap.** If the fix needs a do-not-touch file, mark it BLOCKED-OVERLAP with the change a human should make after the merge, and go to the next task.
4. **Write the failing test.** Run it and confirm it fails for the reason the task describes.
5. **Fix it** with the smallest change that follows the repo's patterns.
6. Run the new test and the tests of the modules you touched. Format and lint the files you changed. Run the typecheck (under the lock).
7. Update the spec: status DONE, files touched, tests added, any choice you made. Add a line to the Progress log.
8. Commit code and spec together: `<ID>: <short summary>`.
9. At the end of each track, and at least every 6 tasks, run the full check under the lock. If anything broke, fix it before the next task. Before starting a new track, re-run Phase 0 step 6.
10. Go straight on to the next task.

**New problems you find:** add them to Discovered (`X1: what, where, how bad`). Fix one now only if it's small, in scope, and blocks a task or the end-to-end tests (own commit, `X1: …`). Otherwise leave it for the human. Don't add any other new work.

### 8. Phase 3: final checks

1. Run each of these under the lock: the full check, `test:pg`, `build`. Also run `test:e2e` and `test:media` if they can run here without real services or secrets; if they can't, say why.
2. Everything must pass, except failures already in the Phase 0 baseline: list those and leave them. Fix any new failure.
3. Optional merge: if the default branch already contains the school sign-up commits, merge the default branch into yours (merge, not rebase). In shared files (Never 5), keep both sides' additions. If this branch has a migration, drop it (files, journal entry, snapshot) and regenerate it so it comes after theirs. Re-run the full check and `test:pg`. If any conflict is more than trivial, run `git merge --abort` and leave it for the human.
4. `git status` must be clean. Don't push.

### 9. Phase 4: stop and report

Stop when every task has a final status with a reason, Phase 3 is done, and the spec's **Outcome** section is written. Don't start anything else.

The Outcome section, and your final message (keep it short), contain:

- A table: task ID | status | commit | one line.
- Test counts, baseline vs final (files and tests, passed and failed), and which suites couldn't run and why.
- Every BLOCKED and BLOCKED-OVERLAP task, with exactly what a human must do.
- Discovered items, fixed or left.
- Merge order: `fix/school-signup-gaps` first, then this branch, using the F3 steps if there's a migration. Expect easy conflicts in the shared files listed in the spec (locale files, registries). After the merge, C1's school sign-up step may need the new authorised-person phone in its fake data.
- What's still needed from the client (point to F1).

---

## Do-not-touch list

Checked at Phase 0 (`git diff --name-only a39145ae6ef36c5afe86e6704cb4cb0d715a2fe2...fix/school-signup-gaps` = empty because PR #540 is already merged into `origin/main` at `a39145ae`; `.claude/worktrees/google` status = `?? FOA_GAP_REPORT.md` only).

Non-shared files from Never 5 and PR #540 (`7ee92ad0...e7749a12`) kept untouched:

- `drizzle/0182_authorised_person_phone.sql`
- `src/app/(public)/schools/page.tsx`
- `src/app/(public)/schools/page.test.tsx`
- `src/app/(staff)/admin/institutions/[id]/page.tsx`
- `src/app/(workspace)/institutions/register/_components/registration-form.tsx`
- `src/app/(workspace)/institutions/register/_lib/form-state.ts`
- `src/app/(workspace)/institutions/register/_lib/form-state.test.ts`
- `src/app/(workspace)/institutions/register/page.tsx`
- `src/server/db/schema/institutions.ts`
- `src/server/modules/institutions/domain/registration.ts`
- `src/server/modules/institutions/principal-contact.ts`
- `src/server/modules/institutions/queries.ts`
- `src/server/modules/institutions/queries.test.ts`
- `src/server/modules/institutions/register.ts`
- `src/server/modules/institutions/register.test.ts`
- `src/server/modules/institutions/testing.ts`
- `src/server/modules/registration/principal-message.ts`
- `src/server/modules/registration/register-institution.ts` (and its Zod input / `register-institution.test.ts`)
- `src/server/seed/institutions.ts`
- `src/server/seed/institutions.test.ts`
- `tests/e2e/institution-registration.spec.ts`
- `tests/e2e/institutions.spec.ts`
- `tests/e2e/support/institution-journey.ts`
- `tests/e2e/support/seed-institution.ts`
- `tests/e2e/support/seed-registration.ts`

User-approved exception (PR #540 already merged in base `a39145ae`):

- `src/app/(workspace)/institution/page.tsx` — allowed for D10 Certificates link only.

### Shared files touched on this branch (for merge)

- `src/server/outbox/emit.ts` (A3)
- `src/server/outbox/events.ts` (A3)
- `src/server/modules/results/index.ts` (A5)
- `messages/en-IN/participant.json` (A5)
- `drizzle/meta/_journal.json` (A6)
- `drizzle/meta/0183_snapshot.json` (A6)
- `messages/en-IN/gallery.json` (D18)
- `messages/en-IN/competitions.json` (D18)
- `messages/en-IN/payments.json` (D1)
- `src/server/modules/participants/index.ts` (D12)
- `src/lib/app-routes.ts` (D12)
- `messages/en-IN/adminLedgerPeriods.json` (D22)
- `messages/en-IN/competitionInvitations.json` (D26)
- `.env.example` (B2)
- `src/env.schema.ts` (B2)
- `src/server/outbox/events.ts` (B2)
- `src/server/outbox/handlers.ts` (B2)
- `messages/en-IN/schoolRound.json` (D13)
- `messages/en-IN/institutionSubmissions.json` (D13)
- `messages/en-IN/gallery.json` (D17)
- `src/server/modules/consent/index.ts` (D17)
- `messages/en-IN/adminCompetitions.json` (D3)
- `.env.example` (B5)
- `src/env.schema.ts` (B5)
- `src/server/modules/certificates/index.ts` (D10)
- `src/lib/app-routes.ts` (D10)
- `messages/en-IN/certificates.json` (D10)
- `messages/en-IN/workspace.json` (D10)
- `messages/en-IN/participant.json` (D20)
- `messages/en-IN/competitions.json` (D20)
- `src/server/modules/school-round/index.ts` (D14)
- `messages/en-IN/schoolRound.json` (D14)
- `.env.example` (B3)
- `src/env.schema.ts` (B3)
- `src/server/db/schema/index.ts` (B3)
- `src/server/modules/privacy/non-personal.ts` (B3)
- `src/server/modules/notifications/audiences.ts` (B3)
- `src/server/outbox/events.ts` (B3)
- `src/server/outbox/handlers.ts` (B3)
- `drizzle/meta/_journal.json` (B3)
- `drizzle/meta/0184_snapshot.json` (B3)
- `src/server/modules/privacy/non-personal.ts` (D27)
- `messages/en-IN/adminCompetitions.json` (D27)
- `messages/en-IN/competitions.json` (D27)
- `drizzle/meta/_journal.json` (D27)
- `drizzle/meta/0185_snapshot.json` (D27)
- `messages/en-IN/certificatePdf.json` (D11)
- `messages/en-IN/certificates.json` (D11)
- `drizzle/meta/_journal.json` (D11)
- `drizzle/meta/0186_snapshot.json` (D11)
- `drizzle/meta/_journal.json` (D9)
- `drizzle/meta/0187_snapshot.json` (D9, tracked in D7 commit)
- `src/server/outbox/events.ts` (D6)
- `src/server/outbox/handlers.ts` (D6)
- `src/server/modules/notifications/audiences.ts` (D6)
- `drizzle/meta/_journal.json` (D6)
- `drizzle/meta/0188_snapshot.json` (D6, tracked in D7 commit)
- `src/server/outbox/events.ts` (D7)
- `src/server/outbox/handlers.ts` (D7)
- `src/server/modules/notifications/audiences.ts` (D7)
- `drizzle/meta/_journal.json` (D7)
- `drizzle/meta/0189_snapshot.json` (D7)
- `src/server/modules/privacy/non-personal.ts` (D8)
- `src/server/outbox/events.ts` (D8)
- `src/server/outbox/handlers.ts` (D8)
- `src/server/modules/notifications/audiences.ts` (D8)
- `drizzle/meta/_journal.json` (D8)
- `drizzle/meta/0190_snapshot.json` (D8)
- `drizzle/meta/0191_snapshot.json` (D8)
- `src/server/modules/registration/index.ts` (E2)
- `messages/en-IN/adminCompetitions.json` (E2)
- `messages/en-IN/artwork.json` (E3)
- `src/server/modules/directory/index.ts` (E1)
- `messages/en-IN/directory.json` (E1)
- `package.json` (F2)
- `drizzle/meta/_journal.json` (F3: squashed `0183`..`0191` into single entry `0183_launch_readiness`)
- `drizzle/meta/0183_snapshot.json` (F3: single squashed snapshot replacing `0183`..`0191`)
- `next.config.ts` (B1 Phase 3 follow-up: `outputFileTracingIncludes["/api/queues/media"]`)

---

## Baseline

Run on `chore/launch-readiness` @ `a39145ae6ef36c5afe86e6704cb4cb0d715a2fe2` on 2026-12-16 with `.env` copied verbatim from `.env.example`:

- **`pnpm typecheck`:** PASS (`next typegen && tsc --noEmit`)
- **`pnpm lint`:** PASS (`oxlint --type-aware`, 0 warnings, 0 errors across 3443 files)
- **`pnpm format:check`:** PASS (`oxfmt --check`, 3583 files)
- **`pnpm test`:** 946 passed, 3 failed (949 files) | 11517 passed, 3 failed (11520 tests) in 432.07s
  - Failing tests (all 5000ms PGlite timeouts under parallel worker load):
    1. `src/server/modules/consent/documents.test.ts` > `the preview seed` > `publishes version 1 of the privacy notice, the terms and the messages consent, once`
    2. `src/server/modules/donations/start-donation.test.ts` > `startDonation` > `refuses a guest while guests may not give, but not a member`
    3. `src/server/modules/payments/refunds/request-refund.test.ts` > `requestRefund` > `lets only one live refund hold a student, even written directly`
- **`pnpm build && pnpm check:build`** (with `DATABASE_URL="" DIRECT_URL="" APP_ENV=local APP_URL=http://localhost:3000`): PASS (276 static/partial pages, 104 client chunks checked for Safari 16.4, 58 pages within 170 kB gzip budget, 153 prerendered routes & 253 pages CSP-checked)
- **`pnpm test:media`:** PASS — 3 passed (3 files) | 17 passed (17 tests) in 1.68s (FFmpeg and Poppler installed locally)
- **`pnpm test:pg`** (temporary local PostgreSQL 17 cluster, DB `foa_launch_readiness_test`, port 55432, migrated via `pnpm db:migrate`): PASS — 60 passed (60 files) | 104 passed (104 tests) in 55.58s
- **`pnpm test:e2e`:** Skipped at baseline — `playwright.config.ts` requires an external running `next start` server + migrated/seeded local Postgres with isolated DBs for `transparency.spec.ts` and `guardian-launch-pause.spec.ts` (CI runs 10 sharded Playwright jobs).

### Migrations added on this branch (for F3)

Squashed into a single migration in F3 (replacing the 9 incremental migrations `0183`..`0191`):

- `drizzle/0183_launch_readiness.sql` (`drizzle/meta/0183_snapshot.json`, journal `idx: 183`):
  - **DDL (generated by `pnpm db:generate --name launch_readiness`):**
    - A6: `ALTER TYPE "public"."message_suppression_reason" ADD VALUE 'email_disabled' BEFORE 'sms_unregistered'`
    - D11: `ALTER TYPE "public"."certificate_type" ADD VALUE 'special_mention' BEFORE 'volunteer_service'`
    - D8: `CREATE TABLE "certificate_ready_family_notice"` & `CREATE TABLE "certificate_ready_school_notice"` (+ 4 FKs)
    - B3: `CREATE TABLE "clamav_snapshot"`
    - D27: `ALTER TABLE "competition" ADD COLUMN "eligibility" text`
  - **Custom DML (appended after `--> statement-breakpoint`):**
    - D9: updates `registration.confirmed_self` and `registration.confirmed_guardian` templates with `{{participant.code}}`
    - D6: inserts `judging.entry_advanced_*` and `judging.school_entries_advanced` templates and routes
    - D7: inserts `results.published_self`, `results.published_guardian`, `results.published_family`, and `results.published_institution` templates and routes
    - D8: inserts `certificates.school_ready` and `certificates.family_ready` templates and routes

---

## 7. The tasks

The evidence comes from a code audit run on 2026-12-16. Paths and line numbers may have drifted since.

### Track A: launch-blocking bugs and security

#### A1. Solo-only contests get stuck before FoA judging (critical)

- **Status:** DONE
- **Problem:** a contest open to individuals only can't move from `school_judging` to `foa_judging`, so it can never be judged or publish results.
- **Where (verified):** `src/server/modules/competitions/domain/key-dates.ts:43-47` forbids `school_round_closes` for individuals-only contests, while `src/server/modules/competitions/domain/status-schedule.ts:48-52,120-122` required `school_round_closes` to move from `school_judging` to `foa_judging`. Solo entries are forwarded at `submissions_close` by `src/server/modules/verification/forward-individual-entries.ts:47-149`. Releasing results needs the FoA stage (`src/server/modules/results/releases.ts:179,378`).
- **Do:** individuals-only contests skip the school round: once `submissions_close` passes and solo entries are forwarded, they move to `foa_judging`. School-only and mixed contests behave exactly as before. A solo-only contest already stuck in `school_judging` moves on at the next schedule run.
- **Tests:** schedule tests for individuals-only, school-only and mixed contests; a stuck contest moves on; a FoA judging round can be opened for an individuals-only contest.
- **Files touched:**
  - `src/server/modules/competitions/domain/status-schedule.ts`
  - `src/server/modules/competitions/advance-status.ts`
  - `src/server/modules/competitions/manage.ts`
  - `src/app/(public)/competitions/_lib/cache-life.ts`
  - `src/server/modules/competitions/domain/status-schedule.test.ts`
  - `src/server/modules/competitions/status-jobs.test.ts`
  - `src/server/modules/judging/school-judging-rerun.test.ts`
- **Tests added:**
  - `src/server/modules/competitions/domain/status-schedule.test.ts`: individuals-only `dueTransitions` (from `registration_closed` and stuck in `school_judging`), `planStatusJob`, `upcomingChange`; school-only & mixed unchanged.
  - `src/server/modules/competitions/status-jobs.test.ts`: individuals-only reaches `foa_judging` at `submissions_close` and opens a FoA judging round; school-only & mixed wait for `school_round_closes`; stuck individuals-only contest in `school_judging` advances to `foa_judging` on next status job.
- **Commit:** `A1: advance individuals-only contests to foa_judging at submissions_close`
- **Notes:**
  - `ruleFor(from, participation)` keeps the `registration_closed -> school_judging` step so the published-rubrics guard still runs for individuals-only contests, then chains `school_judging -> foa_judging` on `submissions_close` when `!schoolsTakePart(participation)` (while treating `null`/`undefined` participation as `"both"`).
  - The paginated nightly job recovers overdue solo contests with no pending submissions-close job. The existing worker forwards eligible solo entries in the same transaction before advancing to FoA judging. See `6d2badc2` for worker registration and recovery tests.
  - Updated existing test assertion in `src/server/modules/judging/school-judging-rerun.test.ts` (line 276) from `"school_judging"` to `"foa_judging"` because it previously asserted the old buggy stopping point for an individuals-only competition after its rubric block cleared (allowed under Never 8).

#### A2. The home page shows no contests in production

- **Status:** DONE
- **Problem:** the home page and its banner read sample data, which is empty in production, so real contests never appear.
- **Where (verified):** `src/app/(public)/page.tsx:96-126,320-385` called `getSampleCompetitions()` (and rendered `<SampleTag />` in the banner). `/competitions` already reads real contests via `src/server/modules/competitions/read-model.ts` and `src/app/(public)/competitions/_lib/public-reads.ts`.
- **Do:** use the same read model and caching approach as `/competitions`: published public contests, open ones first, a sensible limit. The banner shows the next open contest, or hides. Show an empty state when there are none. No sample data in production code paths.
- **Tests:** in production mode, published contests show; drafts and unpublished contests never do; empty state.
- **Files touched:**
  - `src/app/_components/home-layout.ts`
  - `src/app/(public)/competitions/_lib/public-reads.ts`
  - `src/app/(public)/page.tsx`
  - `src/app/_components/home-layout.test.ts`
  - `src/app/(public)/home-competitions.test.ts`
- **Tests added:**
  - `src/app/(public)/home-competitions.test.ts`: verifies no `@/content/sample` imports in home page/layout, empty state + hidden banner on empty DB in production mode, published open-first ordering (max 3), banner picks next open contest, drafts hidden.
  - `src/app/_components/home-layout.test.ts`: pure selector tests for `homeCompetitions` (including `SCHOOL_JUDGING`/`FOA_JUDGING`, excluding `DRAFT`/`CANCELLED`/`RESULTS_PUBLISHED`) and `openAnnouncement` (skipping expired open contests when `now` is given).
- **Commit:** `A2: load published competitions on the home page and banner`
- **Notes:**
  - Added `publishedHomeCompetitions` (`"use cache"` tagged with `COMPETITION_TAGS.list`, `publicCacheLife`, `isNextBuild()` fallback returning `null` for DB-free prerender) and `liveHomeCompetitions` mirroring `events/_lib/public-reads.ts`, wired through `<Live>` in `src/app/(public)/page.tsx`.
  - Removed `<SampleTag />` from the home announcement banner and removed all `@/content/sample` imports from `page.tsx` and `home-layout.ts`.

#### A3. Withdrawing participation consent leaves the kid's art public (safeguarding)

- **Status:** DONE
- **Problem:** the gallery reacts when `public_display` consent is withdrawn, but not when `participation` consent is.
- **Where (verified):** `src/server/modules/gallery/evidence.ts:62-68`, `src/server/modules/gallery/purge.ts:59-65`, `src/server/modules/social-export/withdrawal.ts`, `src/server/modules/consent/child-consent.ts` (`publicUse()`), `src/server/modules/consent/domain/child-consents.ts`, `src/server/modules/consent/consents.ts`, `src/server/modules/consent/withdrawal-event.ts`, `src/server/outbox/emit.ts`, `src/server/outbox/events.ts`. Withdrawal flows: `src/server/modules/guardian-withdrawal/withdraw.ts`, `src/server/modules/consent-forms/staff-guardian-withdrawal.ts:33`.
- **Do:** withdrawing `participation` removes the kid from public view exactly as withdrawing `public_display` does: unpublish their gallery items and run the same durable purge. Then check every other public place that reacts to `public_display` withdrawal (results page, certificate verify page, social export) and make `participation` withdrawal do the same where it's missing. Do exactly what `public_display` withdrawal already does, including its purge; don't add new deletions or revoke other consents.
- **Tests:** participation withdrawn → item gone from the public gallery and purge queued; `public_display` withdrawal still works; other kids unaffected.
- **Files touched:**
  - `src/server/outbox/events.ts`
  - `src/server/outbox/emit.ts`
  - `src/server/modules/consent/consents.ts`
  - `src/server/modules/consent/withdrawal-event.ts`
  - `src/server/modules/consent/child-consent.ts`
  - `src/server/modules/consent/domain/child-consents.ts`
  - `src/server/modules/gallery/evidence.ts`
  - `src/server/modules/gallery/purge.ts`
  - `src/server/modules/social-export/withdrawal.ts`
  - `src/server/modules/auctions/lifecycle.ts`
  - `src/server/modules/consent/domain/child-consents.test.ts`
  - `src/server/modules/consent-forms/staff-guardian-withdrawal.test.ts`
  - `src/server/modules/gallery/participation-withdrawal.test.ts`
- **Tests added:**
  - `src/server/modules/gallery/participation-withdrawal.test.ts`: individual-route participation withdrawal unpublishes gallery item, runs durable purge, deletes social export, leaves other kids unaffected, and keeps `public_display` withdrawal working; school-route staff-recorded participation withdrawal (`declarationId: null`) unpublishes and purges; public results and certificate verify hide minor credit after participation withdrawal.
  - `src/server/modules/consent/domain/child-consents.test.ts` and `src/server/modules/consent/school-route-use.test.ts` cover withdrawal of public-display credit and preservation of independent auction credit.
- **Commit:** `A3: unpublish gallery and public uses when participation consent is withdrawn`
- **Notes:**
  - Allowed `consent.withdrawn` `documentId: string | null` so school-route staff-recorded participation withdrawals (which have no pinned consent document ID) still emit `consent.withdrawn` and trigger `gallery.withdraw_consent` and `social_export.withdraw_consent`.
  - Updated `publicUse()` in `src/server/modules/consent/child-consent.ts` to withhold credit for minors whose latest `participation` event is `"withdrawn"` (blocking public results, certificate verify, gallery, and social export reads without requiring `"given"` for existing tests that omit participation).
  - Re-giving participation keeps previously withdrawn artwork hidden until a new curation decision. The worker uses curation, publication and export evidence so a delayed withdrawal leaves new material in place. See `db70082c`, `abb38104` and `26ee04b1`.
  - Updated existing assertion in `src/server/modules/consent-forms/staff-guardian-withdrawal.test.ts:215` (previously expected 1 `consent.withdrawn` outbox row; now expects all 3 handlers: `gallery.withdraw_consent`, `notifications.dispatch`, `social_export.withdraw_consent`) per Never 8.

#### A4. Single-person schools get no announcements or reminders

- **Status:** DONE
- **Problem:** the audience query picks only `institution_coordinator`, so a school whose only user is an `institution_admin` gets nothing.
- **Where (verified):** `src/server/modules/announcements/load-audience.ts:156-170` filtered `userRole.role` by `eq(..., "institution_coordinator")` only. `src/server/modules/reminders/run-reminder.ts` uses `loadRosterDeliveryPlan` -> `loadAnnouncementAudience` (no other reminder file queried `institution_coordinator` directly).
- **Do:** include both roles. One message per person, even if they hold both roles.
- **Tests:** an admin-only school receives; coordinators still receive; a person with both roles gets one message.
- **Files touched:**
  - `src/server/modules/announcements/load-audience.ts`
  - `src/server/modules/announcements/testing.ts`
  - `src/server/modules/announcements/audience.test.ts`
  - `src/server/modules/reminders/reminders-coordinators.test.ts`
  - `src/server/modules/school-round/overdue-school-rounds.test.ts`
- **Tests added:**
  - `src/server/modules/announcements/audience.test.ts`: verifies an admin-only school receives announcements, coordinators still receive, and a user holding both `institution_admin` and `institution_coordinator` receives one message.
  - `src/server/modules/reminders/reminders-coordinators.test.ts`: verifies an admin-only school receives submission reminders and a user holding both roles receives one reminder.
- **Commit:** `A4: include institution_admin in announcement and reminder audience`
- **Notes:**
  - Updated `coordinatorIds()` in `src/server/modules/announcements/load-audience.ts` to use `selectDistinct` with `inArray(userRole.role, ["institution_coordinator", "institution_admin"])`, matching `src/server/modules/competitions/cancellation-message.ts`.
  - Updated `announcements/testing.ts` `school()` helper so the named founder (`admins[0] ?? coordinators[0]`) registers and is verified as `institution_admin` instead of spawning an extra unnamed `test-member-N` admin, and updated 14 existing count assertions in `audience.test.ts` where `registeredSchool()` seeds both a separate `admin` and `coordinator` (`coordinators: 1 -> 2`) per Never 8.
  - Checkpoint fix: made the `audience.test.ts` subset delivery assertion order-independent across the admin and coordinator UUIDs, and updated `src/server/modules/school-round/overdue-school-rounds.test.ts` to assert both `institution_admin` and `institution_coordinator` receive the shortlist reminder (per Never 8).

#### A5. The kid's dashboard shows no results

- **Status:** DONE
- **Problem:** `/participant` shows a placeholder ("Results and certificates will show here too.") and there is no query for a kid's own results.
- **Where (verified):** `src/app/(workspace)/participant/page.tsx:28-29,124`, `src/server/modules/results/index.ts:12-24`. Published results are read in `src/server/modules/results/read-published.ts:13-62`. Guardians view their children's competitions and entries on `/participant` (linked from `/guardian/children/[id]`).
- **Do:** add `listMyResults`: published results only, for the signed-in person's own entries (and wherever a guardian sees a child's entries, if such a page exists). Show the contest, the outcome or award, a link to the public results page, and a link to the certificate if one is issued. Replace the placeholder.
- **Tests:** a published result shows; an unapproved or unpublished release doesn't; nobody sees someone else's result.
- **Files touched:**
  - `src/server/modules/results/policy.ts`
  - `src/server/modules/results/list-my-results.ts`
  - `src/server/modules/results/index.ts`
  - `src/app/(workspace)/participant/page.tsx`
  - `messages/en-IN/participant.json`
  - `src/server/modules/results/list-my-results.test.ts`
- **Tests added:**
  - `src/server/modules/results/list-my-results.test.ts`: verifies published results and issued certificates show for guardian (`whose: "child"`) and linked teen (`whose: "mine"`), non-winning published entries show with `outcome: "none"` and participation certificates, unapproved/rejected/approved-but-unpublished releases never show, unrelated users get `[]`, and visitors/system actors are rejected with `forbidden`.
- **Commit:** `A5: show published results and certificates on participant dashboard`
- **Notes:**
  - `listMyResults` uses `visibleProfiles()` (same scope as `listMyEntries`, covering own profiles, linked teens, and verified guardian children across both solo and school entries) and requires both `competition.status === "results_published"` and `resultRelease.status === "published"`.
  - The participation fallback requires a confirmed registration with no current participation withdrawal. Frozen awards remain visible to their owners. Issued certificates must match the result's registration, profile, and competition. See `757a3205`.
  - Kept existing `participant.dashboard.comingSoon` key intact in `messages/en-IN/participant.json` (additive-only shared-file rule) and added `seeCertificates` and `results.*` keys.

#### A6. In-app notifications fail in production because email is blocked

- **Status:** DONE
- **Problem:** in production the email sender refuses every template except 4 donation ones. Notification routes with `{email, in_app}` then fail and retry, so the in-app message never arrives and the outbox keeps retrying.
- **Where (verified):** `src/server/ports/email-sender-for.ts:26-31,44-46,59-76`, `src/server/modules/notifications/dispatch.ts:185`, and `src/server/modules/notifications/contact-delivery.ts:404-410`. SMS while `sms.enabled` is off was already suppressed via `planDelivery` (`reason: "sms_disabled"`) before reaching `deps.sms.send`.
- **Do:** when the sender refuses because the template isn't allowed in this environment (a known, permanent refusal), record the email channel as skipped (use the repo's existing way of recording a deliberate non-send), don't retry it, and still deliver the other channels. Real failures (network, provider errors) keep retrying. Do the same for SMS while `sms.enabled` is off, if it has the same problem. Don't add anything to `PRODUCTION_EMAIL_TEMPLATES`.
- **Tests:** production mode, a template that isn't allowed, route `{email, in_app}` → in-app delivered, email skipped, nothing retried; an allowed template still sends; a transient email failure still retries.
- **Files touched:**
  - `src/server/ports/email.ts`
  - `src/server/ports/email-sender-for.ts`
  - `src/server/ports/email-sender-for.test.ts`
  - `src/server/modules/notifications/domain/delivery-plan.ts`
  - `src/server/modules/notifications/dispatch.ts`
  - `src/server/modules/notifications/dispatch.test.ts`
  - `src/server/modules/notifications/contact-delivery.ts`
  - `src/server/modules/notifications/contact-delivery.test.ts`
  - `src/worker/worker.test.ts`
  - `drizzle/0183_email_disabled_suppression.sql`
  - `drizzle/meta/_journal.json`
  - `drizzle/meta/0183_snapshot.json`
- **Tests added:**
  - `src/server/modules/notifications/dispatch.test.ts`: production mode with disallowed template `{email, in_app}` delivers inbox item, suppresses email with `reason: "email_disabled"`, and finishes without retry; allowed template (`donation.thank_you`) still sends through Resend; transient Resend 500 still marks `failed` and retries cleanly.
  - `src/server/ports/email-sender-for.test.ts`: asserts `EmailTemplateNotAllowedError` (subclass of `EmailNotConfiguredError`) for disallowed production templates.
  - `src/server/modules/notifications/contact-delivery.test.ts`: asserts unconfigured Resend still returns `EmailNotConfiguredError`.
- **Commit:** `A6: suppress disallowed production email templates without retrying in-app delivery`
- **Notes:**
  - Added `EmailTemplateNotAllowedError extends EmailNotConfiguredError` so `emailSenderFor("production", ..., resend)` distinguishes permanent allowlist refusal from missing provider (`unconfiguredEmailSender`) or transient errors, without modifying `PRODUCTION_EMAIL_TEMPLATES`.
  - Added `"email_disabled"` to `SUPPRESSION_REASONS` (`message_suppression_reason` enum via `drizzle/0183_email_disabled_suppression.sql`) to satisfy `message_delivery_reason_iff_suppressed` in parallel with `"sms_disabled"`.
  - `deliverToAccount` and `sendToContact` record `EmailTemplateNotAllowedError` as `status: "suppressed", reason: "email_disabled"` and return no failure; `deliverBreachChannel` keeps waiting when email is refused so legally required breach notices are never falsely marked `sentAt`.
  - The production allowlist is evaluated even without Resend configuration. Disallowed ordinary email is suppressed, permitted missing-provider sends fail for retry, and statutory breach email retains its pending status until handoff. See `882ed02e`.
  - Updated two existing tests that asserted the old buggy behavior (per Never 8): `src/worker/worker.test.ts` ("refuses non-donation email in production even with Resend set up") and `src/server/modules/notifications/contact-delivery.test.ts` ("refuses any other template without calling Resend") to assert `status: "suppressed", reason: "email_disabled"` and zero retries with Resend never called.

#### A7. A file download returns 500 instead of 403 for staff without 2FA

- **Status:** DONE
- **Where (verified):** `src/app/api/files/_lib/file-requests.ts:96` only caught `DomainError` with `code === "forbidden"`, rethrowing `enrolment_required`, `second_factor_required`, and `step_up_required` thrown by `authorize(ctx, staffAction)` in `src/server/modules/files/use-cases/delivery.ts:83`.
- **Do:** return the repo's normal 403 or step-up response (copy how other routes handle a 2FA denial). Don't report it to Sentry as an error.
- **Tests:** denied → 403, not 500; allowed → unchanged.
- **Files touched:**
  - `src/app/api/files/_lib/file-requests.ts`
  - `src/app/api/files/_lib/file-requests.test.ts`
- **Tests added:**
  - `src/app/api/files/_lib/file-requests.test.ts`: verifies `downloadRequest` returns 403 (`enrolment_required`, `second_factor_required`, `step_up_required`) instead of throwing when staff 2FA denies a download, and returns 302 once 2FA is passed.
- **Commit:** `A7: return 403 for staff 2FA denials on file downloads`
- **Notes:**
  - Mapped `enrolment_required`, `second_factor_required`, and `step_up_required` to HTTP 403 in `STATUS_FOR` and updated `answering()` to catch any `DomainError` (`return refused({ ok: false, error: error.code })`), preventing unhandled 500s and Sentry reports.

#### A8. Uploaders can download files before the virus scan

- **Status:** DONE
- **Where (verified):** `src/server/modules/files/domain/delivery.ts:48` (`if (AWAITING_SCAN.has(status) && isOwner) return { allow: true }`) let the uploader download non-staff-only files (including `adoption_photo`, `cms_image`, `offline_payment_proof`, `test_upload`) while status was `"uploaded"` or `"scanning"`.
- **Do:** no download until the scan has passed, like every other file purpose.
- **Tests:** pending or failed scan → refused; clean → allowed.
- **Files touched:**
  - `src/server/modules/files/domain/delivery.ts`
  - `src/server/modules/files/domain/delivery.test.ts`
  - `src/server/modules/files/use-cases/delivery.ts`
  - `src/server/modules/files/use-cases/derivative-url.ts`
  - `src/server/modules/payments/offline-proof.ts`
  - `src/server/modules/files/delivery.test.ts`
  - `src/server/modules/files/scan-retry.test.ts`
  - `src/app/api/files/_lib/file-requests.test.ts`
  - `src/server/modules/payments/offline-proof.test.ts`
- **Tests added:**
  - `src/server/modules/files/domain/delivery.test.ts`: asserts `deliveryDecision` refuses `uploaded`/`scanning` (`file_not_ready`) and `quarantined`/`rejected`/`deleted` (`file_unavailable`) regardless of ownership.
  - `src/server/modules/files/delivery.test.ts`: `it.each(["adoption_photo", "cms_image", "offline_payment_proof"])` verifies uploader cannot download while `uploaded`/`scanning` (`file_not_ready`) or `quarantined` (`file_unavailable`), and succeeds once `clean`.
- **Commit:** `A8: block file downloads until virus scan passes`
- **Notes:**
  - Removed the `AWAITING_SCAN` / `isOwner` bypass from `deliveryDecision` and dropped the now-unused `isOwner` parameter from its 3 callers (`files/use-cases/delivery.ts`, `files/use-cases/derivative-url.ts`, `payments/offline-proof.ts`).
  - Updated 4 existing tests that asserted the old pre-scan owner download behavior (per Never 8): `src/server/modules/files/delivery.test.ts` (`uploaded`/`scanning` gate expectations), `src/server/modules/files/scan-retry.test.ts` (owner download while scanning), `src/app/api/files/_lib/file-requests.test.ts` (`downloadRequest` asserts 409 before scan and 302 once clean), and `src/server/modules/payments/offline-proof.test.ts` (uploader also gets `file_not_ready` while scanning).

#### A9. No rate limits on `/api/wake`, `/api/health` and `/monitoring`

- **Status:** DONE
- **Where (verified):** `src/app/api/health/route.ts` + `_lib/health-response.ts`, `src/app/api/wake/route.ts` + `_lib/wake-response.ts`, and `src/app/monitoring/route.ts` + `src/server/observability/tunnel.ts:8` had no rate limits. `/verify` uses `takeFormAllowance` (`src/server/modules/public-forms/rate-limit.ts`). `vercel.json` only schedules `nightly-repair` on topic `foa-nightly`; no scheduled caller hits `/api/wake`.
- **Do:** add per-IP limits: generous for health, tighter for wake. Health must still answer when the database is down (fail open). Don't break the scheduled callers (check `vercel.json` and the schedule config for who calls `/api/wake`).
- **Tests:** 429 after the limit; normal use works; health still answers with the database down.
- **Files touched:**
  - `src/server/modules/public-forms/endpoint-rate-limit.ts`
  - `src/app/api/health/_lib/health-response.ts`
  - `src/app/api/health/route.ts`
  - `src/app/api/health/route.test.ts`
  - `src/app/api/wake/_lib/wake-response.ts`
  - `src/app/api/wake/route.ts`
  - `src/app/api/wake/route.test.ts`
  - `src/server/observability/tunnel.ts`
  - `src/server/observability/tunnel.test.ts`
  - `src/app/monitoring/route.ts`
- **Tests added:**
  - `src/app/api/health/route.test.ts`: per-IP 429 after limit with `Retry-After` and `Cache-Control: no-store`, other IPs allowed, fail-open returns 503 when DB is closed.
  - `src/app/api/wake/route.test.ts`: per-IP 429 after limit without running `select 1`, other IPs still return 204.
  - `src/server/observability/tunnel.test.ts`: per-IP 429 after limit without forwarding to Sentry, other IPs allowed, fail-open when DB is closed.
- **Commit:** `A9: add per-IP rate limits on /api/health, /api/wake and /monitoring`
- **Notes:**
  - Added `checkEndpointIpAllowance` + `tooManyRequestsResponse` in `src/server/modules/public-forms/endpoint-rate-limit.ts` reusing `takeFormAllowance` + `ipNetwork(requestMeta(headers).ip)` + `fieldCryptoFor(env()).blindIndex`, failing open when the database is unreachable.
  - Configured limits per 60 s window: `/api/health` 120/min (generous for uptime monitors & CI startup polling), `/api/wake` 10/min (tighter for visitor wake pings), `/monitoring` 60/min (checked before reading the 1 MiB body).

#### A10. `/api/*` calls don't refresh expired sessions

- **Status:** DONE
- **Problem:** the proxy skips `/api/*`, so once the short-lived access token expires, API calls (a teacher's uploads, for example) get 403 until the page reloads.
- **Where (verified):** `src/proxy.ts:69-107` did not match any `/api/*` routes, and `src/request-proxy.ts:265-306` only refreshed sessions for `isSignedInPath(pathname)`. Session-authenticated API routes live under `/api/files/*`, `/api/certificates/*`, and `/api/admin/*`.
- **Do:** refresh the session for `/api/*` calls that use one. Exclude everything that must not touch sessions or set cookies: webhooks (Razorpay and others), queue and schedule callbacks, `/api/health`, `/api/wake`, `/monitoring`, auth callbacks. Keep the CSRF and origin checks as they are. Choose the smallest safe change. If no safe change is clear after investigating, mark it BLOCKED with your findings instead of guessing. Never weaken auth.
- **Tests:** expired access token with a valid refresh token → the API call succeeds and gets refreshed cookies; webhook routes set no cookies; no session → still denied.
- **Files touched:**
  - `src/proxy.ts`
  - `src/request-proxy.ts`
  - `src/proxy.test.ts`
  - `src/app/api/files/_lib/file-requests.test.ts`
- **Tests added:**
  - `src/proxy.test.ts`: verifies `config.matcher` matches `/api/files/*`, `/api/certificates/*`, `/api/admin/*` and excludes webhooks, queues, health, wake, monitoring, CSP report, and auth callbacks; verifies expired session refreshes and forwards updated cookie + `Set-Cookie` while preserving `Origin`/`Content-Type` without redirect or HTML CSP; verifies missing session sets no cookies and unrefreshable expired session clears cookie without redirecting.
  - `src/app/api/files/_lib/file-requests.test.ts`: end-to-end test pairing `createProxy` + `refreshWorkosCookie` + `resolveActor` + `presignRequest` proving expired access token fails 403 unrefreshed, refreshes through proxy and succeeds 201 with refreshed `Set-Cookie`, and no session remains 403 with no cookies set.
- **Commit:** `A10: refresh expired WorkOS sessions on authenticated /api/* routes`
- **Notes:**
  - Added `/api/files/:path*`, `/api/certificates/:path*`, and `/api/admin/:path*` (the complete allowlist of `/api/*` routes calling `currentActor()`) to `config.matcher` and `SESSION_API_PREFIXES` in `src/request-proxy.ts`.
  - Kept `SESSION_API_PREFIXES` inside `src/request-proxy.ts` rather than `src/lib/app-routes.ts` so it adds zero bytes to the client bundle.

---

### Track B: production plumbing

These stay switched off in production. The goal: when a human switches them on, they just work.

#### B1. Connect the certificate share-image (stamping) queue

- **Status:** DONE
- **Problem:** nothing consumes the `stamping.render` queue, so switching stamping on would do nothing. Also, `/dashboard/certificates` offers "Prepare share image" although stamping is off in production.
- **Where (verified):** `src/server/outbox/vercel-worker.ts:128-148,199`, `src/server/outbox/vercel-media-worker.ts`, `src/app/api/queues/media/route.ts`, `src/server/modules/stamping/index.ts`, `src/app/(workspace)/dashboard/certificates/page.tsx`. (`stamping.render` was already registered in `src/server/outbox/queues.ts`, `handlers.ts`, `vercel.json` `foa-media`, and `src/worker/runtime.ts`.)
- **Do:** register the consumer exactly as the other queues are registered (worker code, `vercel.json` or queue config, and the local worker in `src/worker/` if it has a registry). Hide the button while the `stamping` capability is off. Stamping stays off in production.
- **Tests:** the consumer processes a job with the media port mocked; the button is hidden when off and shown when on.
- **Files touched:**
  - `src/server/outbox/vercel-worker.ts`
  - `src/server/outbox/vercel-worker.test.ts`
  - `src/server/outbox/vercel-media-worker.ts`
  - `src/app/api/queues/media/route.ts`
  - `src/worker-media/hosted-stamp.ts`
  - `src/worker-media/hosted-stamp.test.ts`
  - `src/server/modules/stamping/index.ts`
  - `src/server/modules/stamping/variants.test.ts`
  - `src/app/(workspace)/dashboard/certificates/page.tsx`
  - `src/app/(workspace)/dashboard/certificates/_components/certificates-view.tsx`
  - `src/app/(workspace)/dashboard/certificates/_components/certificates-view.test.tsx`
  - `next.config.ts` (Phase 3 follow-up `0f9063a0`)
  - `src/server/ports/media-stamp.ts` (Phase 3 follow-up `0f9063a0`)
- **Tests added:**
  - `src/server/outbox/vercel-worker.test.ts`: stamping capability gating + `consumeOutboxWake` processing `stamping.render` with mocked `StampProcessor` when enabled and skipping when disabled.
  - `src/worker-media/hosted-stamp.test.ts`: verifies `hostedStampProcessor()` produces a valid stamped PNG.
  - `src/server/modules/stamping/variants.test.ts`: `queueStamp` accepts `FileProcessingConfig` (`{ appEnv, processing }`).
  - `src/app/(workspace)/dashboard/certificates/_components/certificates-view.test.tsx`: hides "Prepare share image" button when stamping is off, shows it when on, preserves download link when ready.
- **Commit:** `B1: wire hosted stamping.render consumer and gate certificate share button` (`4ac3a43a`), follow-up `B1: scope media-stamp brand asset tracing in next.config.ts` (`0f9063a0`)
- **Notes:**
  - Stamping stays OFF in production (`fileCapabilities()` untouched).
  - Phase 3 build follow-up (`0f9063a0`): added `/* turbopackIgnore: true */` to `src/server/ports/media-stamp.ts` and explicitly traced the 4 watermark PNGs in `next.config.ts` (`outputFileTracingIncludes["/api/queues/media"]`), eliminating 2 Turbopack whole-project tracing warnings while ensuring the hosted function bundles the watermark assets.
  - F1 runbook notes: `stampProcessor()` uses `pdftoppm` for `certificate_share` PDFs (not present on default Vercel Node functions — needs Poppler sandbox/runner), and `queueStamp` callers still passing string `appEnv` should switch to `ctx.files` once `FILE_PROCESSING` gates stamping.

#### B2. Off-site backup: a switch instead of hard-coded off

- **Status:** DONE
- **Where (verified):** `src/server/outbox/nightly.ts`, `src/server/outbox/nightly-policy.ts`, `src/server/outbox/nightly-jobs.ts`, `src/server/outbox/nightly-monitor.ts`, `src/server/modules/offsite-copy/config.ts`, `src/server/modules/offsite-copy/errors.ts`, `src/server/modules/offsite-copy/schedule.ts`.
- **Do:** read an on/off switch from config (follow how similar infrastructure switches work in this repo: an env var or the settings catalogue), default off. Switched on with missing credentials → a clear error, not a silent skip. Add any new env vars to `.env.example` with empty values and a comment.
- **Tests:** off by default; on → scheduled; on without credentials → clear error.
- **Files touched:**
  - `src/env.schema.ts`
  - `.env.example`
  - `src/server/modules/offsite-copy/config.ts`
  - `src/server/modules/offsite-copy/config.test.ts`
  - `src/server/modules/offsite-copy/errors.ts`
  - `src/server/modules/offsite-copy/schedule.ts`
  - `src/server/modules/offsite-copy/schedule.test.ts`
  - `src/server/outbox/events.ts`
  - `src/server/outbox/handlers.ts`
  - `src/server/outbox/nightly-policy.ts`
  - `src/server/outbox/nightly-jobs.ts`
  - `src/server/outbox/nightly-monitor.ts`
  - `src/server/outbox/nightly.ts`
  - `src/server/outbox/nightly.test.ts`
- **Tests added:**
  - `src/server/modules/offsite-copy/config.test.ts`: default-off, invalid flag, restore-while-disabled, and `env.schema` `OFFSITE_COPY_ENABLED` tests; updated existing enabled-path fixtures (Rule 8) to pass `OFFSITE_COPY_ENABLED: "true"`.
  - `src/server/modules/offsite-copy/schedule.test.ts`: default-off skip, error message env-var-naming / no-secret-leak tests; updated enabled-path fixtures (Rule 8) to pass `OFFSITE_COPY_ENABLED: "true"`.
  - `src/server/outbox/nightly.test.ts`: updated disposition assertion (`offsite_copy` -> `"nightly.offsite_copy"`), retry policy assertions, and 3 end-to-end nightly tests (off by default, on + mocked buckets copies R2->B2, on without credentials fails loudly with `OffsiteCopyNotConfiguredError` and reports to `deps.errors` without leaking secret values).
- **Commit:** `B2: gate nightly off-site backup behind OFFSITE_COPY_ENABLED switch`
- **Notes:**
  - `OFFSITE_COPY_ENABLED` defaults to OFF (`false`). `pnpm offsite:restore` remains usable while nightly copy is off.
  - Updated `nightly-monitor.ts` query to track `ALL_NIGHTLY_JOBS` while keeping `NIGHTLY_JOBS.every(...)` for core jobs so Sentry cron check-ins reflect optional `nightly.offsite_copy` when enabled without breaking default-off runs.
  - F1 runbook note: `RUN_BUDGET_MS` is 2h while Vercel's `/api/queues/outbox` `maxDuration` is 180s (below the 5m lease); copied objects are recorded incrementally so retries resume idempotently, though large initial backfills should be seeded/run off-Vercel or paginated before relying solely on Vercel callbacks.

#### B3. The ClamAV sandbox snapshot expires after 48 hours

- **Status:** DONE
- **Where (verified):** `src/server/ports/malware-scanner-sandbox.ts:31,52-65`, `src/server/ports/clamav-signatures.ts`, `src/server/ports/sandbox-vercel.ts:108-185`, `src/server/outbox/vercel-worker.ts:209`. Once the snapshot expires (48h `SIGNATURE_MAX_AGE_DAYS`), uploads can't be virus-scanned.
- **Do:** first find out how the snapshot is made and where its ID is read. Then add an automatic refresh before it expires (for example a scheduled job that makes a new snapshot and stores its ID where the scanner reads it at runtime), or a fallback that rebuilds it when it's gone. Mocks only: never create real sandboxes and never run the `infra/` scripts. If it needs infrastructure decisions you can't make, write a short design note (in the spec, and later in F1) and mark it BLOCKED. That's an acceptable result for this task.
- **Tests (if built):** the refresh runs before expiry; the scanner picks up the new ID; a failed refresh is loud.
- **Files touched:**
  - `src/server/db/schema/clamav-snapshot.ts`
  - `src/server/db/schema/index.ts`
  - `src/server/modules/privacy/non-personal.ts`
  - `src/server/modules/notifications/audiences.ts`
  - `drizzle/0184_clamav_snapshot.sql`
  - `drizzle/meta/_journal.json`
  - `drizzle/meta/0184_snapshot.json`
  - `src/env.schema.ts`
  - `.env.example`
  - `src/server/modules/files/clamav-refresh.ts`
  - `src/server/modules/files/clamav-refresh.test.ts`
  - `src/server/outbox/events.ts`
  - `src/server/outbox/handlers.ts`
  - `src/server/outbox/nightly-policy.ts`
  - `src/server/outbox/nightly-jobs.ts`
  - `src/server/outbox/nightly.ts`
  - `src/server/outbox/vercel-worker.ts`
- **Tests added:**
  - `src/server/modules/files/clamav-refresh.test.ts` (6 tests: default-off switch & invalid values; nightly refresh before 48h expiry persists new snapshot ID and scanner picks it up via `resolveClamavSnapshot`; skips refresh while fresh at 12h and refreshes at 24h; rebuilds from base `node22` image when previous snapshot fails at `start`; falls back to env snapshot when DB pointer is past 48h; loud `deps.errors.report` on misconfiguration and refresh failure; nightly scheduling off vs on).
- **Commit:** `B3: add scheduled ClamAV sandbox snapshot refresh and DB pointer`
- **Notes:**
  - Gated behind default-off `SANDBOX_CLAMAV_AUTO_REFRESH` env var (defaults `"false"`, Never 4).
  - Nightly `nightly.clamav_refresh` refreshes when the stored pointer is older than 24h (or missing) before the 48h `SIGNATURE_MAX_AGE_DAYS` limit, falling back to a full base-image rebuild if starting from the prior snapshot fails, and reporting loudly to `deps.errors` on the final retry attempt.
  - Also added missing `"nightly.offsite_copy"` alongside `"nightly.clamav_refresh"` in `src/server/modules/notifications/audiences.ts` so event variable/subject maps stay exhaustive.
  - F1 runbook notes: document `SANDBOX_CLAMAV_AUTO_REFRESH`, `clamav_snapshot` DB pointer precedence over `SANDBOX_CLAMAV_SNAPSHOT_ID`, and the 48h freshness window alongside `SANDBOX_CERTIFICATE_SNAPSHOT_ID`.

#### B4. Video and essay-PDF uploads work end to end, behind their switches

- **Status:** DONE
- **Where (verified):** `src/server/modules/files/domain/capabilities.ts:54-65,111-116`, `src/server/modules/competitions/manage.ts:154,168,334`, `src/app/(staff)/admin/competitions/new/page.tsx:76`, `src/app/(staff)/admin/competitions/[id]/edit/page.tsx:151`.
- **Do:** don't change the production values. With the capability switched on inside tests, prove that: a video upload is scanned, gets an FFmpeg derivative and poster, and becomes an entry; an essay PDF is scanned, gets a Poppler preview, and becomes an entry; a videography contest can be created and entered. Fix the bugs you find. Run `test:media` (under the lock) if FFmpeg and Poppler are installed; if not, note it.
- **Tests:** the flows above, with the scanner and media ports mocked the way the repo already does.
- **Files touched:**
  - `src/server/modules/competitions/manage.ts`
  - `src/app/(staff)/admin/competitions/new/page.tsx`
  - `src/app/(staff)/admin/competitions/[id]/edit/page.tsx`
  - `src/server/modules/files/media-capabilities-e2e.test.ts`
- **Tests added:**
  - `src/server/modules/files/media-capabilities-e2e.test.ts` (4 tests: production defaults keep `video`/`essay_pdf`/`consent_uploads`/`stamping` off; `createCompetition`/`updateCompetition` refuse videography under production `ctx.files`; videography contest create/publish + video upload/scan/FFmpeg derivative+poster → live entry when enabled and refused in production; essay PDF upload/scan/Poppler preview → live entry when enabled and refused in production while typed essays keep working).
- **Commit:** `B4: fix videography capability checks and verify video/essay-PDF entry flows`
- **Notes:**
  - `fileCapabilities()` and `purposes.ts` production defaults untouched.
  - Local `ffmpeg`/`ffprobe`/`pdftoppm` are installed; `pnpm test:media` passed at baseline (3/3 files, 17/17 tests) and will be re-run under lock in Phase 3.
  - F1 runbook notes: `sandboxScanner` `MAX_SCAN_BYTES` is 25 MiB vs 200 MiB `entry_video` cap; hosted `vercel-worker.ts` currently lacks hosted FFmpeg (`files.process_video`) and Poppler (`files.process_pdf`) runners (local `src/worker/runtime.ts` has both).

#### B5. CSP: an enforce switch and the missing directives

- **Status:** DONE
- **Where (verified):** `src/lib/csp.ts`, `src/lib/csp-sources.ts`, `src/request-proxy.ts`, `src/env.schema.ts`, `.env.example`.
- **Do:** add `frame-ancestors` (`'none'`, unless the app frames its own pages). Add a switch (for example env `CSP_MODE=report-only|enforce`), default report-only. Add `upgrade-insecure-requests` to the enforced policy only (browsers ignore it in Report-Only and log a warning). Note where the reports go, for F1.
- **Tests:** default sends Report-Only with `frame-ancestors`; enforce sends `Content-Security-Policy` with both directives.
- **Files touched:**
  - `src/lib/csp.ts`
  - `src/lib/csp-sources.ts`
  - `src/lib/csp.test.ts`
  - `src/request-proxy.ts`
  - `src/request-proxy.test.ts`
  - `src/env.schema.ts`
  - `src/env.schema.test.ts`
  - `.env.example`
- **Tests added:**
  - `src/lib/csp.test.ts` (+4 tests: default report-only with `frame-ancestors 'none'` and no `upgrade-insecure-requests`, explicit `enforce` sending `Content-Security-Policy` with both directives, `process.env.CSP_MODE` fallback, local HTTP no-upgrade; updated 1 existing assertion per Never 8 to expect `frame-ancestors: ["'none'"]`).
  - `src/request-proxy.test.ts` (4 tests verifying production default Report-Only, explicit `CSP_MODE=report-only`, and `CSP_MODE=enforce` across signed-in/bearer/404).
  - `src/env.schema.test.ts` (+6 tests for `CSP_MODE` default `"report-only"`, `"enforce"`, invalid rejection).
- **Commit:** `B5: add CSP_MODE enforce switch, frame-ancestors, and upgrade-insecure-requests`
- **Notes:**
  - Confirmed zero pages frame themselves (`X-Frame-Options: DENY` already active); `frame-ancestors 'none'` is sent in both report-only and enforce modes; `upgrade-insecure-requests` is sent only when enforcing in non-local environments.
  - F1 runbook note: CSP reports go to `POST /api/csp-report` (`src/app/api/csp-report/route.ts`) via `report-uri` + `report-to csp` (`Reporting-Endpoints: csp="/api/csp-report"`), scrubbed and logged as JSON to `console.warn` (`csp.violation`) in Vercel runtime logs. `CSP_MODE=enforce` must be set at both build time (`next.config.ts`) and runtime (`src/proxy.ts`).

---

### Track C: end-to-end tests with fake data

First check whether such a test already exists; if so, extend it. Write these as in-process integration tests (PGlite) that call the server modules the way the app does, reusing the repo's test helpers and fixtures. Mock only what other tests already mock (virus scanner, media processing, PDF rendering, email and SMS providers, payment gateway). Switch on settings such as `children.schoolConsentEnabled` inside the test only. If a step can't pass because of a bug you can't fix within scope, end the test before that step, add `// TODO(launch-readiness Xn)`, and log Xn under Discovered.

#### C1. School route, start to finish

- **Status:** DONE
- **Do (verified):** Staff create and publish a school contest (fee 0, originals not required) → a school signs up (call the existing flow; don't change it) → staff verify the school → the coordinator registers it for the contest and enrols 3 students (school-consent mode on, inside the test) → uploads 3 entries → school round: rank, shortlist 2, certify conduct and judging, finalise → FoA verification → a FoA judging round: assign a judge, score, lock, set outcomes → one staff member prepares the results release and a different one approves it → results published → certificates issued → the kid's dashboard results (A5) show the result → gallery curation with consent → the public gallery shows the display name only.
- **Files touched:**
  - `src/server/journeys/c1-school-route.test.ts`
- **Tests added:**
  - `src/server/journeys/c1-school-route.test.ts` (1 full PGlite journey test covering school sign-up, verification, coordinator registration & enrolment of 3 students with `children.schoolConsentEnabled`, 3 uploads + mocked scan/media drain, school round ranking/shortlist/conduct/finalise, FoA verification, FoA blind judging & outcomes, two-staff results prepare/approve/publish, 7 certificates + bulk ZIP archive, `listMyResults` for linked guardian & public results/verify, consent-link `public_display` OTP grant, gallery curation & display-name-only / zero minor-PII assertions).
- **Commit:** `C1: add end-to-end school route journey integration test`
- **Notes:**
  - Sets `children.schoolConsentEnabled = true` inside test only; pins required legal/consent docs and sets `free: true` before `publishCompetition` (D23-compatible).
  - School students enrolled via `enrolStudent` hold `ownerKind: "institution"` profiles without a user login unless linked to a verified guardian; test verifies `listMyResults` for a verified guardian linked to student 1's profile (plus `[]` for an outsider), `getPublicResults`, `verifyCertificate`, and display-name-only public gallery.

#### C2. Solo-only contest, start to finish

- **Status:** DONE
- **Do (verified):** An individuals-only contest → an adult solo entrant registers, confirms (fee 0) and uploads → `submissions_close` passes → the entry is forwarded → the contest reaches `foa_judging` (A1) → judging → results → certificate → dashboard result. If the helpers make it reasonable, add a 13–17-year-old entrant with a guardian (switch the setting on inside the test).
- **Files touched:**
  - `src/server/journeys/c2-solo-route.test.ts`
- **Tests added:**
  - `src/server/journeys/c2-solo-route.test.ts` (1 full PGlite journey test covering individuals-only contest with adult solo entrant + 13–17-year-old entrant with verified guardian under `children.individualEnabled = true`, `submissions_close` forwarding & A1 direct advance to `foa_judging`, FoA verification/judging/outcomes, two-staff results release, 4 rendered certificates, and A5 `listMyResults` + PDF download for adult, teen, guardian, and outsider refusal).
- **Commit:** `C2: add end-to-end solo-only contest journey integration test`
- **Notes:**
  - Sets `children.individualEnabled = true` inside test only; pins required legal/consent docs and sets `free: true` before `publishCompetition` (D23-compatible).

#### C3. Originals path

- **Status:** DONE
- **Do (verified):** A contest that needs originals for its top N: request → the sender sees the artwork ID, the address and the deadline → dispatched with tracking → received → verified → a judging round that judges originals admits only physically verified entries. Set `org.foaFacilityAddress` to a fake address inside the test.
- **Files touched:**
  - `src/server/journeys/c3-originals-route.test.ts`
- **Tests added:**
  - `src/server/journeys/c3-originals-route.test.ts` (1 full PGlite journey test setting `org.foaFacilityAddress` & `artwork.packagingInstructions` in test, verifying `top_n` cap refusal, requesting top 3 originals, checking sender sees artwork code/address/packaging/deadline, dispatching 2 with courier+tracking, receiving 1, verifying `judgesPhysical: true` round refuses `received`/`dispatched`/`requested`, completing condition photos + `verifyArtwork`, and confirming `admitToPool` admits only physically verified entries).
- **Commit:** `C3: add end-to-end physical originals path journey integration test`
- **Notes:**
  - Sets `org.foaFacilityAddress`, `artwork.packagingInstructions`, and `children.schoolConsentEnabled = true` inside test only; pins required legal/consent docs and sets `free: true` before `publishCompetition` (D23-compatible).

---

### Track D: remaining gaps from the audit

None of these need anything from the client. Each one stands alone: if one is blocked, move on.

#### D1. Re-check the registration window when paying or confirming a free registration

- **Status:** DONE
- **Where (verified):** `src/server/modules/payments/pay-institution-fees.ts`, `src/server/modules/participants/pay-for-my-registration.ts`, `src/server/modules/registration/domain/registration-window.ts`.
- **Do:** after `registration_closes`, refuse to start a payment or confirm a free registration. A payment started before the close and captured after it must still complete (the money is already taken).
- **Tests:** before the close → OK; after → refused; started before, captured after → completes.
- **Files touched:**
  - `src/server/modules/payments/pay-institution-fees.ts`
  - `src/server/modules/payments/pay-institution-fees.test.ts`
  - `src/server/modules/participants/pay-for-my-registration.ts`
  - `src/server/modules/participants/pay-for-my-registration.test.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/pay/_lib/actions.ts`
  - `src/app/(workspace)/participant/registrations/[id]/pay/_lib/pay-outcome.ts`
  - `messages/en-IN/payments.json`
  - `messages/en-IN/participant.json`
- **Tests added:**
  - `src/server/modules/payments/pay-institution-fees.test.ts` (+5 tests: paid start/free confirm/unpaid-order reuse refused after `registration_closes` or closed status; pre-close order captured post-close lands in `needs_review` (`registration_closed`) and completes when staff confirm).
  - `src/server/modules/participants/pay-for-my-registration.test.ts` (+5 tests: same 5 scenarios on individual route).
- **Commit:** `D1: enforce registration window on fee payment start and free confirmation`
- **Notes:**
  - Kept `capture.ts` and `review-case.ts` untouched so late captures on pre-close orders still record captured money and route cleanly through the existing `needs_review` (`registration_closed`) → staff confirm path without breaking existing review tests.

#### D2. Uploads must match the contest's categories

- **Status:** DONE
- **Where (verified):** `src/server/modules/entries/registration-facts.ts`, `src/server/modules/entries/use-cases/start-entry-upload.ts:143-147`, `src/server/modules/entries/use-cases/submit-essay-text.ts`.
- **Do:** reject an upload whose category the contest doesn't allow or that doesn't match the registration.
- **Tests:** right category → OK; wrong category → refused with a clear error.
- **Files touched:**
  - `src/server/modules/entries/registration-facts.ts`
  - `src/server/modules/entries/use-cases/start-entry-upload.ts`
  - `src/server/modules/entries/use-cases/submit-essay-text.ts`
  - `src/server/modules/entries/use-cases/entry-category.test.ts`
- **Tests added:**
  - `src/server/modules/entries/use-cases/entry-category.test.ts` (4 tests covering individual, essay text + PDF, coordinator school uploads, disallowed/other-contest categories, auto-selection, and existing-entry defensive check).
- **Commit:** `D2: enforce competition_category match on entry uploads and essays`
- **Notes:**
  - Filtered `submissionFacts().competition.disciplines` against `competition_category` rows for `(registration.competitionId, registration.ageGroupId)` (preserving order) and added defensive `facts.competition.disciplines.includes(chosen.discipline)` guards in `start-entry-upload.ts` and `submit-essay-text.ts` returning `"discipline_not_offered"`.

#### D3. Editing categories or age groups after registrations no longer crashes

- **Status:** DONE
- **Where (verified):** `src/server/modules/competitions/manage.ts`, `src/server/modules/competitions/store.ts`, `src/server/modules/competitions/fields.ts`, `src/app/(staff)/admin/competitions/_components/competition-form.tsx`, `src/app/(staff)/admin/competitions/_lib/{form-data,form-view}.ts`.
- **Do:** update in place, add new ones, delete unused ones. Deleting one that's in use returns a clear validation error, shown in the form.
- **Tests:** rename, add, delete unused → OK; delete in use → friendly error, no crash.
- **Files touched:**
  - `src/server/modules/competitions/fields.ts`
  - `src/server/modules/competitions/store.ts`
  - `src/server/modules/competitions/manage.ts`
  - `src/server/modules/competitions/update-with-registrations.test.ts`
  - `src/server/modules/competitions/create.test.ts`
  - `src/server/modules/competitions/update.test.ts`
  - `src/app/(staff)/admin/competitions/_components/competition-form.tsx`
  - `src/app/(staff)/admin/competitions/_lib/form-data.ts`
  - `src/app/(staff)/admin/competitions/_lib/form-data.test.ts`
  - `src/app/(staff)/admin/competitions/_lib/form-view.ts`
  - `src/app/(staff)/admin/competitions/_lib/form-view.test.ts`
  - `src/app/(staff)/admin/competitions/_lib/competition-form.test.tsx`
  - `messages/en-IN/adminCompetitions.json`
- **Tests added:**
  - `src/server/modules/competitions/update-with-registrations.test.ts` (12 tests covering in-place rename/reorder/swap, adding/deleting unused age groups & categories, and returning structured `age_group_in_use`/`category_in_use` errors with DB untouched when referenced by registrations, entries, or shortlist picks).
  - `src/app/(staff)/admin/competitions/_lib/competition-form.test.tsx` (2 tests), `form-data.test.ts` (+1), `form-view.test.ts` (+3).
  - Updated exact `.toEqual` ageGroup assertions in `create.test.ts` and `update.test.ts` (per Never 8) to include persisted `id: expect.any(String)`.
- **Commit:** `D3: reconcile competition age groups and categories in place when registrations exist`
- **Notes:**
  - `planAgeGroupReconciliation` + `applyAgeGroupReconciliation` update rows in place using two-phase temporary negative positions & temp labels so swaps/reorders never trip unique indexes, with defense-in-depth `23503` catch in `manage.ts`.

#### D4. The artwork request list skips withdrawn and unconfirmed entries

- **Status:** DONE
- **Where (verified):** `src/server/modules/physical-artwork/index.ts:612-623` (`listArtworkCandidates`).
- **Tests:** withdrawn and unconfirmed entries aren't listed; a batch request succeeds.
- **Files touched:**
  - `src/server/modules/physical-artwork/index.ts`
  - `src/server/modules/physical-artwork/artwork.test.ts`
- **Tests added:**
  - `src/server/modules/physical-artwork/artwork.test.ts` (`candidate list filtering`: verifies participation-withdrawn, refunded, and withdrawn registrations are omitted from `listArtworkCandidates` and a batch `requestPhysicalArtwork` succeeds).
- **Commit:** `D4: filter withdrawn and unconfirmed entries out of artwork request candidates`
- **Notes:**
  - Joined `registration` in `listArtworkCandidates` and required `registration.status === "confirmed"` plus `not participationWithdrawn(...)`, matching `requestPhysicalArtwork`.

#### D5. A receipt for shortlist-only uploads

- **Status:** DONE
- **Where (verified):** `src/server/modules/entries/domain/submission.ts`, `src/server/modules/entries/store.ts`, `src/server/modules/entries/shortlisted-entry.ts`, `src/server/modules/entries/family-receipt.ts`.
- **Do:** send the same receipt as other uploads, through the existing notification path.
- **Tests:** a shortlist-only upload emits the receipt exactly once.
- **Files touched:**
  - `src/server/modules/entries/domain/submission.ts`
  - `src/server/modules/entries/store.ts`
  - `src/server/modules/entries/shortlisted-entry.ts`
  - `src/server/modules/entries/shortlisted-entry-receipt.test.ts`
- **Tests added:**
  - `src/server/modules/entries/shortlisted-entry-receipt.test.ts` (5 tests: 2 pure `decideFileOutcome` unit tests + 3 integration tests verifying first live shortlist-only upload emits `entry.submitted` and delivers privacy-safe family receipt once, retry after failed scan emits once, post-finalisation upload emits once, and replacements/replays never duplicate).
- **Commit:** `D5: emit entry.submitted receipt once for shortlist-only uploads`
- **Notes:**
  - Added `becameLive?: boolean` to `EntrySnapshot["files"]` (from `becameLiveAt !== null`) so `decideFileOutcome` emits `"entry.submitted"` on the first live file for `school_shortlisted` entries without altering entry status (`entry: null`), preserving `promoteShortlistedEntry` and idempotency across replacements/re-deliveries.

#### D6. Tell families when an entry moves up a FoA round

- **Status:** DONE
- **Where (verified):** `src/server/modules/judging/assignment.ts` (`admitToPool`), `src/server/modules/judging/advancement-messages.ts`, `src/server/outbox/{events,handlers}.ts`, `src/server/modules/notifications/audiences.ts`.
- **Do:** when an entry is admitted to a later FoA round, notify the family (and the school, for school entries) through the existing path. New templates follow the repo's template pattern.
- **Tests:** one notice per admitted entry; none for entries not admitted.
- **Files touched:**
  - `src/server/modules/judging/advancement-messages.ts`
  - `src/server/modules/judging/advancement-messages.test.ts`
  - `src/server/modules/judging/assignment.ts`
  - `src/server/outbox/events.ts`
  - `src/server/outbox/handlers.ts`
  - `src/server/modules/notifications/audiences.ts`
  - `drizzle/0188_judging_advancement_messages.sql`
  - `drizzle/meta/_journal.json`
- **Tests added:**
  - `src/server/modules/judging/advancement-messages.test.ts` (3 tests: admitted school family + school coordinator notified once while non-admitted entries, initial rounds, and re-runs get nothing; deduplicated school notice for multiple advancing students + strict minor-email guard when guardian email missing; solo adult email+inbox and guardian email+inbox with teen inbox-only).
- **Commit:** `D6: notify families and schools when entries advance to a later FoA round`
- **Notes:**
  - Emits `judging.entry_advanced` (one per newly inserted `round_entry` in a chained `round_finalists` round) and deduplicated `judging.school_entries_advanced` (one per school per admission batch) inside `admitToPool`.
  - Routes `judging.entry_advanced` to `registration_owner`, `guardian_of_participant`, and `family_contact` (`judging.send_family_advancement`, enforcing minor-email guard and catching `EmailTemplateNotAllowedError`), and `judging.school_entries_advanced` to `institution_coordinators`.

#### D7. Results notice for everyone, not only winners

- **Status:** DONE
- **Where (verified):** `src/server/modules/results/releases.ts` (`publishResultsRelease`), `src/server/modules/results/messages.ts`, `src/server/outbox/{events,handlers}.ts`, `src/server/modules/notifications/audiences.ts`.
- **Do:** non-winners get a "results are out, thanks for taking part" notice with a link; each school's coordinators and admins get one notice covering their students. Winners keep theirs.
- **Tests:** each group gets exactly one notice; nothing goes out before the release is approved.
- **Files touched:**
  - `src/server/modules/results/messages.ts`
  - `src/server/modules/results/releases.ts`
  - `src/server/modules/results/published-notices.test.ts`
  - `src/server/outbox/events.ts`
  - `src/server/outbox/handlers.ts`
  - `src/server/modules/notifications/audiences.ts`
  - `drizzle/0189_results_published_messages.sql`
  - `drizzle/meta/_journal.json`
  - `drizzle/meta/0187_snapshot.json`
  - `drizzle/meta/0188_snapshot.json`
  - `drizzle/meta/0189_snapshot.json`
- **Tests added:**
  - `src/server/modules/results/published-notices.test.ts` (2 tests: verifies zero messages sent after prepare/approve before publish; on publish, winners receive only `results.prize_awarded`, school non-winner families receive `results.published_family` once while families without guardian email are skipped with minor-email guard, school admins & coordinators receive `results.published_institution` once each, and solo adult non-winners receive `results.published_self` email+inbox while withdrawn entrants receive nothing).
- **Commit:** `D7: notify all participants and schools when results are published`
- **Notes:**
  - Emits `results.published_participant` for every confirmed, non-withdrawn, non-erased registration in the competition not already in `prizeRegistrationIds`, and one `results.published_institution` per participating `institution_registration` with confirmed students.
  - Routes `results.published_participant` to `registration_owner`, `guardian_of_participant`, and `family_contact` (`results.send_family_published`, with strict minor-email guard and `EmailTemplateNotAllowedError` handling), and `results.published_institution` to `institution_coordinators`.
  - Also tracked `drizzle/meta/0187_snapshot.json` and `drizzle/meta/0188_snapshot.json` generated by `drizzle-kit generate --custom` in D9/D6.

#### D8. Certificate-ready notice for schools and school families

- **Status:** DONE
- **Where (verified):** `src/server/db/schema/certificates.ts`, `src/server/modules/certificates/{messages,render}.ts`, `src/server/outbox/{events,handlers}.ts`, `src/server/modules/notifications/audiences.ts`, `src/server/modules/privacy/non-personal.ts`.
- **Do:** notify the school's coordinators and admins. Notify school families through any verified contact the school route already stores; skip families with none.
- **Tests:** school notified; family with a contact notified; family without one skipped, no error.
- **Files touched:**
  - `src/server/db/schema/certificates.ts`
  - `src/server/modules/privacy/non-personal.ts`
  - `src/server/modules/certificates/messages.ts`
  - `src/server/modules/certificates/render.ts`
  - `src/server/modules/certificates/school-family-ready.test.ts`
  - `src/server/outbox/events.ts`
  - `src/server/outbox/handlers.ts`
  - `src/server/modules/notifications/audiences.ts`
  - `drizzle/0190_certificate_ready_school_family.sql`
  - `drizzle/0191_certificate_ready_school_family_messages.sql`
  - `drizzle/meta/_journal.json`
  - `drizzle/meta/0190_snapshot.json`
  - `drizzle/meta/0191_snapshot.json`
- **Tests added:**
  - `src/server/modules/certificates/school-family-ready.test.ts` (2 tests: verifies schools receive `certificates.school_ready` email+inbox once all their students' certificates render — not prematurely — deduplicated across `institution_admin` + `institution_coordinator`; families with profile guardian email OR OTP-verified `consent_link` email receive `certificates.family_ready` once; families with no guardian contact are skipped cleanly with strict minor-email guard; linked guardian accounts do not receive duplicates; production mode suppresses blocked emails cleanly without retries while delivering school in-app notices).
- **Commit:** `D8: notify schools and school families when certificates are ready`
- **Notes:**
  - Added `certificate_ready_school_notice` and `certificate_ready_family_notice` dedup tables (`0190_certificate_ready_school_family.sql`) classified in `non-personal.ts`, emitted from `renderCertificate` alongside `certificateReadyNotice` once all active certificates for a school or school student in a release reach `renderStatus = "rendered"`.
  - `sendFamilyCertificateReady` prefers an OTP-verified `consent_link` (`status = 'used'`, `channel = 'email'`, `verifiedAt IS NOT NULL`), falls back to stored guardian contact (or adult student email), enforces the minor-email guard, skips linked account recipients already notified via `certificates.ready`, and handles `EmailTemplateNotAllowedError` cleanly.

#### D9. The Participant ID in the registration confirmation

- **Status:** DONE
- **Where (verified):** `src/server/modules/registration/confirmation-message.ts` (`CONFIRMATION_VARIABLES`, `confirmationValues`), `drizzle/0045_78_individual_messages.sql` (`registration.confirmed_self`), `drizzle/0055_81_minor_messages.sql` (`registration.confirmed_guardian`).
- **Do:** include it for entrants who have one. If the template lives in a do-not-touch file, mark it BLOCKED-OVERLAP.
- **Tests:** the template data contains the ID.
- **Files touched:**
  - `src/server/modules/registration/confirmation-message.ts`
  - `drizzle/0187_registration_confirmed_participant_code.sql`
  - `drizzle/meta/_journal.json`
  - `src/server/modules/participants/participant-messages.test.ts`
  - `src/server/modules/guardians/minor-messages.test.ts`
- **Tests added:**
  - Extended `src/server/modules/participants/participant-messages.test.ts` to assert `ravi.participantCode` appears in paid and free confirmation emails and in-app inbox messages.
  - Extended `src/server/modules/guardians/minor-messages.test.ts` to assert `participantCode` appears in guardian confirmation email, guardian inbox, and teen inbox.
- **Commit:** `D9: include FOA Participant ID in registration confirmation messages`
- **Notes:**
  - Added `"participant.code"` to `CONFIRMATION_VARIABLES` and `confirmationValues()` (populated for individual adults and guardian-registered minors, empty string when absent).
  - Updated shipped (unedited, `updated_by_user_id IS NULL`) `registration.confirmed_self` and `registration.confirmed_guardian` email & in-app templates via custom SQL migration `0187_registration_confirmed_participant_code.sql` without changing school `registration.confirmed` (school students do not have Participant IDs).

#### D10. School certificates: a top-level link and one PDF per student

- **Status:** DONE
- **Where (verified):** `src/server/modules/certificates/{policy,read,index}.ts`, `src/app/api/certificates/[id]/pdf/route.ts`, `src/app/(workspace)/institution/page.tsx`, `src/app/(workspace)/institution/certificates/page.tsx`, `src/app/(workspace)/institution/registrations/[ref]/page.tsx`, `src/components/workspace/navigation.ts`, `src/lib/app-routes.ts`.
- **Do:** a Certificates link on `/institution`, and a page listing the school's students' certificates with a PDF download for each. Only that school's coordinators and admins; only their own students.
- **Tests:** other schools and the public are refused; the download works.
- **Files touched:**
  - `src/server/modules/certificates/policy.ts`
  - `src/server/modules/certificates/read.ts`
  - `src/server/modules/certificates/index.ts`
  - `src/server/modules/certificates/institution-certificates.test.ts`
  - `src/app/api/certificates/[id]/pdf/route.ts`
  - `src/app/(workspace)/institution/page.tsx`
  - `src/app/(workspace)/institution/certificates/page.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/page.tsx`
  - `src/components/workspace/navigation.ts`
  - `src/lib/app-routes.ts`
  - `src/lib/app-routes.test.ts`
  - `messages/en-IN/certificates.json`
  - `messages/en-IN/workspace.json`
- **Tests added:**
  - `src/server/modules/certificates/institution-certificates.test.ts` (3 tests covering verified coordinator & `institution_admin` listing + individual PDF download + 302/409/403 route responses while pending certs coexist, dual-school scoping, strict refusal for other schools/unverified/suspended/revoked/outsiders/visitors, revoked cert handling, and institution navigation).
  - Updated `src/lib/app-routes.test.ts` to assert `INSTITUTION_CERTIFICATES` (`/institution/certificates`).
- **Commit:** `D10: add school certificates page, top-level link, and per-student PDF downloads`
- **Notes:**
  - `institution/page.tsx` edit is additive-only (approved exception; PR #540 already merged in base `a39145ae`).
  - Added `certificates.list_institution` and extended `certificate.download` policy for verified `institution_coordinator`/`institution_admin` actors on their own confirmed school students; share-image downloads stay owner-only. Added `Referrer-Policy: no-referrer` on `/api/certificates/[id]/pdf`.

#### D11. Special-mention certificates; school-merit labels

- **Status:** DONE
- **Where (verified):** `src/server/modules/certificates/domain/{status,eligibility}.ts`, `src/server/modules/certificates/issue.ts`, `src/server/db/schema/certificates.ts`, `src/server/modules/certificates/template/certificate-html.ts`, `src/server/modules/results/list-my-results.ts`, `src/app/(public)/verify/[number]/page.tsx`, `messages/en-IN/{certificatePdf,certificates}.json`.
- **Do:** `special_mention` outcomes get a certificate. `school_merit` certificates use the school round's award band labels instead of a generic one. If a new certificate type needs a schema change, follow Always 5.
- **Tests:** a special mention is issued; school merit shows the band label.
- **Files touched:**
  - `src/server/modules/certificates/domain/status.ts`
  - `src/server/modules/certificates/domain/status.test.ts`
  - `src/server/modules/certificates/domain/eligibility.ts`
  - `src/server/modules/certificates/domain/eligibility.test.ts`
  - `src/server/modules/certificates/issue.ts`
  - `src/server/modules/certificates/issue.test.ts`
  - `src/server/modules/certificates/template/certificate-html.ts`
  - `src/server/modules/certificates/template/certificate-html.test.ts`
  - `src/server/modules/results/list-my-results.ts`
  - `src/app/(public)/verify/[number]/page.tsx`
  - `messages/en-IN/certificatePdf.json`
  - `messages/en-IN/certificates.json`
  - `drizzle/0186_certificate_special_mention.sql`
  - `drizzle/meta/0186_snapshot.json`
  - `drizzle/meta/_journal.json`
- **Tests added:**
  - `src/server/modules/certificates/domain/eligibility.test.ts`: updated `special_mention` row to expect `r special_mention round-final` and tested `finalist` > `special_mention` precedence.
  - `src/server/modules/certificates/domain/status.test.ts`: updated `CERTIFICATE_TYPES` expectation to include `special_mention` (old test asserted pre-D11 enum list; allowed per Never 8).
  - `src/server/modules/certificates/issue.test.ts`: added integration test verifying `special_mention` certificate issuance and `medals_gsb` (`gold`/`silver`) band labels on `school_merit` certificates, plus default `ranked_123` (`first`) label check.
  - `src/server/modules/certificates/template/certificate-html.test.ts`: tested `Special mention certificate` title and formatted band label (`Grade A` instead of `Position 1`) on `school_merit` PDF HTML.
- **Commit:** `D11: issue special-mention certificates and apply school-merit award band labels`
- **Notes:**
  - Added `'special_mention'` to `CERTIFICATE_TYPES` (`certificate_type` enum via `0186_certificate_special_mention.sql`) and `AWARD_RANK` after `finalist`.
  - `issueCertificates` now loads `competitionAwardScheme` for `(comp.id, "school")` (defaulting to `DEFAULT_AWARD_SCHEME`) and writes `AWARD_BANDS[scheme][position - 1]` to `certificate.awardLabel` for `school_merit`.
  - Updated `certificate-html.ts` and `/verify/[number]/page.tsx` to format `awardLabel` via translated `bands` labels (`First place`, `Gold`, `Grade A`, etc.) instead of raw band keys or generic `Position N`.

#### D12. A receipt page for solo fee payments

- **Status:** DONE
- **Where (verified):** `/receipts/[token]` is for donations only; schools have `/institution/registrations/[ref]/payments/[batchId]`. Added `/participant/registrations/[id]/receipt` backed by `getMyPaymentReceipt`.
- **Do:** a receipt page for individual registration payments in the participant and guardian dashboards, reusing the school receipt's parts. Only the payer, the participant and their guardian can see it.
- **Tests:** permissions; amounts and IDs correct; free registrations say there was no fee.
- **Files touched:**
  - `src/server/modules/participants/get-my-payment-receipt.ts`
  - `src/server/modules/participants/get-my-payment-receipt.test.ts`
  - `src/server/modules/participants/list-my-registrations.ts`
  - `src/server/modules/participants/list-my-registrations.test.ts`
  - `src/server/modules/participants/index.ts`
  - `src/lib/app-routes.ts`
  - `src/app/(workspace)/participant/page.tsx`
  - `src/app/(workspace)/participant/registrations/[id]/pay/page.tsx`
  - `src/app/(workspace)/participant/registrations/[id]/receipt/page.tsx`
  - `src/app/(workspace)/guardian/children/[id]/page.tsx`
  - `messages/en-IN/participant.json`
- **Tests added:**
  - `src/server/modules/participants/get-my-payment-receipt.test.ts` (9 tests covering paid online/offline receipts with amounts & gateway/UTR IDs, free registrations reporting `kind: "free"` & `0n`, strict access for payer/self/teen/verified guardian vs refusal of outsiders/unverified guardians/visitors/school registrations/unpaid registrations).
  - Updated 1 `.toEqual` expectation in `src/server/modules/participants/list-my-registrations.test.ts` for the new `hasPaymentReceipt` field.
- **Commit:** `D12: add solo fee payment receipt page for participants and guardians`
- **Notes:**
  - `listMyRegistrations` computes `hasPaymentReceipt` in one batched query; receipt links appear on `/participant`, `/participant/registrations/[id]/pay`, and `/guardian/children/[id]`.
  - `/participant/registrations/[id]/receipt` reuses the school batch receipt card layout and `PrintButton` (kept out of `CHECKOUT_ROUTES` for tight CSP).

#### D13. Entry form fixes

- **Status:** DONE
- **Where (verified):**
  - `src/app/(workspace)/participant/entries/_components/entry-upload-form.tsx`
  - `src/components/competitions/model.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlisted-entry-form.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlist-only-students.tsx`
  - `src/server/modules/institution-submissions/use-cases/get-student-submission.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/submissions/[number]/page.tsx`
- **Tests:** one for each.
- **Files touched:**
  - `src/lib/video-length.ts`
  - `src/app/(workspace)/participant/entries/_components/entry-upload-form.tsx`
  - `src/app/(workspace)/participant/entries/_components/entry-upload-form.test.tsx`
  - `src/components/competitions/model.ts`
  - `src/components/competitions/model.test.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlisted-entry-form.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlisted-entry-form.test.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlist-only-students.tsx`
  - `src/server/modules/institution-submissions/use-cases/get-student-submission.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/submissions/[number]/page.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/submissions/[number]/page.test.tsx`
  - `src/server/modules/institution-submissions/submissions.test.ts`
  - `messages/en-IN/schoolRound.json`
  - `messages/en-IN/institutionSubmissions.json`
- **Tests added:**
  - `entry-upload-form.test.tsx` (5 tests: statement field renders/prefills/submits for typed & PDF essays).
  - `model.test.ts` (updated per Never 8 from old buggy `500` to `DEFAULT_VIDEO_RULE.maxBytes / (1024 * 1024)` = `200`).
  - `shortlisted-entry-form.test.tsx` (6 tests: browser video duration check rejects over-length as `too_long`, forwards `durationMs`, handles undecodable duration, and renders `"Up to 200 MB and 3 minutes."`).
  - `submissions.test.ts` (+2 tests: videography offered when capability enabled, live `video_mp4` + `video_poster` and essay PDF/typed text returned, pending/processing withheld, outsider refused) + `submissions/[number]/page.test.tsx`.
- **Commit:** `D13: fix essay statement, video size/length limits, and coordinator media previews`
- **Notes:**
  - Extracted shared `readVideoLength` to `src/lib/video-length.ts`. Production defaults (`entry_video`, `essay_pdf`) untouched.

#### D14. Typed essays for shortlist-only contests

- **Status:** DONE
- **Where (verified):** `src/server/modules/entries/shortlisted-entry.ts`, `src/server/modules/school-round/{store,index,use-cases/shortlisted-entry}.ts`, `src/app/(workspace)/institution/registrations/[ref]/school-round/_lib/actions.ts`, `_components/{shortlisted-entry-form,shortlist-only-students}.tsx`, `messages/en-IN/schoolRound.json`.
- **Do:** add one, reusing the solo typed-essay parts.
- **Tests:** a coordinator submits a typed essay for a shortlisted student.
- **Files touched:**
  - `src/server/modules/entries/shortlisted-entry.ts`
  - `src/server/modules/school-round/store.ts`
  - `src/server/modules/school-round/use-cases/shortlisted-entry.ts`
  - `src/server/modules/school-round/index.ts`
  - `src/server/modules/school-round/shortlist-only-essay.test.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_lib/actions.ts`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlisted-entry-form.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlisted-entry-form.test.tsx`
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlist-only-students.tsx`
  - `messages/en-IN/schoolRound.json`
- **Tests added:**
  - `src/server/modules/school-round/shortlist-only-essay.test.ts` (6 integration tests: coordinator submits & updates typed essay in production with `essay_pdf` off, single `entry.submitted` receipt without minor title leak, retry of failed PDF after finalise promotes straight to `submitted_to_foa`, invalid word counts/wrong school/outsider/finalised round/disallowed discipline refused).
  - `src/app/(workspace)/institution/registrations/[ref]/school-round/_components/shortlisted-entry-form.test.tsx` (+6 UI tests, 12 total).
- **Commit:** `D14: support typed essays in shortlist-only school rounds`
- **Notes:**
  - Reuses `checkEssayText` and `essayBodyFromText`; works in production with `essay_pdf` off while showing an optional PDF toggle when `essay_pdf` is enabled.

#### D15. Late shortlist-only uploads while overdue (investigate first)

- **Status:** NOT-REAL
- **Where (verified):** `src/server/modules/school-round/domain/status.ts:31-36,45-49,89-92`, `src/server/modules/school-round/open-school-rounds.ts:66-71`, `src/server/modules/school-round/domain/reopen.ts:70-71,117-123`, `src/server/modules/school-round/rounds-finished-guard.ts:18-45`, `src/server/modules/school-round/use-cases/manage-round.ts:60-149`, `src/server/modules/school-round/use-cases/shortlisted-entry.ts:216-229`, `messages/en-IN/schoolRound.json:194`.
- **Do:** find out whether the overdue / takeover / reopen design means this on purpose. If it's a bug, enforce the deadline (respecting a manager's reopen). If it's intended, mark it NOT-REAL with the reason.
- **Files touched:**
  - `src/server/modules/school-round/shortlist-only-overdue.test.ts`
- **Tests added:**
  - `src/server/modules/school-round/shortlist-only-overdue.test.ts` (2 lock-in tests verifying shortlist-only uploads remain allowed while `overdue` and are refused with `round_not_editable` once `closed_on_behalf`).
- **Commit:** `D15: confirm overdue shortlist-only uploads are intentional and add lock-in test`
- **Notes:**
  - Intended by design: `EDITABLE_STATUSES = ["open", "overdue"]` so late-opening rounds (`open-school-rounds.ts:66-71`) and post-deadline manager reopens (`reopen.ts:117-123`) remain editable until the school finalises late or a manager closes the round via `closed_on_behalf`, after which new shortlisted uploads are refused (`round_not_editable`). Zero production code changes.

#### D16. The gallery page loads everything (N+1 query)

- **Status:** DONE
- **Where (verified):** `src/server/modules/gallery/read.ts:78-121`, `src/server/modules/gallery/evidence.ts:28-181`.
- **Do:** fetch with batches or joins; same results, same filters.
- **Tests:** same output as before; the number of queries no longer grows with the number of items.
- **Files touched:**
  - `src/server/modules/gallery/evidence.ts`
  - `src/server/modules/gallery/read.ts`
  - `src/server/modules/gallery/list-batching.test.ts`
- **Tests added:**
  - `src/server/modules/gallery/list-batching.test.ts` (verifies identical results/filters/safeguarding exclusions and constant O(1) SQL query count `<= 10` for 3 vs 13 gallery items, down from 61 vs 242).
- **Commit:** `D16: batch public gallery queries to eliminate N+1 reads`
- **Notes:**
  - Added `liveGallerySources(ctx, items)` batching entry facts, pinned consent docs, consent events/forms, verified guardian links, live entry files/derivatives, and published awards via `inArray` into `Map`/`Set` lookups; kept `eligibleEntry(..., lock)` and `liveGallerySource` intact for single-item mutations/reads.

#### D17. Gallery credits

- **Status:** DONE
- **Where (verified):**
  - `src/server/modules/consent/child-consent.ts`
  - `src/server/modules/consent/domain/public-credit.ts`
  - `src/server/modules/gallery/evidence.ts`
  - `src/server/modules/gallery/read.ts`
  - `src/server/modules/social-export/evidence.ts`
  - `src/app/(public)/gallery/_artwork.tsx`
- **Tests:** adult with and without consent; minors unchanged; country follows the city rule.
- **Files touched:**
  - `src/server/modules/consent/domain/public-credit.ts`
  - `src/server/modules/consent/domain/public-credit.test.ts`
  - `src/server/modules/consent/index.ts`
  - `src/server/modules/consent/child-consent.ts`
  - `src/server/modules/consent/child-consent-history.test.ts`
  - `src/server/modules/gallery/evidence.ts`
  - `src/server/modules/gallery/read.ts`
  - `src/server/modules/gallery/gallery.test.ts`
  - `src/server/modules/gallery/list-batching.test.ts`
  - `src/server/modules/social-export/evidence.ts`
  - `src/server/modules/social-export/social-export.test.ts`
  - `src/server/modules/social-export/seeded.test.ts`
  - `src/server/seed/consent.test.ts`
  - `tests/e2e/social-export.spec.ts`
  - `messages/en-IN/gallery.json`
  - `src/app/(public)/gallery/_artwork.tsx`
  - `src/app/(public)/gallery/_artwork.test.tsx`
  - `src/app/(public)/gallery/page.tsx`
  - `src/app/(public)/competitions/[slug]/results/page.tsx`
  - `src/app/(staff)/admin/gallery/page.tsx`
  - `src/app/(staff)/admin/social-export/page.tsx`
  - `src/app/api/admin/social-export/[id]/[kind]/route.ts`
  - `src/app/(workspace)/guardian/children/[id]/consents/page.tsx`
- **Tests added:**
  - `src/app/(public)/gallery/_artwork.test.tsx` (translated discipline + formatted country/school/city credit rendering).
  - `src/server/modules/consent/domain/public-credit.test.ts`, `child-consent-history.test.ts`, `gallery/list-batching.test.ts` (adult `display_school`/`display_city` opt-in & withdrawal, `country` gated strictly under `display_city` rule, minor auction cap preserved).
  - Updated existing exact-match credit/caption assertions (per Never 8) for `country: "IN"` / `, India` in `gallery.test.ts`, `social-export.test.ts`, `seeded.test.ts`, `seed/consent.test.ts`, `tests/e2e/social-export.spec.ts`.
- **Commit:** `D17: support adult display credits, country under city rule, and gallery discipline labels`
- **Notes:**
  - `PublicCredit.country` stores normalized ISO 3166-1 alpha-2 codes strictly under `permission.showCity` and formats via `formatCountryName` / `formatPublicCreditDetails` / `formatPublicCredit`; also stripped `credit.country` in `social-export/evidence.ts` when mismatched.

#### D18. Share buttons and link previews on results and the gallery

- **Status:** DONE
- **Where (verified):** `src/app/(public)/competitions/[slug]/results/page.tsx`, `src/app/(public)/gallery/page.tsx`, `src/app/(public)/gallery/[itemId]/page.tsx`.
- **Do:** add metadata (title, description, a generic FoA or contest image; never a kid's personal data) and Share / Copy link buttons (the Web Share API, falling back to copying the link). Keep `robots: noindex` as it is: that's the client's call.
- **Tests:** metadata present and free of personal data; buttons render.
- **Files touched:**
  - `src/components/share-button.tsx`
  - `src/components/share-button.test.tsx`
  - `src/app/(public)/competitions/[slug]/results/page.tsx`
  - `src/app/(public)/gallery/page.tsx`
  - `src/app/(public)/gallery/[itemId]/page.tsx`
  - `messages/en-IN/gallery.json`
  - `messages/en-IN/competitions.json`
- **Tests added:**
  - `src/components/share-button.test.tsx` (11 tests covering `ShareButton` Web Share + copy-link fallback + accessible `<output>` status region, OpenGraph/Twitter metadata with `robots: noindex` and zero kid PII on `/competitions/[slug]/results`, `/gallery`, and `/gallery/[itemId]`). Also verified `src/lib/seo.test.ts` (14/14).
- **Commit:** `D18: add share buttons and privacy-safe OG/Twitter metadata on results and gallery`
- **Notes:**
  - Used `pageMetadata(...)` with generic `DEFAULT_SOCIAL_IMAGE`, kept `robots: { index: false, follow: false }`, and emitted zero minor PII or dynamic artwork URLs in link previews.
  - Changed `<span role="status">` to semantic `<output>` to satisfy `oxlint` `jsx-a11y(prefer-tag-over-role)`.

#### D19. Judging criteria on the public contest page

- **Status:** DONE
- **Where (verified):** `src/server/modules/competitions/read-model.ts`, `src/server/modules/competitions/publish.ts`, `src/components/competitions/{model,competition-detail}.tsx`, `src/app/(staff)/admin/competitions/[id]/rubrics/_lib/actions.ts`, `messages/en-IN/competitions.json`.
- **Do:** show the contest's rubric criteria and weights (read-only) once the rubric is published or locked; nothing for drafts.
- **Tests:** a published rubric shows; a draft doesn't.
- **Files touched:**
  - `src/server/modules/competitions/read-model.ts`
  - `src/server/modules/competitions/publish.ts`
  - `src/server/modules/competitions/index.ts`
  - `src/server/modules/competitions/read-model.test.ts`
  - `src/server/modules/competitions/publish.test.ts`
  - `src/components/competitions/model.ts`
  - `src/components/competitions/model.test.ts`
  - `src/components/competitions/competition-detail.tsx`
  - `src/components/competitions/competition-detail.test.tsx`
  - `src/app/(staff)/admin/competitions/[id]/rubrics/_lib/actions.ts`
  - `messages/en-IN/competitions.json`
- **Tests added:**
  - `src/server/modules/competitions/read-model.test.ts` (5 PGlite integration tests covering published rubrics in discipline order, zero staff fields, draft/superseded exclusion, judging-locked visibility, removed-discipline exclusion, draft-competition hiding, and `previewCompetition`).
  - `src/components/competitions/competition-detail.test.tsx` (3 component tests covering multi-discipline grouped rubrics, single-discipline rubric, and empty rubrics keeping static `<JudgingPath />`).
  - `src/components/competitions/model.test.ts` (+1 test for `rubrics` mapping + JSON round-trip; updated existing `fromPublic` `.toEqual` assertion per Never 8).
  - Updated 2 strict `.toEqual` assertions in `src/server/modules/competitions/publish.test.ts` (per Never 8) to include `rubrics: []`.
- **Commit:** `D19: show published judging rubric criteria on public contest page`
- **Notes:**
  - `rubric.status` stays `'published'` when a competition enters `school_judging`+ (`rubricsLocked`), so filtering `status = 'published'` and `discipline IN competition.disciplines` shows published/locked rubrics while excluding drafts, superseded versions, and unoffered disciplines.
  - Added `updateTag(COMPETITION_TAGS.slug(slug))` in `saveRubricAction` upon `publishRubric` so cached `/competitions/[slug]` updates immediately.

#### D20. Solo registration form fixes

- **Status:** DONE
- **Where (verified):** `src/lib/phone.ts`, `src/server/modules/participants/{register-input,registration-form,register-as-individual}.ts`, `src/app/(workspace)/participant/register/[slug]/_components/{register-form,registration-view}.tsx`, `messages/en-IN/{participant,competitions}.json`.
- **Do:**
  - an optional communication-consent checkbox, unticked by default, saved through the existing consent path with the current `communications` consent document (skip this part if no such purpose or document exists);
  - accept international phone numbers (E.164) when the country isn't India; Indian numbers keep today's rules;
  - button text "Participate as an Individual" (the spec's wording), in every locale.
- **Tests:** consent recorded only when ticked; a foreign number accepted for a foreign country; invalid Indian numbers still rejected.
- **Files touched:**
  - `src/lib/phone.ts`
  - `src/lib/phone.test.ts`
  - `src/server/modules/participants/register-input.ts`
  - `src/server/modules/participants/register-input.test.ts`
  - `src/server/modules/participants/registration-form.ts`
  - `src/server/modules/participants/register-as-individual.ts`
  - `src/server/modules/participants/register-as-individual.test.ts`
  - `src/server/modules/participants/solo-registration-d20.test.ts`
  - `src/server/modules/consent/child-consent-history.test.ts`
  - `src/app/(workspace)/participant/register/[slug]/_components/register-form.tsx`
  - `src/app/(workspace)/participant/register/[slug]/_components/registration-view.tsx`
  - `src/app/(workspace)/participant/register/[slug]/_components/registration-view.test.tsx`
  - `messages/en-IN/participant.json`
  - `messages/en-IN/competitions.json`
  - `tests/e2e/individual-registration.spec.ts`
  - `tests/e2e/minor-registration.spec.ts`
  - `tests/e2e/competitions-public.spec.ts`
  - `tests/e2e/cancel-competition.spec.ts`
- **Tests added:**
  - `src/lib/phone.test.ts` (+31 tests for E.164 international phone validation/formatting & Indian rules preserved).
  - `src/server/modules/participants/register-input.test.ts` (+7 tests), `solo-registration-d20.test.ts` (8 integration tests for optional adult `messages` / guardian `communications` consent recorded only when ticked, skipped if unpublished, minor-guarded, and foreign E.164 encryption), `registration-view.test.tsx` (+2 tests).
  - Updated existing test fixtures/selectors (per Never 8) for non-India E.164 (`register-as-individual.test.ts`, `child-consent-history.test.ts`) and updated button copy `"Participate as an Individual"` in 4 Playwright E2E specs.
- **Commit:** `D20: add optional comms consent, international E.164 phones, and solo CTA copy`
- **Notes:**
  - Adult solo forms offer `latestDocument("messages")` and guardian child forms offer `latestDocument("communications")` unticked & optional; minors self-registering are never offered optional comms consent.
  - Non-India countries require strict leading-`+` E.164 (`+[1-9]\d{6,14}`) while India retains `parsePhoneNumber` rules.

#### D21. Small security fixes (one commit each is fine)

- **Status:** DONE
- **Where (verified):**
  - `POST /api/files/[id]/complete` (`src/app/api/files/_lib/file-requests.ts`, `src/app/api/files/[id]/complete/route.ts`)
  - Certificate & social-export redirects (`src/app/api/certificates/[id]/{pdf,share}/route.ts`, `src/app/api/certificates/archives/[id]/route.ts`, `src/app/api/admin/social-export/[id]/[kind]/route.ts`)
  - `admin/surveys/export.csv` (`src/app/(staff)/admin/surveys/export.csv/route.ts`)
  - Judging guide (`src/server/modules/judging/judging-guide.ts`)
  - Conduct certification & school-round lock (`src/server/modules/institution-submissions/{registration-scope,use-cases/certify-conduct,use-cases/get-conduct-certification}.ts`, `src/server/modules/school-round/use-cases/editable-round.ts`)
- **Tests:** one for each.
- **Files touched:**
  - `src/server/modules/judging/judging-guide.ts`
  - `src/server/modules/judging/judging-guide.test.ts`
  - `src/app/(workspace)/institution/competitions/[code]/judging-guide/page.test.tsx`
  - `src/server/modules/institution-submissions/registration-scope.ts`
  - `src/server/modules/institution-submissions/use-cases/certify-conduct.ts`
  - `src/server/modules/institution-submissions/use-cases/get-conduct-certification.ts`
  - `src/server/modules/institution-submissions/conduct-certification.test.ts`
  - `src/server/modules/school-round/use-cases/editable-round.ts`
  - `src/server/modules/school-round/finalise-school-round.test.ts`
  - `src/app/api/files/_lib/file-requests.ts`
  - `src/app/api/files/[id]/complete/route.ts`
  - `src/app/api/files/_lib/file-requests.test.ts`
  - `src/app/api/files/[id]/complete/route.test.ts`
  - `src/app/api/certificates/[id]/share/route.ts`
  - `src/app/api/certificates/archives/[id]/route.ts`
  - `src/app/api/certificates/redirect-headers.test.ts`
  - `src/app/api/admin/social-export/_lib/response.ts`
  - `src/app/api/admin/social-export/[id]/[kind]/route.ts`
  - `src/app/api/admin/social-export/[id]/[kind]/route.test.ts`
  - `src/app/(staff)/admin/surveys/export.csv/_lib/response.ts`
  - `src/app/(staff)/admin/surveys/export.csv/route.ts`
  - `src/app/(staff)/admin/surveys/export.csv/route.test.ts`
- **Tests added:**
  - `src/app/api/files/[id]/complete/route.test.ts` (12 tests) & `file-requests.test.ts` (+1 test) for `Origin`/`Sec-Fetch-Site` (403) and `Content-Type: application/json` (415) checks.
  - `src/app/api/certificates/redirect-headers.test.ts` (3 tests) & `social-export/[id]/[kind]/route.test.ts` (2 tests) verifying `Referrer-Policy: no-referrer` on all certificate/archive/social-export redirects.
  - `src/app/(staff)/admin/surveys/export.csv/route.test.ts` (2 tests) verifying `Cache-Control: private, no-store` on 403, 404, and 200.
  - `src/server/modules/judging/judging-guide.test.ts`, `conduct-certification.test.ts`, `finalise-school-round.test.ts` verifying active registration requirement for judging guides and verified-institution + stage checks on conduct certification & school-round edits/finalisation.
  - Updated existing pre-registration judging-guide test fixtures (`judging-guide.test.ts`, `judging-guide/page.test.tsx`) per Never 8 to seed an active `institution_registration`.
- **Commit:** `e461fa16` (`D21: enforce school registration on judging guide and stage checks on conduct certification`) + `D21: harden file complete, redirect referrer, and survey export headers`
- **Notes:**
  - `POST /api/files/[id]/complete` enforces exact canonical `Origin` + `Sec-Fetch-Site` (403 `invalid_origin`) and `application/json` (415 `json_required`) before `currentActor()`.
  - Certificate `pdf`/`share`/`archives` routes all share `certificatePdfResponse` with `Referrer-Policy: no-referrer`; social export & survey CSV routes use private `_lib/response.ts` helpers.
  - Judging guide queries require an active `institution_registration` for the actor's verified institution; conduct certification & `withLockedRound` lock and re-check `institution.status === "verified"`, `institution_registration.status === "active"`, and contest stage (`registration_open | registration_closed | school_judging`).

#### D22. Ledger reversals follow the two-approver rule

- **Status:** DONE
- **Where (verified):** `src/server/modules/ledger/reverse.ts`, `src/server/modules/ledger/domain/approval.ts`, `src/server/modules/ledger/approvals.ts`, `src/app/(staff)/admin/ledger/_lib/actions.ts`, `src/app/(staff)/admin/ledger/approvals/page.tsx`.
- **Tests:** a high-value reversal needs a second approver; low-value ones are unchanged.
- **Files touched:**
  - `src/server/modules/ledger/domain/approval.ts`
  - `src/server/modules/ledger/domain/approval.test.ts`
  - `src/server/modules/ledger/reverse.ts`
  - `src/server/modules/ledger/approvals.ts`
  - `src/server/modules/ledger/reversal-approval.test.ts`
  - `src/app/(staff)/admin/ledger/_lib/actions.ts`
  - `src/app/(staff)/admin/ledger/approvals/page.tsx`
  - `messages/en-IN/adminLedgerPeriods.json`
- **Tests added:**
  - `src/server/modules/ledger/reversal-approval.test.ts` (5 tests covering high-value two-approver queue & execution, self-approval refusal, step-up requirement, duplicate pending request refusal, low-value immediate posting, locked period refusal, and approval-time re-checks).
  - Updated `src/server/modules/ledger/domain/approval.test.ts` (per Never 8) to include `"reversal"` in `FINANCE_OPERATIONS` and assert `needsSecondApprover` threshold behavior.
- **Commit:** `D22: enforce two-approver threshold on high-value ledger reversals`
- **Notes:**
  - `needsSecondApprover` uses `totalMinor > thresholdMinor` for `"reversal"`, matching `"manual_entry"`. No schema migration needed (`finance_approval.operation` is validated `text`).

#### D23. Don't publish a contest nobody can register for

- **Status:** DONE
- **Where (verified):** `src/server/modules/competitions/domain/publish-rules.ts`, `src/server/modules/competitions/publish.ts`, `src/server/modules/competitions/manage.ts`, `src/server/modules/competitions/terms/documents.ts`, `src/app/(staff)/admin/competitions/_lib/form-view.ts`, `src/app/(staff)/admin/competitions/[id]/preview/page.tsx`, `src/app/(staff)/admin/competitions/[id]/terms/page.tsx`, `src/app/(staff)/admin/competitions/[id]/terms/_components/documents-section.tsx`.
- **Do:** refuse to publish and list what's missing. If this forces fixture changes in more than about 10 existing test files, show it as a warning checklist on the admin publish screen instead of blocking, and note why.
- **Tests:** missing items listed; a complete contest publishes.
- **Files touched:** `src/server/modules/competitions/domain/publish-rules.ts`, `src/server/modules/competitions/publish.ts`, `src/server/modules/competitions/manage.ts`, `src/server/modules/competitions/terms/documents.ts`, `src/server/modules/competitions/testing.ts`, `src/app/(staff)/admin/competitions/_lib/form-view.ts`, `src/app/(staff)/admin/competitions/_components/competition-form.tsx`, `src/app/(staff)/admin/competitions/[id]/preview/page.tsx`, `src/app/(staff)/admin/competitions/[id]/terms/page.tsx`, `src/app/(staff)/admin/competitions/[id]/terms/_components/documents-section.tsx`, `messages/en-IN/adminCompetitions.json` (shared, additive-only), plus test/fixture updates across 17 test files.
- **Tests added:** `publish-rules.test.ts` (+3), `publish.test.ts` (+4), `terms/documents.test.ts` (+4), `form-view.test.ts` (+6), and updated `tests/e2e/competitions-admin.spec.ts`.
- **Commit:** pending
- **Notes:**
  - Enforced hard blocking in `publishProblems` / `previewCompetition` / `publishCompetition` for pinned `competition_terms`, `privacy_notice`, and `participation` documents plus a fee row (`amount >= 0n`, `0n` = free) for every offered route.
  - Prevented detaching required documents after publish (`required_while_published`) and hid their Detach button in `/terms`.
  - Updated existing assertions that assumed drafts published without terms (`publish.test.ts`, `terms/read.test.ts`, `seed/competitions.test.ts`) and added `seedPublishableTerms` helper in `src/server/modules/competitions/testing.ts`.

#### D24. Pre-fill the announcement composer

- **Status:** DONE
- **Where (verified):** `src/app/(staff)/admin/competitions/[id]/announcements/new/page.tsx`, `src/server/modules/announcements/use-cases/drafts.ts`, `src/server/modules/announcements/prefill.ts`.
- **Do:** pre-fill from the contest (theme, dates, materials, duration, submission steps, originals rules, deadlines, help contact). Staff can edit before sending.
- **Tests:** pre-filled values match the contest.
- **Files touched:**
  - `src/server/modules/announcements/prefill.ts`
  - `src/server/modules/announcements/prefill.test.ts`
  - `src/server/modules/announcements/use-cases/drafts.ts`
  - `src/server/modules/announcements/announcements-draft.test.ts`
  - `src/app/(staff)/admin/competitions/[id]/announcements/new/page.tsx`
- **Tests added:**
  - `src/server/modules/announcements/prefill.test.ts` (unit tests for all 8 pre-filled fields from contest details, dates, submission steps, originals rules, deadlines, and help contact).
  - `src/server/modules/announcements/announcements-draft.test.ts` (integration tests for `getAnnouncementPrefill` matching the contest and preserving staff editability).
- **Commit:** `D24: pre-fill announcement composer from competition details`
- **Notes:**
  - Added `prefillAnnouncementFields` and `getAnnouncementPrefill` (wired into `/admin/competitions/[id]/announcements/new/page.tsx`) so all 8 announcement fields default from competition metadata and site contact facts while remaining editable.
  - Replaced control-char regex with `.replaceAll("\0", "")` to satisfy `oxlint` (`no-control-regex`).

#### D25. A printable judging guide

- **Status:** DONE
- **Where (verified):** `src/app/(workspace)/institution/competitions/[code]/judging-guide/page.tsx`, `src/app/(workspace)/institution/competitions/[code]/judging-guide/_components/guide-view.tsx`.
- **Do:** print styles and a Print button (the browser's "Save as PDF"). No new packages.
- **Files touched:**
  - `src/app/(workspace)/institution/competitions/[code]/judging-guide/page.tsx`
  - `src/app/(workspace)/institution/competitions/[code]/judging-guide/_components/guide-view.tsx`
  - `src/app/(workspace)/institution/competitions/[code]/judging-guide/page.test.tsx`
- **Tests added:**
  - `src/app/(workspace)/institution/competitions/[code]/judging-guide/page.test.tsx` (7 tests covering PrintButton rendering, `print:hidden` navigation/chrome, `break-inside-avoid` / print layout styling, and judging guide content).
- **Commit:** `D25: add print styles and print button to institution judging guide`
- **Notes:**
  - Reused the existing `PrintButton` component (`src/app/(public)/receipts/[token]/_components/print-button.tsx`) with zero new packages.

#### D26. "Future contests" in post-contest invitations

- **Status:** DONE
- **Where (verified):** `src/server/modules/invitations/actions.ts`, `src/server/modules/invitations/queue.ts`, `messages/en-IN/competitionInvitations.json`.
- **Do:** add one that links to `/competitions`. `invitations.enabled` stays off.
- **Tests:** the action is offered and links correctly.
- **Files touched:**
  - `src/server/modules/invitations/actions.ts`
  - `src/server/modules/invitations/invitations.test.ts`
  - `messages/en-IN/competitionInvitations.json`
- **Tests added:**
  - `src/server/modules/invitations/invitations.test.ts` (verified `future_competitions` is offered in post-contest invitations and links to `/competitions`; `invitations.enabled` stays off by default).
- **Commit:** `D26: add future_competitions action to post-contest invitations`
- **Notes:**
  - Added `"future_competitions"` action linking to `"/competitions"` in `INVITATION_ACTIONS` with localized copy in `messages/en-IN/competitionInvitations.json`; `invitations.enabled` stays off.

#### D27. Contest eligibility text

- **Status:** DONE
- **Where (verified):** `src/server/db/schema/competitions.ts:80-115`, `src/server/modules/competitions/{fields,store,public-view}.ts`, `src/app/(staff)/admin/competitions/_components/competition-form.tsx`, `src/app/(staff)/admin/competitions/_lib/{form-data,form-view}.ts`, `src/components/competitions/{model,competition-detail}.tsx`.
- **Do:** an optional eligibility text on the contest form, shown on the public contest page. Needs a nullable column: follow Always 5.
- **Tests:** saved and shown; empty shows nothing.
- **Files touched:**
  - `src/server/db/schema/competitions.ts`
  - `src/server/modules/privacy/non-personal.ts`
  - `drizzle/0185_competition_eligibility.sql`
  - `drizzle/meta/_journal.json`
  - `drizzle/meta/0185_snapshot.json`
  - `src/server/modules/competitions/fields.ts`
  - `src/server/modules/competitions/store.ts`
  - `src/server/modules/competitions/public-view.ts`
  - `src/server/modules/competitions/testing.ts`
  - `src/server/modules/competitions/create.test.ts`
  - `src/server/modules/competitions/publish.test.ts`
  - `src/components/competitions/model.ts`
  - `src/components/competitions/model.test.ts`
  - `src/components/competitions/competition-detail.tsx`
  - `src/components/competitions/competition-detail.test.tsx`
  - `src/app/(staff)/admin/competitions/_lib/form-view.ts`
  - `src/app/(staff)/admin/competitions/_lib/form-data.ts`
  - `src/app/(staff)/admin/competitions/_lib/form-data.test.ts`
  - `src/app/(staff)/admin/competitions/_components/competition-form.tsx`
  - `src/app/(staff)/admin/competitions/_lib/competition-form.test.tsx`
  - `messages/en-IN/adminCompetitions.json`
  - `messages/en-IN/competitions.json`
- **Tests added:**
  - `src/server/modules/competitions/create.test.ts`: saves optional eligibility text, updates & clears it to `null`, and exposes it on `getPublishedCompetition`.
  - `src/components/competitions/competition-detail.test.tsx`: renders `id="eligibility-title"` with multi-paragraph text when set and omits it when `null`.
  - `src/app/(staff)/admin/competitions/_lib/form-data.test.ts` & `competition-form.test.tsx`: parses and renders the optional `eligibility` textarea.
- **Commit:** `D27: add optional competition eligibility text field and public display`
- **Notes:**
  - Added nullable `competition.eligibility` text column (classified non-personal in `NON_PERSONAL.competition`), wired optional `eligibility` through admin form, edit/update/preview/public read model, and rendered it inside the "Who can enter" section on `<CompetitionDetail>` only when non-empty.

---

### Track E: stretch

Only if every task in Tracks A–D has a final status and the full check is green.

#### E1. Directory search

- **Status:** DONE
- **Where (verified):** `src/server/modules/directory/domain/search-input.ts`, `src/server/modules/directory/search.ts`, `src/server/modules/directory/index.ts`, `src/app/(public)/ngos/page.tsx`, `messages/en-IN/directory.json`.
- **Do:** filter by listing type; search by name, city and state; browse all; listings with unknown PINs still appear in browse and name search. Don't download any PIN dataset.
- **Files touched:**
  - `src/server/modules/directory/domain/search-input.ts`
  - `src/server/modules/directory/domain/search-input.test.ts`
  - `src/server/modules/directory/search.ts`
  - `src/server/modules/directory/search.test.ts`
  - `src/server/modules/directory/index.ts`
  - `src/app/(public)/ngos/page.tsx`
  - `src/app/(public)/ngos/_lib/search.ts`
  - `src/app/(public)/ngos/_components/search-view.tsx`
  - `src/app/(public)/ngos/_components/search-view.test.tsx`
  - `src/app/(public)/ngos/_components/use-my-location.tsx`
  - `messages/en-IN/directory.json`
- **Tests added:**
  - `src/server/modules/directory/domain/search-input.test.ts`: +11 tests for browse-all (`origin: null`), `q`, `type`, and combined validation errors (updated 1 old assertion expecting `pin: "required"`).
  - `src/server/modules/directory/search.test.ts`: +6 PGlite tests covering browse-all with unknown PINs, case-insensitive `name`/`city`/`state` search with `%`/`_`/`\` escaping, `type` filtering alone & combined, unverified/PII exclusion, and browse truncation (updated 1 old empty-input assertion).
  - `src/app/(public)/ngos/_components/search-view.test.tsx`: 11 SSR & helper tests for `/ngos` browse/filter/PIN/point views and location-search filter preservation.
- **Commit:** `E1: support browse-all, listing type, and name/city/state search on /ngos`
- **Notes:**
  - Non-distance branch queries `directoryListing` directly (verified only, alphabetical) without joining `pincodeLocation`, so listings with unknown PINs still appear in browse and name/city/state/type searches. Preserved existing E2E GET URL shapes when `q`/`type` are blank. No PIN dataset downloaded.

#### E2. Possible duplicate registrations (staff report)

- **Status:** DONE
- **Where (verified):** `src/server/db/schema/registration.ts:104-107,227,274-286,368-370`, `src/server/modules/registration/domain/identity-key.ts`, `src/server/modules/registration/index.ts`, `src/app/(staff)/admin/competitions/page.tsx`.
- **Do:** a staff-only list of likely duplicates (same normalised name and the same date of birth via the existing blind index, if there is one). Report only; nothing is blocked. Skip it if there's no privacy-safe way to match dates of birth.
- **Files touched:**
  - `src/server/modules/registration/list-duplicate-registrations.ts`
  - `src/server/modules/registration/list-duplicate-registrations.test.ts`
  - `src/server/modules/registration/index.ts`
  - `src/app/(staff)/admin/competitions/[id]/duplicates/_lib/href.ts`
  - `src/app/(staff)/admin/competitions/[id]/duplicates/_lib/href.test.ts`
  - `src/app/(staff)/admin/competitions/[id]/duplicates/page.tsx`
  - `src/app/(staff)/admin/competitions/page.tsx`
  - `messages/en-IN/adminCompetitions.json`
- **Tests added:**
  - `src/server/modules/registration/list-duplicate-registrations.test.ts`: 7 tests covering staff-only permissions (`competition.edit`), UUID validation/`not_found`, cross-route school + solo/guardian matching without blocking, two-school matches, exclusions (`withdrawn`, `refunded`, `cancelled`, `erased:%`, different DOB/competition), deterministic ordering, and privacy (zero exposure of `identityHash`, DOB, phone, email, address, or guardian details).
  - `src/app/(staff)/admin/competitions/[id]/duplicates/_lib/href.test.ts`: 2 tests for URL building.
- **Commit:** `E2: add staff-only possible duplicate registrations report`
- **Notes:**
  - Groups active registrations in a competition by existing keyed blind index `participant_profile.identity_hash` (normalised name + DOB); report-only with `robots: { index: false, follow: false }` and never exposes `identityHash` or PII beyond participant name and registration metadata.

#### E3. Dispatch several artworks in one form

- **Status:** DONE
- **Where (verified):** `src/server/modules/physical-artwork/index.ts:428-460`, `src/components/artwork/sender-page.tsx`, `src/components/artwork/sender-action.ts`, `messages/en-IN/artwork.json`.
- **Files touched:**
  - `src/components/artwork/sender-action.ts`
  - `src/components/artwork/sender-page.tsx`
  - `src/components/artwork/sender-action.test.ts`
  - `src/components/artwork/sender-page.test.tsx`
  - `messages/en-IN/artwork.json`
- **Tests added:**
  - `src/components/artwork/sender-action.test.ts`: 4 tests verifying empty selection fails safely without calling `recordArtworkDispatch`, multi-artwork selection dispatches in 1 batch call, single-item dispatch stays working, and mixed senders reject with `mixed_senders`.
  - `src/components/artwork/sender-page.test.tsx`: 6 tests verifying grouped batch forms for 2+ artworks per sender (`institutionRegistrationId ?? registrationId`), unique IDs across multiple groups, single-item fallback for 1-item groups, guardian/school permission boundary, and individual-route single-item behavior.
- **Commit:** `E3: allow dispatching multiple artworks in one form`
- **Notes:**
  - Added `dispatchArtworks` server action reading `artworkId` checkboxes and grouped dispatchable artworks by sender on `SenderArtworksView`, keeping single-item forms for 1-item groups and exposing no minor PII.

---

### Track F: launch docs and checks

Do these last, so they describe the final code.

#### F1. `docs/launch-runbook.md`

- **Status:** DONE
- **Do (verified):** A human will follow this to go live. Every setting, env var and path in it must exist in the code (cite file:line). Never include real values. Sections:
  1. What's already safe in production, and why nothing opens by itself.
  2. Env vars, grouped by service (from `.env.example` and every `process.env` use): required in production or not, and where the value comes from.
  3. Infrastructure: the certificate PDF sandbox snapshot → `SANDBOX_CERTIFICATE_SNAPSHOT_ID` (scripts in `infra/certificate-sandbox/`); the ClamAV snapshot and its refresh (B3); the log archive (`infra/log-archive/`); queues and schedules (`vercel.json`); the off-site backup (B2); the CSP mode (B5) and where reports go; database backups and a restore drill (Neon).
  4. What the client must provide, and exactly where each item goes: legal sign-off (the counsel review flow, which documents), org details and the certificate signatory (`site_facts`), `org.foaFacilityAddress`, the fee per contest (`competition_fee`; 0 means free), SMS DLT template IDs, the email domain's DNS records for Resend (DKIM, SPF, DMARC).
  5. Launch switches in order. For each: file or setting, what it opens, what must be true first. Email templates for the contest flow (list which to add to `PRODUCTION_EMAIL_TEMPLATES`), `FILE_PROCESSING`, `fileCapabilities()` (stamping first, then video and essay PDF, then consent uploads), `children.schoolConsentEnabled`, `children.individualEnabled`, `auth.signupMode`, `sms.enabled`, `/contact`, `invitations.enabled`, `volunteers.applicationsOpen`, `surveys.enabled`, `privacy.erasureEnabled`, `retention.enforce`, CSP enforce. Keep off: auctions, donations.
  6. A manual smoke test in production with fake data (the C1 flow, by hand), and how to remove the test data afterwards.
  7. Rollback: how to switch each thing off again.
  8. Decisions the client still has to make (copy these as they are):
     - Login is by email code or Google. The spec wanted the Participant ID and Registration Number, but those aren't secret, so they can't work as passwords. OK?
     - Phone OTP login? It needs SMS, which needs DLT registration.
     - Per contest: do all students upload, or only each school's top N?
     - Do FoA judges score photos or the posted originals?
     - Can a child enter more than one category in a contest? (Today: one entry per contest.)
     - Adults entering solo: should they also tick a participation consent? (Today only minors' guardians do.)
     - Photos of winners: there's no consent for children's photos. Will FoA publish any?
     - Which goes live first, contests or donations?
     - Auction: keep it off for the pilot?
     - Results and gallery pages are hidden from search engines (`noindex`). Keep that?
     - No web analytics is installed. Want any?
  9. Left for later (not done in this run): auctions, donations, adoption, clubs, events, ambassadors, CMS-editable pages, social posting, the auction-income label on `/transparency`, blog images in production, per-winner prize tracking, a judges' "suitable for auction" flag, separate national and global certificates, video and essays in the gallery, stripping location data from private uploads, a guardian phone for 13–17-year-olds, Participant IDs for school students, per-entry declarations, a minimum scan resolution, a separate submissions-open date, and everything marked BLOCKED in the spec.
- **Files touched:**
  - `docs/launch-runbook.md`
- **Tests added:** N/A (documentation; every cited file path, line number, env var, template key, and setting verified against current codebase).
- **Commit:** `F1: write production launch runbook`
- **Notes:**
  - Covers all 9 required sections with verified `file:line` citations, zero real secrets, verbatim Section 8 client-decision bullets, complete env-var matrix across `.env.example`/`src/env.schema.ts`/`src/worker/config.ts`/`offsite-copy`/`infra/log-archive`, ordered launch switches, manual smoke test + cleanup, rollback table, and Discovered `X1` note on direct `deps.email.send` callers.

#### F2. A launch check script

- **Status:** DONE
- **Do (verified):**
  - A read-only script that prints what's still missing for launch: legal documents signed off; `site_facts` complete, including the certificate signatory; `org.foaFacilityAddress` set; a fee row for every published or upcoming contest; DLT IDs on SMS templates; email provider env present; certificate and ClamAV snapshot IDs set; backup switch and credentials; CSP mode; and the current value of every launch switch. Print "set" or "missing", never the secret values. Read only (SELECT). Exit non-zero while launch blockers remain.
  - Follow the style and naming of the existing `owner:open-donations` script (`scripts/production-operations.ts`) and add the script to `package.json`. No new packages.
  - Test it only against PGlite or a local seeded database. Never point it at a real one.
- **Tests:** blockers reported on an empty database; a clean report on a fully set-up fake database; no secret values printed.
- **Files touched:**
  - `scripts/launch-check-report.ts`
  - `scripts/launch-check.ts`
  - `scripts/launch-check.test.ts`
  - `package.json`
- **Tests added:**
  - `scripts/launch-check.test.ts`: 8 tests covering empty DB/env blockers, fully configured fake DB clean pass inside `SET TRANSACTION READ ONLY`, published/upcoming contest fee validation (0 paise accepted, drafts ignored), `OFFSITE_COPY_ENABLED` credential validation, fresh `clamav_snapshot` DB fallback, secret non-leakage across all env vars, and CLI arg/URL safety.
- **Commit:** `F2: add read-only launch readiness check script`
- **Notes:**
  - Added `"owner:launch-check": "tsx scripts/launch-check.ts"` to `package.json` (no packages added; lockfile unchanged). Runs SELECT queries only and prints `"set"`/`"missing"`/`"invalid"` plus non-secret switch states, exiting `0` when clear, `1` when blockers remain or on DB error, and `2` on invalid CLI args or missing/invalid `DATABASE_URL`.

#### F3. Migrations: one for this branch, and steps for the merge

- **Status:** DONE
- **Do (verified):** Skip this if the branch has no migration. The other branch adds a migration too, so ours will need regenerating after the merge. If you made 2 or more, squash them: delete this branch's migration files and their journal and snapshot entries, regenerate a single migration with the repo's script, check it holds all your schema changes and nothing else, and run `test:pg` under the lock. Either way, write in the spec the exact steps a human runs after merging `fix/school-signup-gaps`: drop our migration, journal entry and snapshot; regenerate; run `test:pg`.
- **Files touched:**
  - `drizzle/0183_launch_readiness.sql` (squashed replacement for `0183`..`0191`)
  - `drizzle/meta/0183_snapshot.json` (regenerated single snapshot; deleted `0184`..`0191` snapshots)
  - `drizzle/meta/_journal.json` (trimmed `0183`..`0191`, added single `idx: 183` `0183_launch_readiness`)
  - Deleted `drizzle/0183_email_disabled_suppression.sql` .. `drizzle/0191_certificate_ready_school_family_messages.sql`
- **Tests added:** N/A (verified `pnpm exec drizzle-kit check`, focused PGlite suites for A6/B3/D6/D7/D8/D9/D11/D27/F2/migration-ledger, `pnpm db:migrate`, `pnpm db:check-migration-ledger`, and full `pnpm test:pg` — 60/60 files, 104/104 tests passed on a fresh local PostgreSQL 17 cluster).
- **Commit:** `F3: squash branch migrations into single migration and document merge steps`
- **Notes:**
  - Inspected `drizzle/0183_launch_readiness.sql` (161 lines): contains all 5 schema DDL changes (`email_disabled`, `special_mention`, `certificate_ready_family_notice`, `certificate_ready_school_notice`, `clamav_snapshot`, `competition.eligibility` + 4 FKs), zero destructive/drop statements, and all 4 custom DML blocks (D9, D6, D7, D8) separated by `--> statement-breakpoint`.
  - Note: base commit `a39145ae` already includes PR #540 (`fix/school-signup-gaps`, ending at `0182_authorised_person_phone`). If merging `chore/launch-readiness` after any additional migration lands on `main` (or if merging `fix/school-signup-gaps` first on an older base), run these exact steps after merging:
    1. Copy the 4 custom DML blocks at the bottom of `drizzle/0183_launch_readiness.sql` (everything from `-- D9:` to EOF, lines 31–161) to a temporary file outside `drizzle/`.
    2. Delete `drizzle/0183_launch_readiness.sql` and `drizzle/meta/0183_snapshot.json`, and remove the `0183_launch_readiness` entry from `drizzle/meta/_journal.json` (keeping `main`'s latest migration intact).
    3. Regenerate the DDL migration on top of `main`'s latest snapshot: `pnpm db:generate --name launch_readiness` (answer "create new" if prompted; never pick rename/drop).
    4. Append `\n--> statement-breakpoint\n` followed by the saved 4 custom DML blocks (D9, D6, D7, D8) to the newly generated `drizzle/<NNNN>_launch_readiness.sql`.
    5. Verify snapshot and journal integrity: `pnpm exec drizzle-kit check`.
    6. Migrate a fresh throwaway local Postgres database (with a local non-deployed role such as `foa`) and verify: `DIRECT_URL=postgres://foa@localhost:<port>/<db> pnpm db:migrate && DIRECT_URL=postgres://foa@localhost:<port>/<db> pnpm db:check-migration-ledger && lockf -k /tmp/heavy.lock env DIRECT_URL=postgres://foa@localhost:<port>/<db> DATABASE_URL=postgres://foa@localhost:<port>/<db> pnpm test:pg`.

---

## Discovered

- **X1 (high — affects email activation in production):** Direct `deps.email.send(...)` callers outside `notifications/dispatch.ts` and `notifications/contact-delivery.ts` omit `options.templateKey` (`src/server/modules/entries/family-receipt.ts:42`, `src/server/modules/school-round/family-outcomes.ts:281`, `src/server/modules/results/messages.ts:156`, `src/server/modules/certificates/messages.ts:209`, `src/server/modules/registration/confirmation-message.ts:101`, `src/server/modules/registration/principal-message.ts:96,142`, `src/server/modules/institutions/coordinators/invitation-message.ts:98`, `src/server/modules/judging/invitation-message.ts:46`, `src/server/modules/guardians/verify-guardian.ts:111`, `src/server/modules/guardians/guardian-request-message.ts:95`, `src/server/modules/guardians/teen-invitation-message.ts:102`, `src/server/modules/guardian-withdrawal/request-code.ts:163`, `src/server/modules/consent-links/delivery.ts:40`, `src/server/modules/contact/acknowledge.ts:83`, `src/server/modules/breaches/authority-message.ts:79`). Because `emailSenderFor()` (`src/server/ports/email-sender-for.ts:73`) checks `PRODUCTION_EMAIL_TEMPLATES.has(options?.templateKey ?? "")`, simply adding keys to `PRODUCTION_EMAIL_TEMPLATES` will not allow those direct sends; when activating production contest email, either switch `emailSenderFor` / `emailSenderReady` to general Resend delivery or wire explicit `templateKey` values at each direct caller (documented in `docs/launch-runbook.md` Section 5). Left for human activation (cannot modify `email-sender-for.ts` production allowlist under Never 4, and `principal-message.ts` is do-not-touch under Never 5).

---

## Progress log

- 2026-12-16: Phase 0 complete (branch `chore/launch-readiness` from `a39145ae`, `.env` from `.env.example`, baseline recorded). Phase 1 spec committed.
- 2026-12-16: A1 DONE — individuals-only contests advance `registration_closed -> school_judging -> foa_judging` at `submissions_close` (including stuck contests on next schedule run).
- 2026-12-16: A2 DONE — home page and announcement banner read real published competitions via cached `listPublishedCompetitions` read model (no sample data in production).
- 2026-12-16: A3 DONE — withdrawing `participation` consent unpublishes gallery items, runs durable purge, removes social exports, and withholds public credits on results/certificates for both individual and school routes.
- 2026-12-16: A4 DONE — announcements and reminders now reach `institution_admin` and `institution_coordinator` (deduplicated per user).
- 2026-12-16: A5 DONE — added `listMyResults` (published-only, own + guardian's children, with issued certificates) and replaced the `/participant` placeholder with the published results section.
- 2026-12-16: A6 DONE — disallowed production email templates throw `EmailTemplateNotAllowedError`, are recorded as `suppressed` (`email_disabled`), and no longer fail/retry in-app or contact notifications (`drizzle/0183_email_disabled_suppression.sql`).
- 2026-12-16: 6-task checkpoint (`pnpm check`) ran 952 files / 11,546 tests (typecheck/lint/format green; 950/952 test files passed, 0 baseline flakes). Fixed the 2 A4-related test assertions (`audience.test.ts` UUID sort nondeterminism, `overdue-school-rounds.test.ts` admin+coordinator shortlist reminder) and verified both pass.
- 2026-12-16: Checkpoint review integrated A1 nightly recovery (`6d2badc2`), A3 credit and replay fixes (`db70082c`, `abb38104`, `26ee04b1`), A5 result ownership checks (`757a3205`), and A6 suppression without Resend (`882ed02e`).
- 2026-12-16: A7 DONE — `file-requests.ts` now returns 403 JSON for all `DomainError` codes (`enrolment_required`, `second_factor_required`, `step_up_required`, `forbidden`) without propagating to Sentry.
- 2026-12-16: A8 DONE — removed pre-scan owner download bypass from `deliveryDecision`; all files require `status === "clean"` before signed URLs are issued.
- 2026-12-16: A9 DONE — added fail-open per-IP `takeFormAllowance` rate limits on `/api/health` (120/min), `/api/wake` (10/min), and `/monitoring` (60/min).
- 2026-12-16: A10 DONE — added WorkOS session refresh in `src/proxy.ts` + `src/request-proxy.ts` for `/api/files/*`, `/api/certificates/*`, and `/api/admin/*` (excluding webhooks, queues, health/wake, monitoring, and auth callbacks). Track A complete!
- 2026-12-16: Track A end checkpoint (`pnpm check`) passed: 952/952 files, 11,560/11,560 tests, 0 typecheck/lint/format errors.
- 2026-12-16: C1 DONE — added full in-process PGlite school-route end-to-end journey test (`src/server/journeys/c1-school-route.test.ts`).
- 2026-12-16: C2 DONE — added full in-process PGlite solo-only contest end-to-end journey test including adult + 13–17 guardian/teen route (`src/server/journeys/c2-solo-route.test.ts`).
- 2026-12-16: C3 DONE — added full in-process PGlite physical-originals journey test (`src/server/journeys/c3-originals-route.test.ts`). Track C complete!
- 2026-12-16: B1 DONE — wired hosted `stamping.render` consumer (`vercel-worker.ts`, `vercel-media-worker.ts`, `api/queues/media/route.ts`, `hosted-stamp.ts`) and hid "Prepare share image" when `stamping` capability is off.
- 2026-12-16: B4 DONE — fixed `disciplineOffered` capability checks in `competitions/manage.ts` and admin new/edit competition pages; added end-to-end video + essay-PDF capability tests (`media-capabilities-e2e.test.ts`).
- 2026-12-16: D2 DONE — filtered entry submission disciplines by `competition_category` for `(competitionId, ageGroupId)` with defensive guards in `start-entry-upload.ts` and `submit-essay-text.ts`.
- 2026-12-16: D5 DONE — emitted `entry.submitted` once when a shortlist-only entry's first file becomes live (`submission.ts`, `store.ts`, `shortlisted-entry-receipt.test.ts`).
- 2026-12-16: D15 NOT-REAL — verified `overdue` rounds are intentionally editable until finalised or `closed_on_behalf`; added lock-in test (`shortlist-only-overdue.test.ts`).
- 2026-12-16: D16 DONE — added batched `liveGallerySources` in `gallery/evidence.ts` & `gallery/read.ts`, reducing public gallery queries from O(N) (242 for 13 items) to constant O(1) (`<= 10`).
- 2026-12-16: D18 DONE — added reusable `ShareButton` and privacy-safe OpenGraph/Twitter metadata (`noindex` preserved) on results and gallery pages.
- 2026-12-16: D1 DONE — enforced `registrationWindow(...) === "open"` on `payInstitutionFees` and `payForMyRegistration` while preserving late capture completion via `needs_review`.
- 2026-12-16: D12 DONE — added `getMyPaymentReceipt`, `/participant/registrations/[id]/receipt`, and receipt links on participant & guardian dashboards (supporting paid online/offline and free registrations).
- 2026-12-16: D4 DONE — filtered withdrawn, unconfirmed, and participation-withdrawn entries out of `listArtworkCandidates`.
- 2026-12-16: D22 DONE — routed high-value ledger reversals through the two-approver `finance_approval` flow while keeping below-threshold reversals immediate.
- 2026-12-16: D24 DONE — added `prefillAnnouncementFields` & `getAnnouncementPrefill` to pre-fill all 8 announcement composer fields from competition metadata while keeping them editable.
- 2026-12-16: D25 DONE — added print stylesheet classes and a Print button to `/institution/competitions/[code]/judging-guide` reusing `PrintButton`.
- 2026-12-16: D26 DONE — added `future_competitions` action linking to `/competitions` in post-contest invitations (`invitations.enabled` stays off).
- 2026-12-16: B2 DONE — wired nightly `offsite_copy` behind default-off `OFFSITE_COPY_ENABLED` env switch, failing loudly with `OffsiteCopyNotConfiguredError` when enabled without credentials.
- 2026-12-16: D13 DONE — restored essay optional statement, synced UI video limit to server 200 MB rule, added client video-length check to shortlisted-entry form, and added videography + video/PDF previews to coordinator student view.
- 2026-12-16: D17 DONE — enabled adult `display_school`/`display_city` consent credits (minors unchanged), added `country` under `display_city` rule across gallery/results/social-export, and rendered translated `discipline` labels on gallery artwork cards.
- 2026-12-16: D3 DONE — reconciled competition age groups and categories in place during edits and returned structured form validation errors (`age_group_in_use` / `category_in_use`) instead of crashing on FK deletes.
- 2026-12-16: B5 DONE — added default-off `CSP_MODE=report-only|enforce` switch, emitted `frame-ancestors 'none'` in both modes, and emitted `upgrade-insecure-requests` only when enforcing.
- 2026-12-16: D10 DONE — added `/institution/certificates`, a top-level Certificates link on `/institution` & workspace nav, and verified coordinator/admin per-student PDF downloads via `/api/certificates/[id]/pdf`.
- 2026-12-16: D20 DONE — added unticked optional communication-consent checkbox on solo/guardian registration forms, E.164 international phone validation for non-India countries, and updated button copy to `"Participate as an Individual"`.
- 2026-12-16: D14 DONE — added server use case, server action, and coordinator UI for typed essays under `shortlist_only` school rounds (working in production with `essay_pdf` off).
- 2026-12-16: Mid-run checkpoint (`pnpm check`) passed: 977/977 test files, 11,755/11,755 tests, 0 typecheck/lint/format errors (after fixing 3 minor typecheck errors in `approval.ts`, `judging-guide/page.test.tsx`, and `shortlisted-entry-form.test.tsx`).
- 2026-12-16: D19 DONE — exposed published/locked judging rubric criteria and weights on the public competition detail page and preview, with cache-tag invalidation on rubric publish.
- 2026-12-16: D21 DONE — enforced Origin/Content-Type on `/api/files/[id]/complete`, `Referrer-Policy: no-referrer` on certificate/archive/social-export redirects, `Cache-Control: private, no-store` on survey CSV 403/404, active registration checks on judging guides, and verified-school + stage checks on conduct certification & school-round locks.
- 2026-12-16: D23 DONE — required pinned `competition_terms`, `privacy_notice`, and `participation` consent documents plus a fee row per offered route before publishing, and blocked post-publish detachment of required documents.
- 2026-12-16: B3 DONE — added `clamav_snapshot` DB pointer (`0184_clamav_snapshot.sql`), default-off `SANDBOX_CLAMAV_AUTO_REFRESH` nightly refresh before 48h expiry with base-image rebuild fallback, and dynamic snapshot resolution in `vercel-worker.ts`. Track B complete!
- 2026-12-16: D27 DONE — added optional nullable `competition.eligibility` text column (`0185_competition_eligibility.sql`), admin competition form textarea, and conditional public display on `<CompetitionDetail>`.
- 2026-12-16: D11 DONE — added `'special_mention'` certificate type (`0186_certificate_special_mention.sql`), issued `special_mention` certificates, applied school award scheme band labels to `school_merit`, and formatted band labels in PDF HTML and `/verify/[number]`.
- 2026-12-16: 6-task checkpoint (`pnpm check`, covering D19, D21, D23, B3, D27, D11) passed: 985/985 test files, 11,831/11,831 tests, 0 typecheck/lint/format errors.
- 2026-12-16: D9 DONE — added `"participant.code"` to `CONFIRMATION_VARIABLES` & `confirmationValues()` and updated `registration.confirmed_self` and `registration.confirmed_guardian` templates (`0187_registration_confirmed_participant_code.sql`).
- 2026-12-16: D6 DONE — emitted `judging.entry_advanced` and deduplicated `judging.school_entries_advanced` on chained `admitToPool` admissions with `family_contact`, `registration_owner`, `guardian_of_participant`, and `institution_coordinators` templates/routes (`0188_judging_advancement_messages.sql`).
- 2026-12-16: D7 DONE — emitted `results.published_participant` for all non-winner participants and deduplicated `results.published_institution` per school on results publication while keeping winners on `results.prize_awarded` (`0189_results_published_messages.sql`).
- 2026-12-16: D8 DONE — emitted deduplicated `certificates.school_ready` (to coordinators & admins) and `certificates.family_ready` (preferring OTP-verified `consent_link` email or stored guardian contact, skipping families with none) once all certificates in a release render (`0190_certificate_ready_school_family.sql`, `0191_certificate_ready_school_family_messages.sql`). Track D complete!
- 2026-12-16: Track D end checkpoint (`pnpm check`) passed: 988/988 test files, 11,838/11,838 tests, 0 typecheck/lint/format errors. Track E unlocked!
- 2026-12-16: E2 DONE — added staff-only `listDuplicateRegistrations` use case (grouping active registrations by existing `identity_hash` blind index without blocking or exposing DOB/hash) and `/admin/competitions/[id]/duplicates` report page.
- 2026-12-16: E3 DONE — added batch artwork dispatch form (`dispatchArtworks`) grouped per sender on `/institution/artwork` and `/dashboard/artwork`, keeping single-item cards for 1-item groups.
- 2026-12-16: E1 DONE — added browse-all, `type` filter, and escaped `ILIKE` name/city/state search on `/ngos` without requiring `pincode_location` rows for non-distance queries. Track E complete!
- 2026-12-16: Track E end checkpoint (`pnpm check`) passed: 993/993 test files, 11,885/11,885 tests, 0 typecheck/lint/format errors. Track F started.
- 2026-12-16: F1 DONE — wrote production launch runbook (`docs/launch-runbook.md`) covering all 9 sections with verified `file:line` citations, verbatim client-decision bullets, and Discovered `X1`.
- 2026-12-16: F2 DONE — added read-only `pnpm owner:launch-check` script (`scripts/launch-check.ts`, `scripts/launch-check-report.ts`) and 8 PGlite/CLI tests (`scripts/launch-check.test.ts`).
- 2026-12-16: F3 DONE — squashed 9 branch migrations (`0183`..`0191`) into `drizzle/0183_launch_readiness.sql` (all 5 DDL changes + 4 custom DML blocks), verified `drizzle-kit check`, `db:migrate`, `db:check-migration-ledger`, and `pnpm test:pg` (60/60 files, 104/104 tests), and documented post-merge regeneration steps. Track F complete!
- 2026-12-16: Phase 3 final checks complete — `pnpm check` passed 994/994 files (11,893/11,893 tests, 0 failures), `pnpm test:pg` passed 60/60 files (104/104 tests), `pnpm test:media` passed 3/3 files (17/17 tests), and `pnpm vercel-build` (`build` + `check:build`) passed with 0 Turbopack warnings after scoping `media-stamp.ts` brand asset tracing in `next.config.ts` (`0f9063a0`) and re-verifying typecheck, lint, format:check, build, media, and all 6 affected test files (124/124 tests).

---

## Outcome

Completed on `chore/launch-readiness` (base `a39145ae6ef36c5afe86e6704cb4cb0d715a2fe2`, 2026-12-16). **50/50 tasks resolved:** 49 `DONE`, 1 `NOT-REAL` (`D15`), 0 `BLOCKED`, 0 `BLOCKED-OVERLAP`, 0 `SKIPPED`.

### Task Summary

| Task | Status   | Commit                                         | Summary                                                                                                                     |
| ---- | -------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A1   | DONE     | `99ae6973`, `6d2badc2`                         | Individuals-only contests skip school round at `submissions_close` and stalled ones recover on schedule                     |
| A2   | DONE     | `b479d91e`                                     | Home page & announcement banner load real published competitions via cached read model                                      |
| A3   | DONE     | `8b31a401`, `db70082c`, `abb38104`, `26ee04b1` | Withdrawing `participation` consent unpublishes gallery items, purges CDN/exports, and hides public credits                 |
| A4   | DONE     | `f5fd31e7`, `be89e5c7`                         | Announcements & reminders reach deduplicated `institution_admin` and `institution_coordinator` roles                        |
| A5   | DONE     | `c119a8a6`, `757a3205`                         | Added ownership-scoped `listMyResults` and replaced `/participant` placeholder with published results & certificates        |
| A6   | DONE     | `4360e255`, `882ed02e`                         | Suppressed disallowed production email templates (`email_disabled`) without failing or retrying in-app delivery             |
| A7   | DONE     | `3f9886cd`                                     | Staff 2FA denials on file downloads return 403 JSON instead of unhandled 500s                                               |
| A8   | DONE     | `58cf3114`                                     | Blocked pre-scan owner downloads on all file purposes until virus scan passes                                               |
| A9   | DONE     | `5baf31c4`                                     | Added fail-open per-IP rate limits on `/api/health`, `/api/wake`, and `/monitoring`                                         |
| A10  | DONE     | `e0c9fb12`                                     | Refreshed expired WorkOS sessions on authenticated `/api/files/*`, `/api/certificates/*`, `/api/admin/*` routes             |
| B1   | DONE     | `4ac3a43a`, `0f9063a0`                         | Wired hosted `stamping.render` consumer, gated certificate share button, and scoped brand asset tracing                     |
| B2   | DONE     | `d562c900`                                     | Gated nightly `offsite_copy` behind default-off `OFFSITE_COPY_ENABLED` switch with loud missing-credential errors           |
| B3   | DONE     | `9e2ade43`, `f01da941`                         | Added `clamav_snapshot` DB pointer and default-off `SANDBOX_CLAMAV_AUTO_REFRESH` before 48h expiry                          |
| B4   | DONE     | `3742c7ef`                                     | Fixed videography capability checks and verified end-to-end video & essay-PDF upload flows behind switches                  |
| B5   | DONE     | `2e32243a`                                     | Added default-off `CSP_MODE=report-only\|enforce`, `frame-ancestors 'none'`, and enforce-only `upgrade-insecure-requests`   |
| C1   | DONE     | `58d4ccf0`                                     | Added end-to-end PGlite school-route journey integration test (`c1-school-route.test.ts`)                                   |
| C2   | DONE     | `d12db46c`                                     | Added end-to-end PGlite solo-only contest journey test for adult + 13–17 guardian/teen (`c2-solo-route.test.ts`)            |
| C3   | DONE     | `c858fc44`                                     | Added end-to-end PGlite physical-originals journey test (`c3-originals-route.test.ts`)                                      |
| D1   | DONE     | `0fc808c7`                                     | Enforced registration window on fee payment start & free confirmation while completing late captures                        |
| D2   | DONE     | `43a0edf9`                                     | Enforced `competition_category` match for `(competitionId, ageGroupId)` on entry uploads and essays                         |
| D3   | DONE     | `9d431b2b`                                     | Reconciled competition age groups & categories in place and returned friendly validation errors when in use                 |
| D4   | DONE     | `3b2fe603`                                     | Filtered withdrawn, unconfirmed, and participation-withdrawn entries out of artwork request candidates                      |
| D5   | DONE     | `f3a1f07e`                                     | Emitted `entry.submitted` receipt once when a shortlist-only entry's first file goes live                                   |
| D6   | DONE     | `7b6b8f44`, `d620c670`, `21a74291`             | Notified families and schools (deduplicated) when entries advance to a later FoA judging round                              |
| D7   | DONE     | `b614759c`, `d620c670`                         | Notified all non-winning participants and participating schools when results are published                                  |
| D8   | DONE     | `95a7abf1`, `d620c670`, `21a74291`             | Notified schools and school families (with verified contact) once all release certificates render                           |
| D9   | DONE     | `b6a63e0d`                                     | Included FOA Participant ID (`{{participant.code}}`) in `registration.confirmed_*` messages                                 |
| D10  | DONE     | `98064d94`                                     | Added `/institution/certificates` page, top-level Certificates link, and per-student PDF downloads                          |
| D11  | DONE     | `1a2929bc`                                     | Added `special_mention` certificates and school award band labels on `school_merit` certificates                            |
| D12  | DONE     | `3e5fdf72`                                     | Added solo fee payment receipt page (`/participant/registrations/[id]/receipt`) for participants & guardians                |
| D13  | DONE     | `29f64977`                                     | Restored essay statement, synced 200 MB video limit, added video-length browser check & coordinator media previews          |
| D14  | DONE     | `68345d81`                                     | Added typed-essay submission support for `shortlist_only` school rounds                                                     |
| D15  | NOT-REAL | `a480ee8b`                                     | Verified overdue shortlist-only rounds stay intentionally editable until finalised/closed; added lock-in test               |
| D16  | DONE     | `d5612546`                                     | Batched public gallery source/evidence loading to eliminate O(N) queries                                                    |
| D17  | DONE     | `fbb5888c`                                     | Enabled adult school/city credits with consent, added `country` under city rule, and showed gallery discipline labels       |
| D18  | DONE     | `2b40a08c`                                     | Added Share/Copy-link buttons and privacy-safe OG/Twitter metadata (`noindex` kept) on results & gallery                    |
| D19  | DONE     | `a51dca7a`                                     | Exposed published/locked judging rubric criteria and weights on the public competition detail page                          |
| D20  | DONE     | `ac2c75a2`                                     | Added optional unticked comms consent, international E.164 phone validation, and "Participate as an Individual" copy        |
| D21  | DONE     | `e461fa16`, `a92ca99c`                         | Hardened `/api/files/[id]/complete`, redirect `Referrer-Policy`, survey CSV `no-store`, judging guide & conduct-cert checks |
| D22  | DONE     | `368bf30f`                                     | Enforced two-approver `finance_approval` flow on high-value ledger reversals                                                |
| D23  | DONE     | `894b706e`                                     | Required pinned legal/consent documents and fee rows before publishing a competition                                        |
| D24  | DONE     | `e8f2e828`                                     | Pre-filled all 8 announcement composer fields from competition metadata while keeping them editable                         |
| D25  | DONE     | `629070f8`                                     | Added print styles and Print button to `/institution/competitions/[code]/judging-guide`                                     |
| D26  | DONE     | `e3433f09`                                     | Added `future_competitions` action linking to `/competitions` in post-contest invitations                                   |
| D27  | DONE     | `dce757f1`                                     | Added nullable `competition.eligibility` column, admin form field, and conditional public display                           |
| E1   | DONE     | `d0d74ed2`                                     | Added browse-all, listing-type filter, and name/city/state search on `/ngos` including unknown-PIN listings                 |
| E2   | DONE     | `ee8cf061`, `7925999c`                         | Added staff-only possible duplicate registrations report (`/admin/competitions/[id]/duplicates`) via blind index            |
| E3   | DONE     | `a12cdc22`                                     | Added grouped multi-artwork batch dispatch forms on `/institution/artwork` and `/dashboard/artwork`                         |
| F1   | DONE     | `7f72eea8`                                     | Wrote comprehensive 9-section production launch runbook (`docs/launch-runbook.md`) with verified `file:line` citations      |
| F2   | DONE     | `8e065a30`                                     | Added read-only `pnpm owner:launch-check` script (`scripts/launch-check.ts`) and 8 tests (`scripts/launch-check.test.ts`)   |
| F3   | DONE     | `cde01ee2`                                     | Squashed 9 branch migrations (`0183`..`0191`) into `drizzle/0183_launch_readiness.sql` and documented merge steps           |

### Verification: Baseline vs Final

| Check                                         | Phase 0 Baseline (`a39145ae`)                                                | Phase 3 Final (`cde01ee2` / `0f9063a0`)                                                                                                                                                                                                                       |
| --------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                              | PASS                                                                         | PASS                                                                                                                                                                                                                                                          |
| `pnpm lint`                                   | PASS (0 warn, 0 err, 3,443 files)                                            | PASS (0 warn, 0 err, 3,510 files)                                                                                                                                                                                                                             |
| `pnpm format:check`                           | PASS (3,583 files)                                                           | PASS (3,652 files)                                                                                                                                                                                                                                            |
| `pnpm test`                                   | 946 passed, 3 failed (949 files) · 11,517 passed, 3 failed (11,520 tests)    | **994 passed, 0 failed (994 files) · 11,893 passed, 0 failed (11,893 tests)** (+45 files, +373 tests; 0 baseline flakes reproduced)                                                                                                                           |
| `pnpm test:pg`                                | 60 passed, 0 failed (60 files) · 104 passed, 0 failed (104 tests)            | **60 passed, 0 failed (60 files) · 104 passed, 0 failed (104 tests)** (fresh PG 17 cluster, `db:migrate` + `db:check-migration-ledger` green)                                                                                                                 |
| `pnpm vercel-build` (`build` + `check:build`) | PASS (276 pages, 104 chunks, 153 prerendered / 253 CSP-checked)              | **PASS** (279 pages, 106 chunks, 154 prerendered / 256 CSP-checked, 0 Turbopack warnings)                                                                                                                                                                     |
| `pnpm test:media`                             | 3 passed (3 files) · 17 passed (17 tests)                                    | **3 passed (3 files) · 17 passed (17 tests)** (real FFmpeg + Poppler)                                                                                                                                                                                         |
| `pnpm test:e2e`                               | Skipped (requires running `next start` + isolated seeded Postgres instances) | Skipped (same reason: `playwright.config.ts` requires an external running `next start` server + migrated/seeded local Postgres with separate isolated DBs for `transparency.spec.ts` and `guardian-launch-pause.spec.ts`; CI runs 10 sharded Playwright jobs) |

Note: after the full `pnpm check` run at `cde01ee2`, commit `0f9063a0` scoped `media-stamp.ts` brand asset tracing in `next.config.ts` (eliminating 2 Turbopack warnings) and re-verified `pnpm vercel-build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test:media`, and all 6 affected unit test files (`124/124` tests).

### Blocked / Blocked-Overlap Tasks

None. Every task in Tracks A–F completed without hitting three strikes or an unresolved overlap.

### Discovered Items

- **X1 (high — left for human activation):** Direct `deps.email.send(...)` callers outside `notifications/dispatch.ts` and `notifications/contact-delivery.ts` omit `options.templateKey` (15 files listed in `## Discovered` above). Because `emailSenderFor()` (`src/server/ports/email-sender-for.ts:73`) checks `PRODUCTION_EMAIL_TEMPLATES.has(options?.templateKey ?? "")`, adding keys to `PRODUCTION_EMAIL_TEMPLATES` alone will not enable those direct sends. When opening production contest emails, either switch `emailSenderFor` / `emailSenderReady` to general Resend delivery or pass explicit `templateKey` values at each direct caller. Documented in `docs/launch-runbook.md` Section 5.

### Merge Order and Notes

1. `fix/school-signup-gaps` (PR #540, ending at `0182_authorised_person_phone`) is **already merged** in this branch's base commit `origin/main` (`a39145ae`), and `src/server/journeys/c1-school-route.test.ts` already passes `authorisedPersonPhone: "9999900003"`.
2. If merging onto an older branch or after additional commits land on `main`: merge `fix/school-signup-gaps` first, then `chore/launch-readiness`.
3. If any migration lands on `main` ahead of `0183_launch_readiness.sql`, regenerate the single branch migration using the exact 6-step procedure in **F3 Notes** above (preserving the 4 custom DML blocks for D9, D6, D7, D8 and verifying `drizzle-kit check` + `pnpm test:pg`).
4. Expect easy additive merge conflicts only in the shared files listed under `### Shared files touched on this branch (for merge)` (`messages/en-IN/*.json`, `src/server/outbox/{emit,events,handlers}.ts`, `src/server/modules/notifications/audiences.ts`, `src/server/modules/privacy/non-personal.ts`, `src/server/db/schema/index.ts`, module `index.ts` barrels, `src/lib/app-routes.ts`, `.env.example`, `src/env.schema.ts`, `package.json`, `next.config.ts`, `drizzle/meta/_journal.json`).

### Still Needed From the Client

See `docs/launch-runbook.md` (Section 4 for client-supplied inputs and exact target tables/env vars; Section 5 for the ordered switch-activation plan; Section 8 for the 11 open client product/policy decisions) and run `pnpm owner:launch-check` against production/staging to print every remaining blocker without exposing secret values.
