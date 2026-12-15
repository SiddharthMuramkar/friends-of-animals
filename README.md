# Friends of Animals

The project reference for the Friends of Animals (FOA) platform: what it is, how it is built, what is done, what is left, and how to land the next ticket. Dated **2026-11-24**. Words in this file follow [`GLOSSARY.md`](GLOSSARY.md).

## Contents

1. [What this is](#what-this-is): live URLs, [status at a glance](#status-at-a-glance), [landed this session](#landed-this-session)
2. [Launch plan](#launch-plan): the owner's checklist, people, monthly costs and the gates before public sign-up
3. [Ticket board](#ticket-board): per milestone, [next tickets you can pick up](#next-tickets-you-can-pick-up), [tickets blocked on owner items](#tickets-blocked-on-owner-items)
4. [Architecture](#architecture)
5. [Domain modules](#domain-modules) and [worker jobs](#worker-jobs-and-schedules)
6. [Codebase map](#codebase-map)
7. [Database and migrations](#database-and-migrations)
8. [Local setup](#local-setup)
9. [Testing and CI](#testing-and-ci)
10. [Deploy and infrastructure](#deploy-and-infrastructure)
11. [Environment variables](#environment-variables)
12. [Owner-only blockers and the HR register](#owner-only-blockers-and-the-hr-register)
13. [How to work a ticket](#how-to-work-a-ticket)
14. [Known gaps and cleanup candidates](#known-gaps-and-cleanup-candidates)

## What this is

FOA is a non-profit in India that nurtures compassion for animals among children and young adults, through creative competitions, community, awareness, adoption and fundraising. This repo is its web platform. Schools and individuals register for competitions, pay any fees (the pilot is free), give consent (guardians for minors) and submit entries. Staff run competitions, payments, refunds, the ledger, content, safeguarding and privacy. It is one Next.js app on Vercel (Singapore, `sin1`) with an on-demand Worker woken by Vercel Queues and Schedules, and Postgres on Neon (Singapore). No server is maintained (spec [#315](https://github.com/SiddharthMuramkar/friends-of-animals/issues/315)). Most of it was written by agent swarms working tickets from GitHub issue [#55](https://github.com/SiddharthMuramkar/friends-of-animals/issues/55), the product spec.

| What                  | URL                                                                     |
| --------------------- | ----------------------------------------------------------------------- |
| Public site           | https://friendsofanimals.dev (`www.` redirects to it)                   |
| Availability (uptime) | https://friendsofanimals.dev/verify (no database)                       |
| Database readiness    | https://friendsofanimals.dev/api/health (deploy and manual checks only) |
| Error tracking        | Sentry, EU storage ([owner setup](docs/vps-exit/sentry-monitoring.md))  |
| Repo, issues, CI      | https://github.com/SiddharthMuramkar/friends-of-animals                 |

The Hostinger VPS still exists until the owner's cutover ([#323](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323)), but this code needs nothing on it: its Postgres, PgBouncer, worker, GlitchTip, Umami, Caddy and backups were removed from the repo in #322. The VPS is retired only after cutover verification and the [preservation checklist](docs/vps-exit/preservation-checklist.md).

### Status at a glance

See the [release audit](docs/release-audit.md) for the December 4 production commit, PR inventory and current launch blockers.

The documented production snapshot on 2026-11-24 was `375eb35d`, on the VPS-backed architecture. Spec #315 moves production to Vercel and a fresh Neon database at the owner's cutover (#323); until then the table below describes what the code does once deployed there. Revalidate live state and owner configuration at rollout. See [Live state](#live-state).

| Area                                                          | In production today                            | Why, and what turns it on                                                                                                                                             |
| ------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public pages (home, about, impact, competitions, blog, legal) | Works                                          | -                                                                                                                                                                     |
| `/api/health`                                                 | Works; health says `"facts":"incomplete"`      | FOA's real facts are not entered (HR-21)                                                                                                                              |
| Email sign-in                                                 | **Off**: `/sign-in` shows "Sign-in opens soon" | WorkOS production configuration and rehearsal (HR-12)                                                                                                                 |
| Google sign-in                                                | **Off** by default                             | Existing verified users only. Requires WorkOS Google OAuth setup and policy-copy approval (#509).                                                                     |
| Staff area (`/admin/*`)                                       | Nobody can use it                              | Needs sign-in, then the first super admin (HR-17, HR-18)                                                                                                              |
| Phone (SMS) sign-in                                           | Removed (#333)                                 | `sms.enabled` remains for unrelated notifications                                                                                                                     |
| Payments, refunds                                             | Every payment refused                          | No live Razorpay keys (HR-15)                                                                                                                                         |
| Uploads, entries                                              | Refused                                        | No Cloudflare R2 account (HR-13); managed scan/derivatives remain deferred (HR-35)                                                                                    |
| Guardian, minor, consent-link and paper-consent flows         | Off in code (PR #279)                          | Safeguarding sign-off and legal copy (HR-32, HR-33)                                                                                                                   |
| Email and SMS queued through the outbox                       | Refused by the Worker                          | Only the donation messages may go, through Resend once `RESEND_*` are set (ADR-0011, #505); every other email waits on #388. Legacy SMS has its own settings (HR-14). |
| Error tracking                                                | Sentry, after owner setup                      | Owner creates the EU Sentry projects ([docs/vps-exit/sentry-monitoring.md](docs/vps-exit/sentry-monitoring.md)) at #323                                               |
| Analytics                                                     | None, by decision                              | No visitor analytics (#308); Umami removed in #319                                                                                                                    |
| Content Security Policy                                       | Report-Only                                    | Enforcing it is HR-19 and a change in `src/lib/csp.ts`                                                                                                                |
| Canonical URL, sitemap, `robots.txt`                          | Use the deployed `APP_URL`                     | Vercel `APP_URL` must be `https://friendsofanimals.dev` ([Go-live](#go-live))                                                                                         |
| Database backups                                              | Neon's 7-day history                           | Restore practice on an isolated branch ([Recovery on Neon](#recovery-on-neon))                                                                                        |
| Off-site copy of files                                        | Deferred with media (#309)                     | B2 bucket and keys (HR-25); restore capability kept (`pnpm offsite:restore`)                                                                                          |
| Worker                                                        | On-demand Vercel Queues/Schedules routes       | Deployed with the app; no separate rebuild ([Outbox, relay, schedules and workers](#outbox-relay-schedules-and-workers))                                              |

### Landed this session

The first batch below was merged with `Refs #N`, so the finished issues were closed by hand on 2026-11-24 after a check against their acceptance criteria. The subsequent platform completion PRs use GitHub closing references ([Totals](#totals)).

| PR                                                                       | Ticket, unit     | What it added                                                                 |
| ------------------------------------------------------------------------ | ---------------- | ----------------------------------------------------------------------------- |
| [#282](https://github.com/SiddharthMuramkar/friends-of-animals/pull/282) | #105, unit 105-2 | Staff ledger pages (`/admin/ledger`)                                          |
| [#268](https://github.com/SiddharthMuramkar/friends-of-animals/pull/268) | #85, unit 85b-2  | Participant entry pages (`/participant/entries`)                              |
| [#264](https://github.com/SiddharthMuramkar/friends-of-animals/pull/264) | #84, unit 84a-2  | Competition announcements; migrations `0068`-`0070`                           |
| [#277](https://github.com/SiddharthMuramkar/friends-of-animals/pull/277) | #114, unit 114-1 | Read-only data inventory page (`/admin/privacy`) and per-column coverage test |
| [#266](https://github.com/SiddharthMuramkar/friends-of-animals/pull/266) | #114, unit 114-2 | Retention sweep and legal holds; migrations `0071`-`0072`                     |
| [#262](https://github.com/SiddharthMuramkar/friends-of-animals/pull/262) | #80, unit 80b    | Cancelling a competition refunds everyone; migrations `0073`-`0075`           |
| [#267](https://github.com/SiddharthMuramkar/friends-of-animals/pull/267) | #116, unit 116b  | Breach log and notices (`/admin/breaches`); migrations `0076`-`0078`          |
| [#283](https://github.com/SiddharthMuramkar/friends-of-animals/pull/283) | -                | Cleanup and this README                                                       |

PR #270 (an early #105 draft) was closed as superseded by #276, #281 and #282.

The platform completion work is tracked in [PR #285](https://github.com/SiddharthMuramkar/friends-of-animals/pull/285) (13 tickets, merged into main), and [PR #288](https://github.com/SiddharthMuramkar/friends-of-animals/pull/288) (the remaining 30 tickets, closing the parent #55 on merge). Production rollout and the HR register remain separate from these code changes.

The cleanup PR #283 removed the old agent tooling and stale docs: `docs/handoff`, `docs/specs` (the issue-factory unit plan and the HR register), `docs/agents`, `docs/brand`, `.cursor`, `.claude/skills`, `skills-lock.json`, `src/components/ui`, a few unused files (`.github/scripts/redact-bypass-cookie.py`, `src/components/site/prose.tsx`, `src/components/site/stub-page.tsx`, `src/content/competitions/welfare.ts`), the `radix-ui` and `sonner` packages, and `experimental.optimizePackageImports` in `next.config.ts`. The pending ADRs became `docs/adr/0005`-`0009`. Everything still useful from those files is in this README. Every other branch on GitHub was deleted.

## Launch plan

Written 2026-12-03 for spec [#327](https://github.com/SiddharthMuramkar/friends-of-animals/issues/327): launch one free, digital-only FOA competition (pictures and typed essays) with WorkOS as the sole deployed identity and upstream session provider. WorkOS sends authentication codes and invitations. General app email is unavailable under the WorkOS-only decision. FOA and counsel must agree on scope and how required notices and guardian flows will work before the pilot opens (#388). Direct AWS operations are excluded from the launch. These issues are the working plan; there is no other tracker, spreadsheet or checklist:

- [#327](https://github.com/SiddharthMuramkar/friends-of-animals/issues/327): the spec. Its sub-issues are the agents' build tickets.
- [#330](https://github.com/SiddharthMuramkar/friends-of-animals/issues/330): **the owner's only checklist**. Each step is a sub-issue of #330; GitHub's "blocked by" links set the order.
- [#323](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323): the cutover from the VPS to Neon, with [#324](https://github.com/SiddharthMuramkar/friends-of-animals/issues/324) as its latency gate. Follow #323, not the VPS steps written elsewhere in this README.

The [HR register](#owner-only-blockers-and-the-hr-register) is historical. Code comments still cite its IDs. Where an HR item is part of this pilot, the #330 step that covers it decides; the rest stay parked.

### The owner's route

| When                             | Owner steps (sub-issues of #330)                                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Start now, in parallel           | #388 agree on the scope of app notices · #389 save the VPS brief, decide `friendsofanimals.tech` · #390 WorkOS account (complete) · #396 protect production access |
| Ask early                        | #392 counsel, using #382's question list · #417 FOA decisions and named staff                                                                                      |
| After the build and #323 cutover | #418 connect WorkOS, verify mail and become the first super admin                                                                                                  |
| Before launch                    | #424 publish FOA's facts and the reviewed policies, invite staff · #431 approve costs, turn on file processing and certificates                                    |
| Finish                           | #433 rehearse with invented data, then tear the rehearsal down · #439 safeguarding sign-off, create the competition, open sign-up                                  |

Agents build the #327 tickets at the same time; the FOA and counsel questions don't wait for code. Each build ticket documents its own workflow or service next to its code, not here.

### People and Roles

At least these real people, named by FOA in #417. Names stay off GitHub.

| Who                            | What they do                                                                                                                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner                          | Accounts, configuration, approvals and spend. First super admin, plus content manager, competition manager and FOA verifier (#418). A super admin alone can't read safeguarding reports |
| Safeguarding lead and a deputy | Sign off the child routes and read reports (#439). #417 asks whether the owner may be the lead                                                                                          |
| Grievance officer              | Named in FOA's published facts (#424)                                                                                                                                                   |
| Judges                         | Blind judging, with Roles for their round only (#439)                                                                                                                                   |
| Results approver               | Approves results; must be a **different person** from whoever prepares them                                                                                                             |
| Certificate signatory          | Name and title printed on certificates, entered by the owner as a site fact (#431). Needs no account                                                                                    |
| Rehearsal helper               | Independent; runs the rehearsal with the owner (#433) and holds only this competition's Role                                                                                            |
| FOA's lawyer                   | Written decisions and approved wording (#392)                                                                                                                                           |

Every staff member enrols FOA's own second factor. Police checks are whatever FOA agrees in #417.

### Monthly costs

Amounts are in USD before tax. List prices checked 2026-12-03. Agree on the app-mail scope in #388. Approve the archive in #323 and hosting and processing costs in #431 before enabling paid services.

Plan for up to 2,000 monthly active users, under 200 authentication emails per day at launch, 50–125 Neon compute-unit hours, about 15 GB of private files, 1,000 image scans, and 2,000 certificate renders. Check WorkOS sending limits and measure processing usage during rehearsal.

| Service                            | Monthly estimate and source                                                                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WorkOS sign-in and invitations     | $0 at pilot volume using the included sender. A WorkOS custom domain, if approved, is $99. [Pricing](https://workos.com/pricing) · [Email delivery](https://workos.com/docs/email)                                                                                       |
| Application email (Resend)         | Resend through the Vercel Marketplace (ADR-0011), donation messages only; the owner picks the plan at install (#505). Other workflows wait on #388. [Pricing](https://resend.com/pricing) · [Marketplace](https://resend.com/docs/guides/vercel-marketplace-integration) |
| Vercel Pro and processing          | $20 base for one deploying seat, plus metered usage above included credit. Measure Queues, Sandbox, and log-drain traffic in rehearsal. [Pro plan](https://vercel.com/docs/plans/pro-plan) · [Sandbox rates](https://vercel.com/docs/sandbox/pricing)                    |
| Neon Launch                        | Roughly $6–15 for the assumed compute and small database, plus any metered restore storage or transfer. [Pricing](https://neon.com/pricing)                                                                                                                              |
| Cloudflare R2 Standard             | Under $1 for 15 GB-month with light operations and the free allowance available. [Pricing](https://developers.cloudflare.com/r2/pricing/)                                                                                                                                |
| Monitoring and private log archive | Review the current [Sentry plan limits](https://sentry.io/pricing/) and quote the signed drain, approved storage region, retention, and verification in #323. [Vercel drains](https://vercel.com/docs/drains)                                                            |

The known hosting, database, and file storage base is roughly $26–36 a month. Add the approved archive plan, metered processing, tax, and any VPS overlap. Domain renewals are annual; #389 covers the legacy domain.

### Gates before public sign-up

Sign-up stays invitation-only until every gate passes. #439 opens it, and goes back to invitation-only if a gate fails later.

1. #327's build tickets are merged and CI is green. #323's cutover and archive are verified and #324's latency gate has passed.
2. WorkOS codes and invitations work on the real domain and meet the private timing targets (#418). FOA has agreed which app workflows can open given the decision on required notices and guardian flows (#388, #439).
3. Counsel's written decisions and wording are in (#392). Only reviewed versions of the privacy notice, terms, competition terms and judge documents are published (#424).
4. File processing passes its live checks: storage, malware scan (a harmless EICAR file quarantined), images, certificate PDF with Hindi text, QR and school ZIP. The owner accepts in writing that the pilot has no off-site file copy (#431).
5. Staff are invited, enrol a second factor and hold only the Roles they need. Two different real people prepare and approve results (#424, #439).
6. One full rehearsal on isolated services with invented data passes, and its teardown is confirmed (#433). Previews never hold production credentials or data.
7. The safeguarding lead signs off in writing (#439). **Each child route opens on its own**, only with its legal and safeguarding approval. If one can't be approved, it stays off and the owner agrees a smaller pilot with FOA.
8. The owner approves the launch.

## Ticket board

The product is specified in issue [#55](https://github.com/SiddharthMuramkar/friends-of-animals/issues/55) (parent; closes with the completed platform PR) and split into tickets #56 to #135. Issues #1 to #52 are older research tasks and bug batches, all closed, and left out here.

### Words used on the board

| Word           | Meaning                                                                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Milestone      | M0 to M8. GitHub has **no milestone objects**: the milestone is the prefix of the issue title ("M2: ...").                                                                             |
| Unit           | One slice of a ticket that ships as one PR, for example 80a and 80b. Some were split again (84a-1, 84a-2).                                                                             |
| Blocked by     | GitHub's native issue dependencies, not text in the issue body. A blocker is cleared on GitHub when its issue is **closed**; this integration PR contains the dependent code together. |
| Archived draft | An early agent branch that never reached `main`. Deleted from GitHub on 2026-11-24 and kept in a local git bundle. Reference material only.                                            |
| Train          | A batch PR (`train/NNN`) that carried units into `main` during the launch run. No longer used.                                                                                         |

The board records completed code and its closing PR. A ticket marked done in PR #288 closes through that PR on merge; the earlier 50 tickets are already closed. Deployment and owner approvals are separate.

### M0: foundations

| Issue                                                                    | Title                                               | GitHub | Status                                              | Scope / notes                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------- | ------ | --------------------------------------------------- | --------------------------------------------------- |
| [#56](https://github.com/SiddharthMuramkar/friends-of-animals/issues/56) | CI on every PR                                      | closed | done (`.github/workflows/ci.yml`)                   | -                                                   |
| [#57](https://github.com/SiddharthMuramkar/friends-of-animals/issues/57) | Sign up and sign in by email one-time code          | closed | done, 57a-57c (`src/server/identity/email-code.ts`) | Production email waits on HR-12                     |
| [#58](https://github.com/SiddharthMuramkar/friends-of-animals/issues/58) | Sign in by phone one-time code (historical)         | closed | superseded by #333                                  | Phone is contact data only                          |
| [#59](https://github.com/SiddharthMuramkar/friends-of-animals/issues/59) | Scoped roles, `can()` policy, audit log             | closed | done, 59a-59b                                       | -                                                   |
| [#60](https://github.com/SiddharthMuramkar/friends-of-animals/issues/60) | Staff two-factor gate and step-up                   | closed | done ([`second-factor`](#second-factor))            | -                                                   |
| [#61](https://github.com/SiddharthMuramkar/friends-of-animals/issues/61) | Outbox and background worker                        | closed | done, 61a-61b (`src/server/outbox/`, `src/worker/`) | -                                                   |
| [#62](https://github.com/SiddharthMuramkar/friends-of-animals/issues/62) | Runtime settings screen                             | closed | done ([`settings`](#settings))                      | -                                                   |
| [#63](https://github.com/SiddharthMuramkar/friends-of-animals/issues/63) | Private file uploads, malware scan, signed delivery | closed | done, 63a-63c ([`files`](#files))                   | Production storage waits on HR-13                   |
| [#64](https://github.com/SiddharthMuramkar/friends-of-animals/issues/64) | Consent documents and consent to messages           | closed | done ([`consent`](#consent))                        | -                                                   |
| [#65](https://github.com/SiddharthMuramkar/friends-of-animals/issues/65) | Content Security Policy                             | closed | done (`src/lib/csp.ts`)                             | Report-Only in production (HR-19)                   |
| [#66](https://github.com/SiddharthMuramkar/friends-of-animals/issues/66) | Error tracking, uptime checks, 365-day logs         | closed | done, 66a-66b                                       | Private archive awaits approvals and checks in #453 |
| [#67](https://github.com/SiddharthMuramkar/friends-of-animals/issues/67) | Restore drill into a throwaway container            | closed | done; VPS-only, removed in #322                     | Neon restore rehearsal replaces it                  |
| [#68](https://github.com/SiddharthMuramkar/friends-of-animals/issues/68) | Nightly copy of R2 files to Backblaze B2            | closed | done ([`offsite-copy`](#offsite-copy))              | "Not configured" until HR-25                        |

### M1: competitions, institutions, registration and fees

| Issue                                                                    | Title                                                | GitHub | Status                                                                                                                          | Scope / notes                                 |
| ------------------------------------------------------------------------ | ---------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| [#69](https://github.com/SiddharthMuramkar/friends-of-animals/issues/69) | Message templates, inbox, channel preferences        | closed | done ([`notifications`](#notifications))                                                                                        | -                                             |
| [#70](https://github.com/SiddharthMuramkar/friends-of-animals/issues/70) | Create and publish a competition                     | closed | done, 70a-70b ([`competitions`](#competitions))                                                                                 | -                                             |
| [#71](https://github.com/SiddharthMuramkar/friends-of-animals/issues/71) | Schedule changes competition status                  | closed | done (`competitions/status-jobs.ts`)                                                                                            | -                                             |
| [#72](https://github.com/SiddharthMuramkar/friends-of-animals/issues/72) | Fees, award schemes, attached consent documents      | closed | done (`competitions/terms/`)                                                                                                    | -                                             |
| [#73](https://github.com/SiddharthMuramkar/friends-of-animals/issues/73) | Institution registration and verification            | closed | done ([`institutions`](#institutions))                                                                                          | -                                             |
| [#74](https://github.com/SiddharthMuramkar/friends-of-animals/issues/74) | Institution coordinators                             | closed | done (`institutions/coordinators/`)                                                                                             | -                                             |
| [#75](https://github.com/SiddharthMuramkar/friends-of-animals/issues/75) | Register an institution, enrol students              | closed | done, 75a-75b ([`registration`](#registration))                                                                                 | -                                             |
| [#76](https://github.com/SiddharthMuramkar/friends-of-animals/issues/76) | Import students from CSV                             | closed | done (`registration/domain/student-csv.ts`)                                                                                     | -                                             |
| [#77](https://github.com/SiddharthMuramkar/friends-of-animals/issues/77) | Bulk fee payment for an institution                  | closed | done, 77a-77c ([`payments`](#payments))                                                                                         | Live payments wait on HR-15                   |
| [#78](https://github.com/SiddharthMuramkar/friends-of-animals/issues/78) | Individual adult registration, participant dashboard | closed | done ([`participants`](#participants))                                                                                          | -                                             |
| [#79](https://github.com/SiddharthMuramkar/friends-of-animals/issues/79) | Offline payments, payments needing review            | closed | done                                                                                                                            | -                                             |
| [#80](https://github.com/SiddharthMuramkar/friends-of-animals/issues/80) | Refunds; cancelling a competition refunds everyone   | closed | done, 80a (PR #257), refund settlement (PR #280), 80b cancellation (PR #262)                                                    | Live refunds wait on HR-15; defaults on HR-34 |
| [#81](https://github.com/SiddharthMuramkar/friends-of-animals/issues/81) | Guardians and minors                                 | closed | done, 81a-81b ([`guardians`](#guardians))                                                                                       | Off in production until HR-32, HR-33          |
| [#82](https://github.com/SiddharthMuramkar/friends-of-animals/issues/82) | Separate guardian consent per purpose                | closed | done                                                                                                                            | -                                             |
| [#83](https://github.com/SiddharthMuramkar/friends-of-animals/issues/83) | Coordinators collect guardian consent                | closed | done, 83a code link (PR #274, [`consent-links`](#consent-links)), 83b signed forms (PR #275, [`consent-forms`](#consent-forms)) | Off in production until HR-32, HR-33          |

### M2: submission, rubrics, school round, notifications

| Issue                                                                    | Title                                               | GitHub          | Status                                                                                  | Scope / notes                                                          | Archived draft                                   |
| ------------------------------------------------------------------------ | --------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| [#84](https://github.com/SiddharthMuramkar/friends-of-animals/issues/84) | Announcements and deadline reminders                | closed          | done (PR #285)                                                                          | 84a announcements; 84b deadline reminders                              | `ticket/84-reminders`                            |
| [#85](https://github.com/SiddharthMuramkar/friends-of-animals/issues/85) | Image submission by an individual                   | closed          | done, 85a derivatives (PR #201), 85b-1 entry lifecycle (PR #278), 85b-2 pages (PR #268) | Production uploads wait on HR-13, HR-35                                | -                                                |
| [#86](https://github.com/SiddharthMuramkar/friends-of-animals/issues/86) | Video and essay submissions                         | closed          | done (PR #285)                                                                          | 86a video, 86b essay                                                   | `ticket/86-video`, `ticket/86-essay-sanitiser`   |
| [#87](https://github.com/SiddharthMuramkar/friends-of-animals/issues/87) | Coordinator submits for students, certifies conduct | closed          | done (PR #285)                                                                          | whole ticket                                                           | `ticket/87-coordinator-submits-for-students-and` |
| [#88](https://github.com/SiddharthMuramkar/friends-of-animals/issues/88) | Published rubrics gate the school round             | closed          | done ([`judging`](#judging))                                                            | -                                                                      | -                                                |
| [#89](https://github.com/SiddharthMuramkar/friends-of-animals/issues/89) | School round: positions, shortlist, finalise        | closed          | done (PR #285)                                                                          | 89a picks, 89b finalise                                                | `ticket/89-picks`, `ticket/89-finalise`          |
| [#90](https://github.com/SiddharthMuramkar/friends-of-animals/issues/90) | Overdue, closed-on-behalf, reopened school rounds   | Closes via #288 | done (PR #288)                                                                          | whole ticket; also registers the `school_round_shortlist_due` reminder | `ticket/90-overdue-closed-on-behalf-and`         |
| [#91](https://github.com/SiddharthMuramkar/friends-of-animals/issues/91) | Shortlist-only submission scope                     | Closes via #288 | done (PR #288)                                                                          | 91a scope, 91b journey                                                 | `ticket/91-scope`, `ticket/91-journey`           |
| [#92](https://github.com/SiddharthMuramkar/friends-of-animals/issues/92) | FOA verification of digital entries                 | Closes via #288 | done (PR #288)                                                                          | whole ticket                                                           | `ticket/92-foa-verification-of-digital-entries`  |

### M3: physical artwork and FOA judging

| Issue                                                                    | Title                                       | Status         | Units                                      | Archived draft                                                     |
| ------------------------------------------------------------------------ | ------------------------------------------- | -------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| [#93](https://github.com/SiddharthMuramkar/friends-of-animals/issues/93) | Request, dispatch, receive physical artwork | done (PR #288) | whole ticket                               | `ticket/93-request-dispatch-and-receive-physical`                  |
| [#94](https://github.com/SiddharthMuramkar/friends-of-animals/issues/94) | Verify physical artwork, record custody     | done (PR #288) | whole ticket                               | `ticket/94-verify-physical-artwork-and-record`                     |
| [#95](https://github.com/SiddharthMuramkar/friends-of-animals/issues/95) | FOA rounds, judge onboarding, assignment    | done (PR #288) | 95a rounds, 95b onboarding, 95c assignment | `ticket/95-rounds`, `ticket/95-onboarding`, `ticket/95-assignment` |
| [#96](https://github.com/SiddharthMuramkar/friends-of-animals/issues/96) | Blind scoring                               | done (PR #288) | whole ticket                               | `ticket/96-blind-scoring`                                          |
| [#97](https://github.com/SiddharthMuramkar/friends-of-animals/issues/97) | Rankings, round lock, outcomes              | done (PR #288) | whole ticket                               | `ticket/97-rankings-round-lock-and-outcomes`                       |
| [#98](https://github.com/SiddharthMuramkar/friends-of-animals/issues/98) | Chained judging levels                      | done (PR #288) | whole ticket                               | `ticket/98-chained-judging-levels`                                 |

### M4: results, certificates, gallery, social export

| Issue                                                                      | Title                                                | Status         | Units                                            | Archived draft                                             |
| -------------------------------------------------------------------------- | ---------------------------------------------------- | -------------- | ------------------------------------------------ | ---------------------------------------------------------- |
| [#99](https://github.com/SiddharthMuramkar/friends-of-animals/issues/99)   | Results approval, scheduled publishing, results page | done (PR #288) | 99a release, 99b page                            | `ticket/99-release`, `ticket/99-page`                      |
| [#100](https://github.com/SiddharthMuramkar/friends-of-animals/issues/100) | Certificates with QR verification                    | done (PR #288) | 100a module, 100b verify, 100c PDF               | `ticket/100-module`                                        |
| [#101](https://github.com/SiddharthMuramkar/friends-of-animals/issues/101) | Revoke, reissue, bulk-download certificates          | done (PR #288) | whole ticket                                     | `ticket/101-revoke-reissue-and-bulk-download`              |
| [#102](https://github.com/SiddharthMuramkar/friends-of-animals/issues/102) | Logo stamping, shareable certificate image           | done (PR #288) | whole ticket                                     | `ticket/102-logo-stamping-and-shareable-certificate`       |
| [#103](https://github.com/SiddharthMuramkar/friends-of-animals/issues/103) | Public gallery with consent gating                   | done (PR #288) | 103a pages, 103b purge, 103c reports, 103d crawl | `ticket/103-pages`, `ticket/103-purge`, `ticket/103-crawl` |
| [#104](https://github.com/SiddharthMuramkar/friends-of-animals/issues/104) | Social-media export queue                            | done (PR #288) | whole ticket                                     | `ticket/104-social-media-export-queue`                     |

### M5: money, CMS, privacy, admin, analytics

| Issue                                                                      | Title                                                  | GitHub          | Status                                                                           | Scope / notes                                                          | Archived draft                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------ | --------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| [#105](https://github.com/SiddharthMuramkar/friends-of-animals/issues/105) | Ledger with automatic postings                         | closed          | done, 105-1 backend (PRs #276, #281), 105-2 staff pages (PR #282)                | Chart of accounts waits on the accountant (HR-47)                      | -                                                |
| [#106](https://github.com/SiddharthMuramkar/friends-of-animals/issues/106) | One-time donations with receipts                       | closed          | done (PR #285)                                                                   | 106a core, 106b donate page                                            | `ticket/106-core`, `ticket/106-donate-page`      |
| [#107](https://github.com/SiddharthMuramkar/friends-of-animals/issues/107) | Recurring donations                                    | Closes via #288 | done (PR #288)                                                                   | whole ticket                                                           | `ticket/107-recurring-donations`                 |
| [#108](https://github.com/SiddharthMuramkar/friends-of-animals/issues/108) | Offline donations and 80G receipts                     | Closes via #288 | done (PR #288)                                                                   | whole ticket                                                           | `ticket/108-offline-donations-and-80g-receipts`  |
| [#109](https://github.com/SiddharthMuramkar/friends-of-animals/issues/109) | Budgets, period lock, two approvers, accountant export | closed          | done (PR #285)                                                                   | 109a lock, 109b budgets                                                | `ticket/109-lock`, `ticket/109-budgets`          |
| [#110](https://github.com/SiddharthMuramkar/friends-of-animals/issues/110) | Transparency page                                      | Closes via #288 | done (PR #288)                                                                   | 110a page, 110b journey                                                | `ticket/110-page`, `ticket/110-journey`          |
| [#111](https://github.com/SiddharthMuramkar/friends-of-animals/issues/111) | CMS pages, home sections, impact counters              | closed          | done, 111a-111b ([`cms`](#cms))                                                  | -                                                                      | -                                                |
| [#112](https://github.com/SiddharthMuramkar/friends-of-animals/issues/112) | Blog and stories                                       | closed          | done, 112a-112b                                                                  | -                                                                      | -                                                |
| [#113](https://github.com/SiddharthMuramkar/friends-of-animals/issues/113) | Contact inbox                                          | closed          | done ([`contact`](#contact))                                                     | -                                                                      | -                                                |
| [#114](https://github.com/SiddharthMuramkar/friends-of-animals/issues/114) | Data inventory and retention jobs                      | closed          | done, Inventory catalogue, 114-1 page (PR #277), 114-2 sweep and holds (PR #266) | Periods wait on counsel (HR-31); `retention.enforce` is off until then | -                                                |
| [#115](https://github.com/SiddharthMuramkar/friends-of-animals/issues/115) | Privacy rights requests, grievance queue               | closed          | done (PR #285)                                                                   | 115a requests, 115b export and erase                                   | `ticket/115-requests`, `ticket/115-export-erase` |
| [#116](https://github.com/SiddharthMuramkar/friends-of-animals/issues/116) | Safeguarding reports and breach log                    | closed          | done, 116a reports (PR #176), 116b breach log (PR #267)                          | Notices start off until HR-49, HR-50                                   | -                                                |
| [#117](https://github.com/SiddharthMuramkar/friends-of-animals/issues/117) | Admin home queues and basic reports                    | Closes via #288 | done (PR #288)                                                                   | 117a queues, 117b reports                                              | `ticket/117-reports`                             |
| [#118](https://github.com/SiddharthMuramkar/friends-of-animals/issues/118) | Cookieless web analytics (Umami)                       | closed          | done; removed in #319 (no visitor analytics, #308)                               | Obsolete                                                               | -                                                |

### M6: community, volunteers, events, campaigns

| Issue                                                                      | Title                                         | Status         | Units                                      | Archived draft                                            |
| -------------------------------------------------------------------------- | --------------------------------------------- | -------------- | ------------------------------------------ | --------------------------------------------------------- |
| [#119](https://github.com/SiddharthMuramkar/friends-of-animals/issues/119) | Community membership, engagement timeline     | done (PR #288) | whole ticket                               | `ticket/119-community-membership-and-engagement-timeline` |
| [#120](https://github.com/SiddharthMuramkar/friends-of-animals/issues/120) | Post-competition invitations                  | done (PR #288) | whole ticket                               | `ticket/120-post-competition-invitations`                 |
| [#121](https://github.com/SiddharthMuramkar/friends-of-animals/issues/121) | Clubs                                         | done (PR #288) | whole ticket                               | `ticket/121-clubs`                                        |
| [#122](https://github.com/SiddharthMuramkar/friends-of-animals/issues/122) | Ambassadors                                   | done (PR #288) | whole ticket                               | `ticket/122-ambassadors`                                  |
| [#123](https://github.com/SiddharthMuramkar/friends-of-animals/issues/123) | Volunteer applications                        | done (PR #285) | whole ticket                               | `ticket/123-volunteer-applications`                       |
| [#124](https://github.com/SiddharthMuramkar/friends-of-animals/issues/124) | Volunteer tasks, hours, certificates          | done (PR #288) | whole ticket                               | `ticket/124-volunteer-tasks-hours-and-certificates`       |
| [#125](https://github.com/SiddharthMuramkar/friends-of-animals/issues/125) | Events: publish, register, waitlist, check-in | done (PR #288) | 125a publish, 125b waitlist, 125c check-in | `ticket/125-publish`, `ticket/125-waitlist`               |
| [#126](https://github.com/SiddharthMuramkar/friends-of-animals/issues/126) | Campaign messages to consented segments       | done (PR #285) | whole ticket                               | `ticket/126-campaign-messages-to-consented-segments`      |

### M7: NGO directory and adoption

| Issue                                                                      | Title                                       | Status         | Units        | Archived draft                                              |
| -------------------------------------------------------------------------- | ------------------------------------------- | -------------- | ------------ | ----------------------------------------------------------- |
| [#127](https://github.com/SiddharthMuramkar/friends-of-animals/issues/127) | NGO directory listings and verification     | done (PR #285) | whole ticket | `ticket/127-ngo-directory-listings-and-verification`        |
| [#128](https://github.com/SiddharthMuramkar/friends-of-animals/issues/128) | Directory search by service and distance    | done (PR #285) | whole ticket | `ticket/128-directory-search-by-service-and`                |
| [#129](https://github.com/SiddharthMuramkar/friends-of-animals/issues/129) | Adoption listings                           | done (PR #285) | whole ticket | `ticket/129-adoption-listings`                              |
| [#130](https://github.com/SiddharthMuramkar/friends-of-animals/issues/130) | Adoption applications, coordinator workflow | done (PR #285) | whole ticket | `ticket/130-adoption-applications-and-coordinator-workflow` |

### M8: auctions, surveys, reports

| Issue                                                                      | Title                                        | Status         | Units                                            | Archived draft                                   |
| -------------------------------------------------------------------------- | -------------------------------------------- | -------------- | ------------------------------------------------ | ------------------------------------------------ |
| [#131](https://github.com/SiddharthMuramkar/friends-of-animals/issues/131) | Auction lots from consented artwork          | done (PR #288) | whole ticket                                     | `ticket/131-auction-lots-from-consented-artwork` |
| [#132](https://github.com/SiddharthMuramkar/friends-of-animals/issues/132) | Bidding, outbid alerts, anti-sniping         | done (PR #288) | whole ticket                                     | `ticket/132-bidding-with-outbid-alerts-and`      |
| [#133](https://github.com/SiddharthMuramkar/friends-of-animals/issues/133) | Auction payment, delivery, thank-you letters | done (PR #288) | 133a payment, 133b letters                       | `ticket/133-payment`, `ticket/133-letters`       |
| [#134](https://github.com/SiddharthMuramkar/friends-of-animals/issues/134) | Feedback surveys                             | done (PR #288) | whole ticket                                     | `ticket/134-feedback-surveys`                    |
| [#135](https://github.com/SiddharthMuramkar/friends-of-animals/issues/135) | Objective reports and social metrics         | done (PR #288) | 135a social, 135b participation, 135c objectives | `ticket/135-social`                              |

### Totals

| Status                                     | Count | Evidence                                                        |
| ------------------------------------------ | ----: | --------------------------------------------------------------- |
| Done and closed before platform completion |    37 | #56–#83, #85, #88, #105, #111–#114, #116, #118                  |
| Done and closed via PR #285                |    13 | #84, #86, #87, #89, #106, #109, #115, #123, #126–#130           |
| Done, closing via PR #288                  |    30 | Remaining tickets on this board                                 |
| Total implemented                          |    80 | All tickets #56–#135; owner rollout and production gates remain |

#80, #83, #85, #105, #114 and #116 were finished by PRs that said `Refs #N`. They were closed by hand on 2026-11-24, each with a comment listing its PRs and the owner steps still open.

The early draft branches were deleted in the 2026-11-24 cleanup; their local archive lived on the VPS and is not kept (#322).

### Next tickets you can pick up

The #55 task graph is complete in the platform completion PRs. New requests and bugs belong in their own tickets; owner-controlled rollout items remain in the register below. The old unit briefs remain available in git history before the cleanup, for example `git show 818cb442:docs/handoff/2026-11-21/units/84b/brief.md` (historical, not a working branch or migration source).

### Still blocked by unfinished tickets

None in the #55 code task graph. The code is integrated together; GitHub closes the remaining dependencies when PR #288 merges.

### Tickets blocked on owner items

IDs are from the [HR register](#hr-register-open-items).

**Owner decisions still needed before activating the affected functionality:**

| Ticket                            | Owner item                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| #115 Privacy rights requests      | HR-30: counsel's DPDP rulings (parental consent method, audit retention versus erasure, withdrawal SLA) |
| #120 Post-competition invitations | HR-58: go or no-go, and the backfill for the pilot cohort                                               |
| #128 Directory search by distance | HR-59: pin-code data licence and import; HR-60: the `earthdistance` extension, if needed                |
| #131 Auction lots                 | HR-63: may minors' work be auctioned, and the creator's share                                           |
| #133 Auction payment              | HR-64: the accountant's ruling on auction GST and payouts                                               |

**Code is built, but production activation still needs the owner:**

| Ticket                               | Owner item                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| #80, #106, #107                      | HR-15 Razorpay live KYC and keys; HR-34 refund and fee defaults                                              |
| #105, #106, #108, #109               | HR-47 the accountant's chart of accounts, receipts, export; HR-16 12A/80G for #108                           |
| #81, #82, #83 and every minors' flow | HR-32 safeguarding sign-off, HR-33 legal copy                                                                |
| #84 SMS, #58                         | HR-14 DLT registration through MSG91                                                                         |
| #85, #86, #63 uploads                | HR-13 FOA's R2 account; HR-35 managed media                                                                  |
| #114, #116                           | HR-31 retention periods; HR-48 M5 safeguarding sign-off; HR-49 breach channel and on-call; HR-50 notice copy |
| #95                                  | HR-38 police checks for judges; HR-39 judge conduct copy                                                     |
| #100, #102, #124                     | HR-42, HR-43 certificate and logo-stamping design sign-off                                                   |
| #121, #123                           | HR-55 M6 safeguarding sign-off (and HR-38 for volunteers)                                                    |

## Architecture

The platform runs only on managed services (spec #315). The website and the Worker share one Postgres database and talk only through it.

- **The website runs on Vercel**, in region `sin1` (Singapore, `vercel.json`; chosen from measurements in #307/#313). One Next.js app: pages, Server Actions and API route handlers. The live Vercel project serves only prebuilt GitHub Actions output (ADR 0001). The [pilot rehearsal](docs/pilot-rehearsal.md) uses one manually deployed, protected Preview in a separate project.
- **The Worker runs on Vercel too**, on demand. Two private Vercel Queue routes (`/api/queues/outbox`, `/api/queues/nightly`) drain the Outbox; Vercel Schedules starts one nightly run. Nothing polls (ADR 0008).
- **Postgres is Neon**, one Postgres 18 project in Singapore (AWS `ap-southeast-1`) with scale-to-zero after five minutes idle and seven days of history. The website connects as `foa_app` and the Worker as `foa_worker`, both through Neon's pooled endpoint; only the deploy workflow's migration steps use `foa_migrator` on the direct endpoint ([Database and migrations](#database-and-migrations), [plain-words guide](docs/database-guide.md)). When a Visitor opens the donation or sign-up page, the page posts once to `/api/wake` (`DatabaseWake`), which wakes a sleeping database while the form is filled in; the forms themselves open from the static shell without the database. Nothing else wakes it on a timer, and a link prefetch never does ([latency evidence](docs/vps-exit/latency.md), owner's decision of 2026-12-03).
- **Errors** go to hosted Sentry (EU). The private **Log archive** is designed to keep operational logs for 365 days, with Mumbai/India as the planned location ([Observability](#observability)).

The website writes a change and an **outbox** row in one transaction, then rings a Vercel Queue off the response path. The Worker claims the due rows and does the slow or risky follow-up: sending email, posting to the ledger.

```text
Browser ──► Vercel, sin1 (Next.js app)
              │  pages, Server Actions, /api/* route handlers
              │  as(actor).useCase(input)
              ▼
            Neon pooled endpoint ──► Neon Postgres 18 (Singapore)
              ▲  foa_app (website)          ▲ foa_worker (Worker)
              │                             │
            commit ─► Vercel Queue "foa-outbox" ─► /api/queues/outbox: Drain (claims, leases, retries)
            Vercel Schedule 03:30 IST ─► "foa-nightly" ─► /api/queues/nightly: nightly jobs
                                                          ├─► MSG91 (legacy SMS, when activated)
                                                          └─► Sentry (errors, cron check-ins)
            GitHub Actions deploy ─► foa_migrator, direct endpoint (migrations only)
```

### Stack

All versions are pinned exactly in `package.json`.

| Layer                    | Tool and version                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runtime, package manager | Node 26.x, pnpm 12.21.0                                                                                                                                                                          |
| Framework                | Next.js 16.4.6 (App Router, `cacheComponents`, `output: "standalone"`), React 19.3.0. Read `AGENTS.md`: this Next.js differs from older versions; its docs are in `node_modules/next/dist/docs/` |
| Language                 | TypeScript 7.0.2                                                                                                                                                                                 |
| Database                 | Postgres 18.7, Drizzle ORM 0.45.4 with the `postgres` 4.1.1 driver, drizzle-kit 0.31.11                                                                                                          |
| Sign-in                  | WorkOS AuthKit, @simplewebauthn 14 (FOA staff passkeys)                                                                                                                                          |
| Validation               | Zod 4.6.7                                                                                                                                                                                        |
| Background jobs          | The app's own outbox; Vercel Queue wake-ups and Schedules (#317, pending cutover)                                                                                                                |
| UI                       | Tailwind CSS 4.3.5, lucide-react, `class-variance-authority`, own components in `src/components/`                                                                                                |
| i18n                     | next-intl 4.15.1                                                                                                                                                                                 |
| Images                   | sharp 0.35.5, heic-decode 2.1.0                                                                                                                                                                  |
| Files                    | S3-compatible client for Cloudflare R2                                                                                                                                                           |
| Errors                   | @sentry/nextjs and @sentry/node 11.15.0, sending to hosted Sentry (EU)                                                                                                                           |
| Tests                    | Vitest 5.1.0 with PGlite 0.5.16, Playwright 1.65.1 with axe                                                                                                                                      |
| Lint, format             | oxlint 1.94.0 (type-aware), oxfmt 0.79.0                                                                                                                                                         |

### Decisions (ADRs)

| ADR                                                           | Decision                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [0001](docs/adr/0001-ci-e2e-and-prebuilt-deploys.md)          | CI runs E2E on its own Postgres; production deploys are prebuilt by GitHub Actions; no Vercel previews or staging               |
| [0002](docs/adr/0002-module-layout.md)                        | Server code splits into foundations and domain modules                                                                          |
| [0003](docs/adr/0003-labelled-ai-illustrations.md)            | AI illustrations are labelled                                                                                                   |
| [0004](docs/adr/0004-entry-status-values-up-front.md)         | The entry status enum holds every value from the start (see [Rule F2](#rule-f2-a-new-enum-value-ships-before-anything-uses-it)) |
| [0005](docs/adr/0005-better-auth-behind-identity.md)          | Better Auth sits behind `identity/`                                                                                             |
| [0006](docs/adr/0006-encrypted-phones-and-foa-phone-codes.md) | Phones are encrypted contacts, identity is email-only                                                                           |
| [0007](docs/adr/0007-append-only-audit-log.md)                | The audit log is append-only                                                                                                    |
| [0008](docs/adr/0008-outbox-is-the-delivery-queue.md)         | The outbox is the delivery queue; Vercel wakes the Worker                                                                       |
| [0009](docs/adr/0009-consent-is-an-event-log.md)              | Consent is an event log                                                                                                         |
| [0010](docs/adr/0010-workos-identity-provider.md)             | WorkOS verifies email and manages provider Sessions                                                                             |
| [0011](docs/adr/0011-resend-for-application-email.md)         | Resend sends application email; production opens it message by message, donation messages first                                 |

### Module layout

ADR 0002 splits server code into **foundations** and **domain modules**. It decides only where code lives and sets no import rule. Foundations do import modules: `access/can.ts` uses `modules/second-factor`, `outbox/handlers.ts` calls each module's handlers, and `identity/create-account.ts` records sign-up consent (ADR 0009).

Foundations live in `src/server/`:

| Folder           | What it owns                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `identity/`      | FOA accounts, WorkOS email sign-in and local sessions.                                         |
| `access/`        | Roles, grants, `can()`/`authorize()`, the platform policy, the super admin bootstrap.          |
| `audit/`         | `recordAudit()` and the audit log search.                                                      |
| `outbox/`        | Domain events, `emit()`, the relay, retry policy and on-demand wake/schedule adapters.         |
| `mailbox/`       | Reading the capture mailbox over HTTP (never in production).                                   |
| `observability/` | The server error reporter, the `/monitoring` tunnel, the Worker's Queue monitoring.            |
| `ports/`         | Interfaces to outside services and their adapters ([Ports and adapters](#ports-and-adapters)). |
| `seed/`          | Seed builders and seed data for local databases and tests.                                     |
| `db/`            | The Drizzle client, database URL rules, and every table in `db/schema/`.                       |
| `crypto/`        | The field cipher, blind indexes and link tokens.                                               |
| `rich-text/`     | The one sanitiser for CMS and post bodies, and typed essays (#86). A helper, not a module.     |

Domain modules live in `src/server/modules/<name>/`. Each usually has `index.ts` (its use cases), `policy.ts` (who may call them), a pure `domain/` folder, a `testing.ts` of test helpers, and tests beside the code. They are listed in [Domain modules](#domain-modules).

The App Router separates shared presentation into `(public)`, `(auth)`, `(workspace)` and `(staff)` route groups without changing URLs. Public navigation comes from `src/lib/routes.ts`; member and staff navigation comes from the existing access grants and module policies. Presentation is not an authorization boundary: the staff gate and each use case still enforce access.

### Composition root

Every read or write that runs domain logic goes through one call: `as(actor).someUseCase(input)`.

- `src/server/actor.ts` defines the **Actor**: a `visitor`, a `user` (with `userId` and `sessionId`), or `system` (`seed`, `worker` or `cli`). Visitors and users carry the request's IP and user agent.
- `src/server/deps.ts` defines `Deps`: the database, the clock and every port. `productionDeps()` builds them once from `env()`.
- `src/server/use-cases.ts` has `composeUseCases()`. Each module exports a function from context to named use cases. Two modules with the same use-case name fail type-checking.
- `src/server/app.ts` composes every foundation's and module's set. `createApp(deps)` returns `{ as(actor) }`; `as(actor)` is the production shortcut. `currentActor()` reads the session cookie and returns this request's Actor.

Tests use the same entry point with a fresh PGlite database and fakes ([Seam 1](#seam-1-use-case-tests-through-the-harness)).

### Request flow

```mermaid
flowchart TD
  B[Browser] --> H["next.config.ts headers()<br/>security headers, public CSP, noindex outside production"]
  H --> M{"matched by src/proxy.ts?"}
  M -- "signed-in tree, /consent/*,<br/>/blog/:slug, /competitions/:slug" --> P["src/request-proxy.ts<br/>no session cookie: redirect to /sign-in<br/>unknown slug: 404<br/>signed-in page: per-request nonce CSP"]
  M -- other paths --> R
  P --> R["Page (Server Component), Server Action or /api route handler"]
  R --> A["as(await currentActor()).useCase(input)"]
  A --> C["authorize(): can() reads grants from the DB<br/>+ second factor for staff roles / step-up"]
  C --> Z["zod parse: { ok: false, error: 'invalid_input' }"]
  Z --> T["db.transaction: write rows<br/>+ recordAudit() + emit() outbox rows"]
  T --> DB[(Neon Postgres, pooled)]
  DB -. "outbox rows, Queue wake" .-> W["Worker Drain: claim, run handler, retry"]
  W --> X["MSG91, R2, clamd, Razorpay, ledger"]
```

1. **Headers.** `next.config.ts` adds security headers to every response (`src/lib/security-headers.ts`). Public pages get a CSP without a nonce (`src/lib/csp.ts`). Outside production every response gets `X-Robots-Tag: noindex, nofollow`. These are fixed at build time, so `APP_ENV` must be set for `next build`.
2. **Proxy.** Next 16 renamed middleware to "proxy". `src/proxy.ts` lists the paths it runs on; the logic is in `src/request-proxy.ts`. It sends visitors without a session cookie to `/sign-in`, returns a real 404 for unknown blog and competition slugs, and gives signed-in pages a strict CSP with a per-request nonce. It does not check the session itself; the page does.
3. **Page or action.** Pages, Server Actions (`"use server"` files, usually `src/app/**/_lib/actions.ts`) and route handlers call `as(actor)`. Staff pages also sit behind the second-factor gate in `src/app/(staff)/layout.tsx`.
4. **Use case.** It calls `authorize(ctx, "<action>")`, then parses input with Zod and returns `invalid_input` with the bad field names (`src/server/input.ts`), then writes inside `ctx.db.transaction`. `recordAudit()` and `emit()` take the same transaction, so the change, its audit row and its outbox rows commit together or not at all. A refused action throws `DomainError` (`forbidden`, `enrolment_required`, `second_factor_required`, `step_up_required`; `src/server/errors.ts`). Expected outcomes, like a wrong code, are returned as results.

### Ports and adapters

A **port** is an interface to an outside service; an **adapter** implements it. `deps.ts` and the worker pick the adapter from `APP_ENV` and from which keys are set.

| Port (`src/server/ports/`)            | Adapters                                                                              | How one is picked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| email                                 | Resend, capture, unavailable                                                          | `email-sender-for.ts`: local and CI capture and never call Resend. Production sends only `PRODUCTION_EMAIL_TEMPLATES` (the four `donation.*` messages) through Resend (`email-resend.ts`, ADR-0011) when `RESEND_API_KEY` and `RESEND_REPLY_TO` are set, from `receipts@friendsofanimals.dev`, with the delivery row's id as Resend's idempotency key; every other send is refused (`EmailNotConfiguredError`). `emailSenderReady` stays false in production. WorkOS sends its authentication email through the same Resend account, configured in WorkOS (ADR-0011), not through this port. |
| sms                                   | MSG91, capture, unconfigured                                                          | `sms-sender-for.ts`: same rule with `MSG91_*`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| storage                               | R2, local disk                                                                        | `storage-for.ts`: R2 when `R2_*` are set. A local run without R2 uses disk, served by `/api/local-storage`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| malware-scanner                       | Sandbox ClamAV, clamd, local, unconfigured                                            | Production: the media consumer's Sandbox scanner (`malware-scanner-sandbox.ts`, #354) runs ClamAV in a Sandbox started from `SANDBOX_CLAMAV_SNAPSHOT_ID`, when `SANDBOX_REGION`, that snapshot, `R2_MEDIA_*` and the `scan` step of `FILE_PROCESSING` are all set; otherwise it gets `unconfiguredScanner`. Elsewhere `scannerFor()` in `deps.ts`: clamd when `CLAMD_HOST` is set. A local run without R2 uses a stand-in that flags only the EICAR test file.                                                                                                                               |
| payment-gateway                       | Razorpay, fallback (test checkout), unconfigured                                      | `payment-gateway-select.ts` ([Payment gateway](#payment-gateway)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| media                                 | hosted image processor (sharp), sharp (images), ffmpeg (videos), Poppler (essay PDFs) | Production: the media consumer gets the hosted image processor (`src/worker-media/hosted-image.ts`, sharp in a child process with a 30-second limit) once Scan is set up and `FILE_PROCESSING` also has `images`; everything else stays `unconfiguredMedia`. The app and the default Worker get `unconfiguredMedia`. The local media worker uses all three local adapters.                                                                                                                                                                                                                   |
| pdf                                   | Sandbox PDF renderer, Gotenberg, unconfigured                                         | Production: the media consumer's Sandbox PDF renderer (`pdf-sandbox.ts`, #358) runs Gotenberg in an offline Sandbox started from `SANDBOX_CERTIFICATE_SNAPSHOT_ID`, when `SANDBOX_REGION`, that snapshot and `R2_MEDIA_*` are set. Locally `GOTENBERG_URL` picks Gotenberg for the media worker and the seed. Otherwise `unconfiguredPdfRenderer`.                                                                                                                                                                                                                                           |
| sandbox-runner                        | Vercel Sandbox, fake, unconfigured                                                    | `boundedSandboxRunner(vercelSandboxProvider())` in `outbox/vercel-worker.ts`, for the media consumer's Sandbox scanner and Sandbox PDF renderer only. Tests use `fakeSandboxProvider`; `unconfiguredSandboxRunner` refuses every job. Its contract (`sandbox-runner.contract.ts`) runs against the fake and the Vercel adapter with its SDK mocked.                                                                                                                                                                                                                                          |
| errors                                | Sentry SDK                                                                            | Silent without a DSN.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| copy-bucket                           | S3 API                                                                                | The off-site copy (R2 to B2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| clock, cookies, settings, human-check | system clock, Next cookies, settings table, proof of work                             | Always the same.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Each port has a `*.contract.ts` suite. The real adapter and its fake in `src/test/fakes/` both pass it, so the fake stays faithful.

### Sign-in, sessions and the second factor

- **WorkOS handles authentication** ([ADR 0010](docs/adr/0010-workos-identity-provider.md)). WorkOS sends sign-in codes and authentication invitations. FOA verifies the resulting WorkOS identity, retains the account, consent and role checks, and never creates an account from sign-in. FOA signs up an account, saves any consent and records the welcome event and WorkOS link in one transaction.
- **Email codes:** WorkOS delivers six digits valid for 10 minutes, with three wrong guesses and three requests per minute per address. FOA also enforces its address, IP-network and daily limits in Postgres. Local and CI use a fake capture-only provider. FOA’s general sender continues to deliver app notices and guardian/consent codes.
- **Google sign-in** (#509) uses WorkOS OAuth for existing verified FOA accounts. `auth.googleSignIn` defaults to off pending policy-copy approval and owner setup. FOA account creation uses the email flow governed by `auth.signupMode`. [ADR 0010 amendment](docs/adr/0010-workos-identity-provider.md#amendment-on-2026-12-04-for-google-sign-in-509)
- **Email-only identity** (#333, ADR 0006): every User must have an email. Optional phones remain encrypted contact data with their blind index. Phone sign-up, sign-in and related limits are removed. General SMS delivery is separate. FOA-owned guardian confirmation codes remain 6 digits, 10 minutes, five wrong guesses, with their existing request allowances and the same stored hashes and secret.
- **Sessions** link each WorkOS session to one FOA session, capped at 30 days. Staff sessions use `auth.staffSessionHours` (12 by default). Refresh does not extend the FOA cap. Signing out or ending a device session deletes it locally and queues WorkOS revocation.
- **Second factor:** staff roles must enrol a TOTP app or a passkey and pass it once per session ([`second-factor`](#second-factor)). **Step-up** means passing it again within the last 10 minutes. Actions marked `stepUp(...)` in a policy need it: granting and revoking roles, changing settings, resetting a second factor, setting fees, deciding refunds.
- **Switches:** `auth.emailSignIn` can disable the configured WorkOS flow. Production requires its canonical HTTPS domain and all three WorkOS website values from one environment. The Worker uses only the WorkOS API key for revocation and approved identity erasure. Application email readiness is independent of WorkOS sign-in.

**Identity cutover and rollback.** Old Better Auth cookies cannot sign in to
the WorkOS runtime. A user signs in again with WorkOS; expired legacy Session
rows stay subject to the existing retention sweep. Migration `0174` refuses
if the old provider-credential table is nonempty, any unlinked legacy Session
is still live on the target, or another object depends on the credentials
table. It drops only the unused empty table. Local Users, linked Sessions,
guardian verification, staff factors and Step-up, and audit stay in place.

Configure the same `FOA_AUTH_SECRET` bytes for an existing database; the
deprecated `BETTER_AUTH_SECRET` name still resolves to that one key, and
conflicting values refuse startup. Keep the field encryption and blind-index
keys unchanged. The WorkOS cookie password is separate. At the fresh cutover
(#323), retain the old deployment, unchanged old database and credentials
for rollback while no new real writes could be lost. The old runtime cannot
roll back onto the migrated database.

### Roles and permissions

- `access/domain/roles.ts` lists 17 roles and 4 scope types (`global`, `institution`, `competition`, `organisation`). A **grant** is one role at one scope. `ROLE_SCOPE_TYPES` limits which scopes each role may have.
- **Staff roles:** `staff_admin`, `super_admin`, `competition_manager`, `content_manager`, `community_manager`, `finance`, `auction_manager`, `adoption_coordinator`, `safeguarding_lead`. All need the second factor. Other roles include `institution_admin`, `institution_coordinator` and `guardian`.
- `access/policies.ts` joins every module's `policy.ts` into one `POLICY`, one rule per action. **Super admin is not a wildcard**: each rule names its roles, and only `safeguarding_lead` can read safeguarding reports.
- `access/can.ts` reads the user's grants from the database on every call, so a grant or revoke takes effect at once.
- The first production super admin comes from [protected production operations](docs/production-operations.md). Later grants are made at `/admin/roles`.

### Audit log

`recordAudit()` (`src/server/audit/record.ts`) writes one row in the same transaction as the change: who acted, with which role, the entity, before and after (ids and changed fields only), and the IP and user agent. `drizzle/0005_59_audit_append_only.sql` adds triggers that refuse UPDATE, DELETE and TRUNCATE and revokes those rights (ADR 0007). Staff read the log at `/admin/audit`. Audit rows count as behaviour in tests.

### Outbox, relay, schedules and workers

- **Emit.** `emit(tx, clock, event)` (`outbox/emit.ts`) checks the payload against `EVENT_PAYLOADS` and inserts one outbox row per handler listed in `SUBSCRIBERS` (`outbox/events.ts`). Handlers are registered in `outbox/handlers.ts`. `availableAt` delays a row.
- **Relay.** `outbox/relay.ts` claims due rows with a 5-minute lease, runs the handler, and settles the row. The default policy makes 5 attempts (waits of 30 s, 1, 2 and 4 minutes), then marks the row `failed` and keeps it for staff (`outbox/retry-policy.ts`). Delivery is at least once, so **handlers must be safe to repeat**. Times come from the injected clock, so tests drive retries.
- **Queues.** Three, each with its own Queue topic (#349, `outbox/queues.ts`): the **Scan queue** (`files.scan_file`, 10-minute lease placeholder), the **Media queue** (`files.process_image`, `files.process_video`, `files.process_pdf`, `certificate.render`, `certificates.build_archive`, `stamping.render`), drained in production by the media consumer, and the default queue (every other handler), drained by the default Worker. `files.process_video` gets a 20-minute lease (`HANDLER_LEASE_MS`) instead of the default 5. See [Worker jobs and schedules](#worker-jobs-and-schedules).
- **Schedules.** The #317 Worker uses Vercel Schedules and Queues, with the seven routine jobs consolidated nightly in Asia/Kolkata time (ADR 0008); see [Worker jobs and schedules](#worker-jobs-and-schedules).
- **Worker.** In production the default Worker uses two Vercel Queue routes, and the media worker uses `/api/queues/scan` and `/api/queues/media`; they open the pooled `foa_worker` connection (`WORKER_DATABASE_URL`, checked by `validateWorkerDatabaseUrl` in `outbox/vercel-worker.ts`) and run bounded Drains. Locally, `pnpm worker:dev` (`src/worker/main.ts`) is an optional polling worker for one guarded local database, and `WORKER_QUEUE=media pnpm worker:dev` drains the Scan and `media` queues with `src/worker-media/` (image derivatives in a child process with a hard timeout, `MEDIA_TIMEOUT_SECONDS`, default 60). The VPS worker images were removed in #322.
- **Health.** The on-demand Worker has no heartbeat or independent poll. #319 removes the former `worker_heartbeat` row and `/api/health/worker` endpoint; monitoring follows actual nightly runs and exhausted Delivery retries.

### Files pipeline

1. `POST /api/files/presign` runs `requestUpload`. It checks the file's purpose, type and size and returns a presigned PUT URL to `<prefix>incoming/<id>`.
2. The browser PUTs the bytes straight to R2 (or local disk). They never pass through a Vercel function.
3. `POST /api/files/[id]/complete` runs `completeUpload`. It checks the stored object, moves it to its final key (which no upload URL names), and emits `files.file_uploaded`.
4. The media consumer's `files.scan_file` handler (Scan queue; locally the drain route or local media worker) streams the object once into clamd, a SHA-256 hash and a type sniffer. The outcome is **clean**, **quarantined** (moved to `<prefix>quarantine/<id>`, audited, never served) or **rejected** (bytes don't match the declared type; the object is deleted). The scan fails closed: with no verdict the file stays `scanning` and only its uploader can open it.
5. Clean images emit `files.processing_requested`. The media worker makes **derivatives**: rotated upright, resized, location and camera data removed. Clean videos emit `files.video_processing_requested`: the media worker's ffmpeg checks the length (ffprobe), then makes an H.264/AAC MP4 at most 1080p and a JPEG poster, with no metadata (#86). Clean essay PDFs emit `files.pdf_processing_requested`; the media worker renders their visible pages into `pdf_clean`, a fresh raster-only PDF with no source metadata, annotation, attachment, hidden text or active objects (#96). A clean file with no media work emits `files.file_ready`. Entries and blog images follow these events.
6. Delivery: `getFileDownloadUrl` checks `can()` and the file's status, then returns a signed GET URL valid for 5 minutes. Files are never public, except post images copied to the public bucket.

Production media and certificate rendering are deferred (#318): the default Worker never claims Scan or media work, and the media consumer (#349) claims only work whose processing is set up, today only the Institution certificate ZIP once its storage key is set. Certificate PDFs use the Gotenberg port and are only marked rendered after bytes are successfully stored. See [Uploads and media](#uploads-and-media) for future activation.

### Notifications pipeline

Producers never send messages themselves. They emit a domain event, and the `notifications.dispatch` handler looks up **message routes** (database rows) for that event. For each recipient it reads contacts, **channel choices**, consent for News and updates, and the `sms.enabled` setting. Then it renders the **message template** (wording staff edit at `/admin/templates`) and delivers in-app (an inbox row), by email or by SMS (`modules/notifications/dispatch.ts`). A unique key on (event, template, recipient, channel) stops a message going twice. Recipients without an account (principals, invitees, contact-form senders, announcement contacts) go through their own handlers or `contact-delivery.ts`. Outside production every email and SMS lands in the **capture mailbox** table instead ([Signing in locally](#signing-in-locally)).

### Payment gateway

The `payment-gateway` port has a Razorpay adapter (`ports/razorpay/`) and a fallback with a built-in **test checkout**. `payment-gateway-select.ts` picks one:

| `APP_ENV`  | Razorpay keys     | Adapter                             |
| ---------- | ----------------- | ----------------------------------- |
| production | `rzp_live_`       | Razorpay                            |
| production | test keys or none | none: every payment is refused      |
| rehearsal  | `rzp_test_`       | Razorpay in test mode (#504)        |
| rehearsal  | live keys or none | none: a rehearsal takes no money    |
| other      | `rzp_test_`       | Razorpay in test mode               |
| other      | `rzp_live_`       | none: real money only in production |
| other      | none              | fallback with the test checkout     |

"Rehearsal" is the protected [Preview rehearsal](docs/pilot-rehearsal.md): `APP_ENV=production` on Vercel's Preview target (`VERCEL=1`, `VERCEL_ENV=preview`, `ports/preview-rehearsal.ts`), the website and the Worker alike. It proves donations end to end in Razorpay test mode; Vercel Production still refuses test keys.

`POST /api/webhooks/razorpay` receives webhooks. The proxy does not match `/api`, so there is no session check there; the signature authorises it. Every signal (the Checkout return or a webhook) is checked against the gateway's own record of the order before anything is confirmed. Refunds go out from the worker. Captures and refunds are posted to the ledger by outbox handlers. Details: [`payments`](#payments), [`ledger`](#ledger).

### Field encryption and blind indexes

`src/server/crypto/field-cipher.ts` encrypts personal-data columns with AES-256-GCM, a fresh IV per value and the column name bound in. Stored values look like `v<version>:<iv>:<ciphertext>:<tag>`. Keys come from the versioned ring `FIELD_ENCRYPTION_KEYS`. A **blind index** (`blind-index.ts`) is an HMAC-SHA-256 of the normalised value under `FIELD_HMAC_KEY`, so a row can be found (for example a user by phone) without storing the value readably. `ci` and production refuse to start without both keys; other environments fall back to public development keys (`crypto/keys.ts`). `link-token.ts` makes 256-bit link tokens and stores only their SHA-256 hash. Column rules are in [Encrypted columns and the data inventory](#encrypted-columns-and-the-data-inventory); key handling is in [The field-key rule](#the-field-key-rule).

### Observability

- **Errors.** After coordinated cutover (#308, #319, #323), hosted Sentry Developer Free (EU/Frankfurt) replaces the VPS collector. Keep the required app `NEXT_PUBLIC_SENTRY_DSN` at build and runtime and the separate Worker `SENTRY_DSN` at runtime. Server reports through `src/instrumentation.ts`, which starts the SDK without holding up a new instance's first request (reports made meanwhile are queued, `src/server/ports/errors-deferred.ts`); browser lazily posts to same-origin `POST /monitoring`. Worker reports exhausted Delivery retries and actual nightly run failures. All SDKs use the existing scrubber, with no tracing, replay or extra data collection; a collector outage never blocks work.
- **Availability.** One owner-email Sentry uptime monitor checks the dynamic, DB-free `/verify` page behind the proxy every five minutes. The GitHub backup probe requires exact HTTP 200. `/api/health` checks the database and organisation facts only for deployments, CI and manual diagnosis, not routine polling. One Sentry cron monitor observes actual nightly Delivery work starting and ending, with missed-run and failure alerts. See [owner setup and verification](docs/vps-exit/sentry-monitoring.md).
- **CSP reports** go to `POST /api/csp-report`. Each becomes one categorical log line without report URLs or bodies; the app stores no report data. `ci` and production send the CSP **Report-Only**; local runs enforce it.
- **Visitor statistics.** None. Umami's tracker, settings and proxy are retired, with no replacement; domain records and reports are unchanged.
- **Logs.** The **Log archive** is designed for the privacy policy's 365-day retention. A standalone receiver verifies the Vercel Log drain's raw-body signature, project and reported environment, sanitizes entries, and encrypts batches before writing to approved private storage. The [runbook](infra/log-archive/README.md) describes provider approval, expiry, legal holds, retrieval and synthetic checks (#453). App code logs error classes and Postgres codes only (`errorSummaryForLogs`) and templates paths with link tokens (`stripQuery`). Preserve required VPS journald logs at cutover (#323).

### Internationalisation

next-intl runs without locale routing. One locale, `en-IN`, time zone `Asia/Kolkata` (`src/i18n/`). UI strings are JSON files per area in `messages/en-IN/`. oxlint's `react/jsx-no-literals` rule (`.oxlintrc.json`) fails any literal string in `src/**/*.tsx`, including `alt`, `aria-label`, `title` and `placeholder`; tests are exempt. New pages add their own messages file.

### `APP_ENV`

`APP_ENV` (`src/env.schema.ts`) selects application behaviour. A Vercel deployment uses `production`, including the protected pilot rehearsal. `local` is for development and CI's main E2E server. `ci` is a production-shaped loopback run with stand-in providers and closed launch gates. WorkOS and Razorpay check Vercel's deployment target separately: the Preview rehearsal takes WorkOS staging keys, controlled inboxes and Razorpay test keys, and Production refuses all three.

| Behaviour                                         | local                 | ci           | production                                                          |
| ------------------------------------------------- | --------------------- | ------------ | ------------------------------------------------------------------- |
| Email and SMS                                     | capture               | capture      | Donation email only, through Resend (ADR-0011). SMS requires MSG91. |
| Capture mailbox and drain APIs                    | with token            | mailbox only | 404                                                                 |
| CSP                                               | enforced              | Report-Only  | Report-Only                                                         |
| `noindex`                                         | yes                   | yes          | no (indexable, HSTS `includeSubDomains`)                            |
| Field keys, `FOA_AUTH_SECRET`                     | dev defaults          | required     | required (and a Sentry DSN)                                         |
| `pnpm db:seed`                                    | yes (local host only) | refused      | refused                                                             |
| Code and contact rate limits per IP               | loose                 | normal       | normal                                                              |
| Guardian flows, consent links                     | on                    | off          | off                                                                 |
| Paper consent forms (`consent_form` file purpose) | on                    | on           | off                                                                 |
| `/account/files` demo, test upload purposes       | on                    | on           | 404 / refused                                                       |
| Sample content placeholders                       | shown                 | shown        | hidden                                                              |
| Storage key prefix                                | `local/`              | `ci/`        | none                                                                |
| Visitor statistics                                | off                   | off          | off                                                                 |

## Domain modules

Each module lives in `src/server/modules/<name>/` and follows the layout in [Module layout](#module-layout). Each entry below lists:

- **Tables** it writes (`src/server/db/schema/<file>.ts`).
- **Use cases** that `as(actor)` exposes (from `index.ts`).
- **Who may call** (from `policy.ts`; roles in [Roles and permissions](#roles-and-permissions); `stepUp(...)` means a second factor passed in the last 10 minutes).
- **Pages** under `src/app/` that call them.
- **Events** it emits (`src/server/outbox/events.ts`). The handler for each is in [Worker jobs and schedules](#worker-jobs-and-schedules).

### Modules at a glance

| Module                                                                   | Purpose                                                                                                                        | Tickets                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| [`adoption`](#adoption)                                                  | Animals a verified directory listing offers for adoption: drafts, photos, publishing, the public browse and animal pages       | #129                    |
| [`announcements`](#announcements)                                        | A competition manager writes, previews and sends an announcement to a competition's registrants                                | #84                     |
| [`breaches`](#breaches)                                                  | The staff breach log, its timeline, and notices to affected people and the authority                                           | #116                    |
| [`campaigns`](#campaigns)                                                | A community manager sends a message to a consented segment; every message carries a withdrawal link                            | #126                    |
| [`community`](#community)                                                | Private profiles, engagement ladder and timeline, eligible adult ambassador applications and reviewed decisions                | #119, #122              |
| [`cms`](#cms)                                                            | Editable site documents with drafts and published revisions, and blog posts                                                    | #111, #112              |
| [`codes`](#codes)                                                        | Human-facing codes such as the Institution ID `FOA-I-8H3TZ`. Helper, no use cases                                              | #73                     |
| [`competitions`](#competitions)                                          | Create, publish, list and cancel competitions; status jobs and guards; fees, award schemes, pinned consent versions (`terms/`) | #70, #71, #72, #80, #88 |
| [`consent`](#consent)                                                    | Versioned consent documents and the consent event log, for adults and for a guardian's child                                   | #64, #82                |
| [`consent-forms`](#consent-forms)                                        | A school uploads signed paper consent forms; FOA staff review them                                                             | #83                     |
| [`consent-links`](#consent-links)                                        | A school sends a guardian a consent link answered after a one-time code                                                        | #83                     |
| [`contact`](#contact)                                                    | The public contact form and the staff contact inbox                                                                            | #113                    |
| [`directory`](#directory)                                                | NGO directory listings: registration, staff verification, representatives' edits and documents, public page and search         | #127, #128              |
| [`donations`](#donations)                                                | One-time online donations, their gapless receipts behind 7-day links, finance's donation pages                                 | #106                    |
| [`events`](#events)                                                      | Event and campaign publication, member registration, capacity, FIFO waitlist, check-in and reminders                           | #125                    |
| [`entries`](#entries)                                                    | A participant's entry in a competition and its uploaded picture                                                                | #85                     |
| [`files`](#files)                                                        | Uploads, the malware scan, image derivatives, signed delivery                                                                  | #63, #85                |
| [`guardians`](#guardians)                                                | Guardians, the children they manage, teen logins, guardian requests                                                            | #81                     |
| `institution-submissions`                                                | The school route's submission roster and conduct certification                                                                 | #87                     |
| [`institutions`](#institutions)                                          | Institution registration and verification; coordinator invitations (`coordinators/`)                                           | #73, #74                |
| [`judging`](#judging)                                                    | Rubrics per discipline, the school-judging guard, the judging guide                                                            | #88                     |
| [`ledger`](#ledger)                                                      | Double-entry postings, manual entries, reversals, period lock, two approvers, budgets, the accountant's export                 | #105, #109              |
| [`notifications`](#notifications)                                        | Message templates and routes, dispatch, the in-app inbox, channel choices                                                      | #69                     |
| [`offsite-copy`](#offsite-copy)                                          | The nightly copy of production files from R2 to Backblaze B2, and the restore                                                  | #68                     |
| [`participants`](#participants)                                          | The individual route: an adult, or a guardian for a child, registers and pays                                                  | #78, #81                |
| [`payments`](#payments)                                                  | Payment batches, Checkout, the gateway webhook, offline payments, review cases, refunds                                        | #77, #79, #80           |
| [`privacy`](#privacy)                                                    | The data inventory, its admin page, the retention sweep and legal holds                                                        | #114                    |
| [`privacy/requests`](#privacy-requests)                                  | Rights requests (access, correction, erasure), the grievance queue, data exports and erasure                                   | #115                    |
| [`public-forms`](#public-forms)                                          | Shared guards for public forms: proof-of-work human check, per-sender rate limits                                              | #113                    |
| [`registration`](#registration)                                          | An institution registers for a competition and enrols students, one by one or from CSV; confirmation after payment             | #75, #76, #77           |
| [`reminders`](#reminders)                                                | Named reminders before a deadline, to whoever still owes it when each one runs                                                 | #84                     |
| [`safeguarding`](#safeguarding)                                          | The public "report a concern" form and the safeguarding lead's queue                                                           | #116                    |
| [`school-round`](#school-round)                                          | A school's round: judging panel, shortlist and school positions per category, finalising                                       | #89                     |
| [`second-factor`](#second-factor)                                        | Staff TOTP and passkeys, step-up, staff session lifetimes                                                                      | #60                     |
| [`settings`](#settings)                                                  | Runtime settings a super admin changes without a deploy                                                                        | #62                     |
| [`volunteers`](#volunteers)                                              | Age-gated applications, guardian approval, volunteer tasks, approved service hours and service certificates                    | #123, #124              |
| [`auctions`](#auctions)                                                  | Consent-gated artwork lots, live bids, winner payments, ledger and delivery                                                    | #131–#133               |
| [`certificates`](#certificates-100)                                      | Numbered certificate issuance, private PDFs, QR verification, corrections and institution archives                             | #100, #101, #124        |
| [`gallery`](#gallery-103)                                                | Consent-gated curated gallery, safe thumbnails, moderation and immediate withdrawal                                            | #103                    |
| [`physical-artwork`](#physical-artwork)                                  | Physical artwork request, dispatch, intake, verification and custody                                                           | #93, #94                |
| [`reports`](#reports-117)                                                | Role-scoped work queues and aggregate competition/objective report exports                                                     | #117, #135              |
| [`results`](#results-99)                                                 | Immutable two-person approved results and publication lifecycle                                                                | #99                     |
| [`stamping`](#stamping-102)                                              | Safe approved-logo and tiles derivatives, share images and private export assets                                               | #102                    |
| [`transparency`](#transparency)                                          | Published-ledger financial transparency and impact totals                                                                      | #110                    |
| [`verification`](#verification)                                          | Digital entry verification queue and decision workflow                                                                         | #92                     |
| [`social-export`](#social-export-104)                                    | Consent-gated manual social queue, editable captions and stamped downloads                                                     | #104                    |
| [`clubs`](#clubs-modulesclubs-121-m6)                                    | Verified-institution club applications, decisions and membership activity                                                      | #121                    |
| [`invitations`](#post-competition-invitations-modulesinvitations-120-m6) | Consented post-competition invitations and idempotent pilot backfill                                                           | #120                    |
| [`surveys`](#surveys-134)                                                | Competition feedback invitations, one response per person and aggregate reporting                                              | #134                    |

### adoption

Animals a verified directory listing (#127) offers for adoption (#129). Applications and the adoption coordinator's workflow (#130) build on it.

- **Tables** (`adoption.ts`): `adoption_listing` (points at `directory_listing.id`; slug, name, species, breed, sex, size, colour, `birth_month` (the first of the estimated month, never an age), sterilised, about, health and vaccination notes, adoption conditions, state key, city, `city_key`, pin code, status, `published_at`, `closed_at`, `created_by_user_id`); `adoption_listing_photo` (a file of purpose `adoption_photo`, its gallery position and text alternative; goes with its file). Every enum has all its values from the start (ADR 0004).
- **States** (`domain/status.ts`, the transition table): new → `draft` (representative); `draft` → `published` or `withdrawn`; `published` → `on_hold` or `withdrawn`; `on_hold` → `published` or `withdrawn` (representative); `published` or `on_hold` → `adopted` (coordinator only, #130). `adopted` and `withdrawn` are final. One writer, `transitionAdoptionListing(ctx, tx, { listingId, to, by, actorRole })`, locks the row, checks the table, stamps `published_at` (first publication only) and `closed_at`, and writes the audit row `adoption.listing_<published|held|resumed|withdrawn|adopted>`.
- **Rules:** only a representative of a **verified** directory listing creates, edits, adds photos, publishes or resumes (`directory_not_verified` otherwise); holding, withdrawing and removing a photo are always allowed. Publishing needs at least one ready photo (scanned clean and resized); a public animal keeps its last ready photo. Up to 8 photos, each with a text alternative of 1 to 150 characters. Text is plain (no HTML), so #111's sanitiser isn't needed. The slug is made once from name, species and city and never changes.
- **Public:** browse lists `published` animals of `verified` directory listings, newest first by `published_at`, in keyset pages of 24, filtered by species, age band (from `birth_month` and the clock), sex, size, state, city (case-insensitive) or PIN code, and sterilised. An animal's page also opens `on_hold` or `adopted`, with a notice. Suspending or withdrawing the directory listing hides every animal at once with no adoption row changed.
- **Photos:** the original is never public. `/media/adoption/<photoId>/<kind>` (`thumb_320`, `display_800`, `display_1600`) streams the resized copy from private storage through `readAdoptionPhoto`: to anyone while the animal's page is public (`Cache-Control: public, max-age=300`), otherwise only to its representatives (`private, no-store`). Same origin, so the CSP needs no storage host. Read models carry photo ids and copy sizes, never a storage key.
- **Use cases:** `createAdoptionListing`, `updateAdoptionListing`, `requestAdoptionPhotoUpload`, `describeAdoptionPhoto`, `removeAdoptionPhoto`, `publishAdoptionListing`, `holdAdoptionListing`, `resumeAdoptionListing`, `withdrawAdoptionListing`, `listAdoptionListings`, `getAdoptionListingForOwner` (`adoption.listing.manage`: `organisation_representative` at `organisation:<directoryListingId>`; staff are refused); `browseAdoptableAnimals`, `getAdoptableAnimal`, `adoptableAnimalSlugs`, `readAdoptionPhoto` (`adoption.listing.read_public`: anyone).
- **Pages:** public `/adopt` (filters in the query string, a plain GET form) and `/adopt/[slug]` (read fresh so erasure cannot leave a cached public projection; `src/proxy.ts` answers any slug without a public page with a 404); representatives' `/organisation/[id]/adoptions`, `/new`, `/[adoptionId]`, `/[adoptionId]/edit`. Every adoption page shows the FOA-facilitates disclaimer (`AdoptionDisclaimer`, from the two layouts; HR-61 copy).
- **Events:** none of its own; withdrawing an animal closes its open applications (#130).
- **Retention:** the animal's location columns and `created_by_user_id` are listed under `directoryListings` (an adoption listing lives with its directory listing; HR-31). A removed photo's file stays private until retention removes it.
- **Seed:** `seedAdoption` (after `seedDirectory`): six published animals over four species and three cities, a draft, an on-hold and an adopted animal on the seeded NGO and rescuer, and one hidden on the suspended foster home; photo copies made from FOA's sample illustrations, labelled as such.
- **Tests:** `create.test.ts`, `lifecycle.test.ts`, `public-read.test.ts`, `lifecycle.pg.test.ts`, `domain/*.test.ts`, `src/server/seed/adoption.test.ts`, `src/proxy.adoption.test.ts`, `src/components/adoption/disclaimer.test.tsx`; E2E `129-adoption.spec.ts`.

#### adoption applications (#130)

An adult applies to adopt a published animal; FOA's **adoption coordinator** reviews it, puts the applicant in touch with the listing organisation and records the outcome. Code in `src/server/modules/adoption/applications/`, use cases joined through `adoptionApplicationsUseCases`.

- **Tables** (`adoption-applications.ts`): `adoption_application` (animal, applicant, the participant profile the date of birth came from; encrypted date of birth, phone, address, answers and the coordinator's outcome reason; the contact-sharing consent event; status, `contact_shared_at`, `decided_by_user_id`, `closed_at`; one open application per person per animal, a partial unique index); `adoption_story` (one per application: plain text, status, the story consent event, who published it). Both enums hold every value from the start (ADR 0004).
- **States** (`domain/application-status.ts`, the transition table, one writer `applications/move.ts`): `submitted` → `under_review` (coordinator) → `in_contact` (coordinator; audited `adoption.contact_shared`) → `adopted` (coordinator). The coordinator ends it `not_matched` (from review or contact) or `declined` (from any open status) with a reason staff keep and no message quotes. The applicant withdraws any open one (`withdrawn`). The platform closes open ones `listing_closed` when another application is adopted or the representative withdraws the animal. Closed statuses never reopen. Every move writes `adoption.application_status_changed` (ids and statuses only).
- **Rules:** only adults: the age comes from the applicant's participant profile when they have one (a linked teen's is the one their guardian entered, so a teen is always refused), else the date they type, against `adoption.minAdopterAgeYears` (18, never lower; HR-62). Refusals, in order: `listing_not_open`, `own_listing` (a representative of the organisation), `date_of_birth_required`, `under_min_age`, `already_applied`. Applying records consent `adoption_contact_sharing` on its current document in the same transaction (`consent_unpublished`/`consent_outdated` otherwise), and takes a share lock on the animal's row, so an adoption being recorded makes it wait and then refuse (`apply.pg.test.ts`). Recording `adopted` moves the animal to `adopted` through #129's `transitionAdoptionListing` and closes its other open applications, all in one transaction.
- **Who sees what:** the applicant reads their own (`adoption.application.view_own`, owner). The coordinator, global or scoped to `organisation:<directoryListingId>`, reads the queue and every detail and moves applications (`adoption.application.review`, `.move`; second factor). The organisation's representatives read their animals' applications (`adoption.application.owner_read`): status and dates only, plus the applicant's name, phone, address and answers while `in_contact` or `adopted`.
- **Success stories:** the adopter of an `adopted` application writes one (20 to 2,000 characters), giving consent `adoption_success_story`; it stays a draft until the coordinator publishes it, which needs that consent to stand. Withdrawing the consent (`withdrawSuccessStoryConsent`) withdraws every story of theirs in the same transaction. `/adopt/stories` shows the animal, the organisation and the words, never the adopter.
- **Use cases:** `adoptionApplicationForm`, `applyToAdopt`, `withdrawAdoptionApplication`, `myAdoptionApplications`, `myAdoptionApplication`, `submitSuccessStory`, `withdrawSuccessStoryConsent` (signed in, own); `listAdoptionApplications`, `getAdoptionApplication`, `startAdoptionReview`, `putAdopterInContact`, `recordAdoptionOutcome`, `publishSuccessStory` (coordinator); `listApplicationsForAdoptionListing` (representative); `listPublishedSuccessStories` (anyone).
- **Pages:** `/adopt/[slug]` links to `/dashboard/adoptions/apply/[slug]`; `/dashboard/adoptions`, `/dashboard/adoptions/[id]`; staff `/admin/adoptions`, `/admin/adoptions/[id]`; representatives' `/organisation/[id]/adoptions/[adoptionId]/applications`; public `/adopt/stories` (read fresh to respect directory erasure; the proxy lets it through). Every one shows the disclaimer.
- **Events:** `adoption.application_<submitted|under_review|in_contact|adopted|not_matched|declined|withdrawn|listing_closed>` → `notifications.dispatch`, audiences `adoption_applicant`, `adoption_listing_representatives` (every step; no message names the applicant or carries their contact) and `adoption_coordinators` (submitted and withdrawn, in-app). Templates and routes: `drizzle/0112_130_adoption_application_messages.sql` (HR-61 copy).
- **Retention:** `adoptionApplications` deletes a closed application with its story 730 days after it closed, unless its story is published (`privacy/policies/adoption.ts`; HR-31).
- **Migrations:** `0110_130_pre_adoption_consent_purposes` (rule F2), `0111_130_adoption_applications`, `0112_130_adoption_application_messages`.
- **Seed:** `src/server/seed/adoption-applications.ts`: coordinator Ravi Menon (`adoption-coordinator@example.test`, seed authenticator), Kiran Joshi's application on Seed Bruno waiting for review, Farah Khan in contact about Seed Rani, Leela Pillai's adoption of Seed Moti with a published story. The consent seed publishes draft consent texts (`src/content/legal/adoption-consents.ts`); production has none until FOA publishes them, so applying is refused there until then.
- **Tests:** `applications/{apply,coordinator,messages,stories}.test.ts`, `applications/apply.pg.test.ts`, `domain/{application-status,application-eligibility,application-input,success-story}.test.ts`, `src/server/seed/adoption-applications.test.ts`; E2E `130-adoption-applications.spec.ts`.

### announcements

A competition manager writes, previews and sends an announcement to a competition's confirmed registrants (84a-1 audience, 84a-2 delivery).

- **Recipient selection** (`load-audience.ts`, `domain/audience.ts`): coordinators, participants and guardians (a minor's message goes to the guardian). Each address gets one delivery per channel. Shared with [`reminders`](#reminders), which passes the registrations that owe a deadline; `delivery-plan.ts` (`loadRosterDeliveryPlan`) and `roster-delivery.ts` (`deliverToRoster`) are shared the same way.
- **Table** `announcement` (`src/server/db/schema/announcements.ts`): structured plain-text sections, never HTML; encrypted help contacts; `status` `draft` or `sent`; `revision` for optimistic edits; `sent_by`, `sent_at` and `recipient_count` stamped on send (check `announcement_sent_stamped`). Who received it is in `message_delivery`.
- **States** (`domain/status.ts`): `draft` → `sent`, final. A correction is a new announcement.
- **Use cases:** `createAnnouncement`, `updateAnnouncement`, `getAnnouncement`, `listAnnouncements`, `previewAnnouncement`, `sendAnnouncement`.
- **Who may call:** `announcement.manage`, a competition manager for that competition or one with a global grant.
- **Pages:** `/admin/competitions/[id]/announcements`, `.../new`, `.../[announcementId]`.
- **Events:** `competition.announcement_sent` → `announcements.fan_out` (`fan-out.ts`), which plans the audience again at send time, then delivers in-app through `notifications/dispatch.ts` and by email or SMS through `notifications/contact-delivery.ts`. The worker gained a `blindIndex` dependency for this.
- **Migrations:** `0068_84_pre_enum_message_delivery` (adds `sending`, rule F2), `0069_84_announcements`, `0070_84_announcement_messages`.
- **Tests:** `announcements-*.test.ts`, `domain/*.test.ts`, `tests/e2e/84-announcements.spec.ts`.

### breaches

The personal-data breach log (#116b).

- **Tables** (`src/server/db/schema/breaches.ts`): `breach_record` (status, severity `critical`/`high`/`medium`/`low`, containment and notice stamps), `breach_timeline_event` (append-only by trigger, `drizzle/*_116_breach_timeline_append_only.sql`), `breach_notification`, `breach_fan_out` (cursor of the paged fan-out), `breach_unreachable` (who couldn't be told, and why).
- **States** (`domain/breach-status.ts`): `open` → `contained` or `notified`; `contained` → `notified` or `closed`; `notified` → `closed` (a `contain` there only stamps the time); `closed` is final. Closing from `contained` needs a no-notice reason and nothing pending; closing from `notified` needs containment.
- **Use cases** (`use-cases.ts`): `recordBreach`, `updateBreach`, `addBreachTimelineEvent`, `containBreach`, `listBreaches`, `getBreach` (super admin, staff admin); `notifyAffectedUsers`, `notifyAuthority`, `closeBreach` (the same, with step-up).
- **Pages:** `/admin/breaches`, `/admin/breaches/[id]`.
- **Events:** `breach.fan_out_requested` → `breaches.fan_out` (one page of accounts per delivery, next cursor saved in the same transaction); `breach.principal_notice` → `notifications.dispatch` (audience `breach_recipient`); `breach.authority_notice` → `breaches.send_authority_notice`.
- **Authority notice:** emailed only when the setting `breach.authorityEmail` is set, which waits for counsel (HR-49). Until then staff file it by hand and record the authority's reference (stored encrypted, `authority.ts`).
- **Retention:** kept while open and 5 years after closing (`retention-policy.ts`, HR-31). The retention sweep runs it as `BREACH_RECORDS` (`privacy/policies/module-owned.ts`): a closed breach is deleted 5 years after closing unless its lead or a timeline author is under a legal hold.
- **Tests:** `breach-log.test.ts`, `notify.test.ts`, `notify.pg.test.ts`, `authority.test.ts`, `authority.pg.test.ts`, `policy.test.ts`, `retention-policy.test.ts`; E2E `116-breach-log.spec.ts`.

### campaigns

A community manager writes a message once, previews who its segment reaches, and sends it through the outbox (#126). Words: a **campaign** goes to a **segment**; each message carries a **withdrawal link**.

- **Segment** (`domain/segment.ts`): optional criteria over data that exists today. `roles` (a grant of any of guardian, institution authorised person or coordinator, judge, volunteer, organisation representative, at any scope), `competitionIds` (registered themselves, a child registered, or an institution they look after registered) and `cities` (their own profile's, their child's, or their institution's; compared without case or extra spaces). AND across criteria, OR within one; empty is everyone. Consent is never a criterion: the planner applies it to every segment.
- **Consent gate** (`domain/audience.ts`, `load-audience.ts`): an adult is in only while their own `messages` consent is given (never answered counts as no). A child (a guardian-kept profile) is in only while the guardian's `communications` consent for the child is given, and the message goes to that guardian while they still look after the child, never to the child or a teen's own login. One message per recipient, resting on every consent involved. A school's student without an account has no consent on the platform, so is never in a segment. Channel choices (#69) hold: email only where the recipient's choice allows it, in-app always, never SMS (promotional texts need their own DLT registration).
- **Engagement criterion (#119):** `milestones` matches any selected earned rung. Historical milestones remain after departure, and a child's rungs are never a guardian's own. Older segments without this criterion remain unfiltered by engagement. Consent still gates every audience.
- **Tables** (`campaigns.ts`): `campaign` (`draft` → `sending` → `sent`; `revision`; `segment` jsonb; `planned_counts` and `sent_by`/`sent_at` stamped on send; `completed_at` when the last message settles) and `campaign_recipient` (one per person a message goes to: `bases` it rests on, `token_hash` of its withdrawal link, `queued` → `sent` or `skipped`, `withdrawn_at`).
- **Use cases:** `createCampaign`, `updateCampaign`, `getCampaign`, `listCampaigns`, `listSegmentCompetitions`, `previewSegment`, `previewCampaign`, `sendCampaign` (community manager); `viewWithdrawalLink`, `withdrawByLink` (whoever holds the link).
- **Send:** one transaction plans the segment, saves the recipient rows, queues one `campaign.message_due` event per row and audits `campaign.sent` with the counts (never who). The handler `campaigns.deliver_message` checks the consent again just before each message goes (a withdrawal since the send skips it), sends in-app and email through `notifications/dispatch.ts` (`deliverToAccount`), and the last row to settle marks the campaign `sent` and audits `campaign.completed` with the delivered counts.
- **Withdrawal link** (`withdrawal-link.ts`): `/withdraw/<token>`, the token a keyed hash of the recipient row's id (FIELD_HMAC_KEY), so only its SHA-256 is stored and a retry builds the same link. Opening it changes nothing; the button withdraws every consent the message rested on that is still given, through the consent log (`withdrawByMessageLink`, method `web_form`), and audits `campaign.withdrawal_link_used`. The notice and link are added by code after the editable template, so no edit removes them.
- **Template and route:** `campaigns.message` (email and in-app), route `campaign.message_due` → audience `campaign_recipient`; switching the route off stops campaign messages.
- **Pages:** `/admin/campaigns`, `/admin/campaigns/new`, `/admin/campaigns/[id]`; public `/withdraw/[token]`.
- **Migrations:** `0084_126_campaigns`, `0085_126_campaign_messages`.
- **Limits and gaps:** the segment is planned in memory from a few full-table reads (right for thousands of accounts). No RFC 8058 one-click `List-Unsubscribe` headers yet: the email port carries no headers. Child consent and guardian flows are off in production (`guardianFlowsActive`), so children are reachable only where those run.
- **Tests:** `campaigns-drafts.test.ts`, `campaigns-send.test.ts`, `campaigns-withdrawal.test.ts`, `send.pg.test.ts`, `domain/*.test.ts`; E2E `126-campaign-messages.spec.ts`.

### community

- **Tables** (`community.ts`): `community_member` (private encrypted profile, active/left), `engagement_milestone` (one earned rung per competition or lifetime), `timeline_entry` (one source fact per person). Records are keyed by the person's account or participant profile, never their guardian's account.
- **Use cases:** `joinCommunity`, `updateMemberProfile`, `leaveCommunity`, `getMyCommunity`, `getTimeline` (self, or verified linked child; a child with their own login manages their own membership), `listMembers` (community manager or super admin; no introduction/contact/DOB), `rebuildMilestones` (super admin or worker), `recordPublishedEngagement` (worker).
- **Trusted write seam:** `recordEngagement(tx, ctx, fact)` takes a milestone or ordinary timeline fact. Extend `domain/timeline.ts` and the locale catalogue for additional entry kinds. It atomically writes the earned milestone and its dated entry or a plain entry, with a stable logical source key. Use the same transaction as the domain fact. No browser-supplied trusted source. `communityMemberFor`, `personKeys`, `childKeys` are trusted reads; they do not authorize child access.
- **Events:** the actual `results.published` publication consumes confirmed participation, decided school positions and privately released finalist/runner-up/winner results (including school-only participants without an entry). It rechecks the release id and publication instant. `community.member_joined` and `engagement.milestone_recorded` carry record IDs only; no notifications configured.
- **Privacy:** no public member list, profile or child timeline. Rights scope follows both a person's login and participant profile. `retention.communityMembersDays` defaults to 365 days after departure for name/about redaction; history is deleted with the account/profile. Counsel confirmation HR-31 remains pending. Community member profiles do not imply consent to messages.
- **Pages:** `/dashboard/community`, `/dashboard/timeline`, `/guardian/children/[id]/timeline`, `/admin/community/members`; seeded adults/children demonstrate the actual completed competition release. `campaigns` uses the milestone segment criterion.

### Ambassadors (#122)

- **Table:** `ambassador_application` records signed-in applicants, submission/decision instants, status, nullable reviewer and encrypted decline reason. Allowed moves are `submitted → approved` or `submitted → declined`; both are terminal. A declined person may start a new application. A unique partial index permits only one submitted/approved application per person; the account-row lock serialises submission, membership changes and decisions. Reviewers cannot decide their own applications.
- **Eligibility:** the same `ambassadorEligibility` check powers `getMyAmbassador`, `applyForAmbassador`, the pending review list and approval. Provisional HR-57 settings `ambassadors.minMembershipDays` (90 elapsed whole days since joining, with active membership now), `ambassadors.minAgeYears` (18, never lower than 18 without an explicit guardian workflow), `ambassadors.qualifyingMilestones` (`foa_finalist,volunteer`, any one of a configurable list). Age comes from the person's stored participant profile, or their approved volunteer application if they have no profile, not from their guardian, a browser-provided birth date or a role alone. Only persisted #119 engagement facts qualify; #124's volunteer rung requires first approved service hours. Approval rechecks settings and facts under the same lock, writes the status, audit, outbox and actual ambassador milestone through `recordEngagement` in one transaction. No new permission-bearing role is granted.
- **Use cases:** `getMyAmbassador` and `applyForAmbassador` (self); `listAmbassadorApplications`, `decideAmbassador` (global community manager/super admin, current staff 2FA). No child or public application workflow. The private dashboard explains each rule, and reviewers see the currently applicable checks.
- **Messages and privacy:** submitted, approved and declined IDs-only outbox events dispatch private inbox notices, including an encrypted copy of a decline reason. The applicant can also read the reason in their dashboard. The reason never appears in audit, events, email or SMS. Retention `retention.ambassadorApplicationsDays` (365, HR-31) deletes declined records after decision, respecting legal holds; open/approved records and earned milestones remain until subject erasure. Existing inbox retention applies to the encrypted message copy. Export and erasure include applications, even when the payer's account must remain; reviewer links are removed on that reviewer's erasure. HR-57 thresholds and HR-56 notice wording remain provisional; production owner confirmation is outstanding.
- **Pages:** `/dashboard/ambassadors` (accessible from dashboard and community), `/admin/community/ambassadors` (community review). Synthetic preview data uses a real seeded finalist's published result and an approved volunteer's persisted service milestone, not a fabricated role. Tests cover settings, review, notifications, privacy rights and real Postgres submission/decision races.

### events

The **event** is a scheduled activity, and an event of kind `campaign` is an activity people attend, not an outbound message campaign (#126).

- **Tables** (`events.ts`): `event` (draft → published → cancelled/completed; a draft can also be cancelled); `event_registration` (registered, waitlisted, cancelled, checked in, no-show). Transition tables are in `domain/event-status.ts` and `domain/registration-status.ts`.
- **Use cases:** `createEvent`, `updateEvent`, `publishEvent`, `cancelEvent`, `completeEvent`, `listEventsForAdmin`, `getEventForAdmin`, `listPublishedEvents`, `getPublicEvent`, `registerForEvent`, `cancelEventRegistration`, `listMyEventRegistrations`, `listEventRegistrations`, `getEventPlaces`, `getCheckInSheet`, `checkInAttendee`, and worker-only `settleEndedEvent`. Content and community managers are organisers; registration defaults to an active community membership, or explicitly opens to signed-in accounts. Known minor profiles require a current verified guardian to book; own and linked child histories are separate.
- **Places:** lock the event row before all mutations affecting seats. A waitlist ordinal is allocated under that lock, making insertion order deterministic even on simultaneous requests. Cancellation and increased capacity promote in FIFO order within the same transaction. Checked-in registrations hold places, capacity reductions never eject an attendee, and no promotion happens after the event ends.
- **Messages and jobs:** `event.registration_created`, `event.waitlist_promoted`, `event.registration_cancelled`, `event.changed`, and `event.cancelled` dispatch editable email/in-app notices to active attendees or the child's currently verified guardian who holds communications consent. `event.published`/changed/cancelled sync the named `event_starts` reminder in the common registry. Default offsets are 24 and 2 hours, and due jobs recheck the live place, date, consent and guardian. `event.end_due` completes the event at its current end instant, records no-shows and expires remaining waitlist entries. Check-in opens two hours before start; one real check-in atomically adds the `event.attended` timeline entry through the community writer.
- **Pages:** public `/events`, `/events/[slug]` with a live sanitized read and no private attendee details; private `/dashboard/events`, `/guardian/children/[id]/events`, and staff `/admin/events`, `/admin/events/new`, `/admin/events/[id]`, `/admin/events/[id]/registrations`, `/admin/events/[id]/check-in`. Preview fixtures include full workshops, a campaign, unpublished draft and past checked-in attendee.
- **Privacy:** attendee registrations are private engagement records (until account/profile erasure, HR-31 pending); staff/guardian actor references are anonymised when their subject is erased. Scoped export and erasure include the attendee records, and erasure of a place-holder queues a trusted refill job.
- **Tests:** `modules/events/`. Real PostgreSQL concurrency in `registration.pg.test.ts`; desktop/mobile journey `125-events.spec.ts`.

### cms

Content documents and revisions (#111) and posts (#112).

- **Tables:** `cms_document`, `cms_revision` (`src/server/db/schema/cms.ts`); `cms_post`, `cms_post_image` (`posts.ts`).
- **Documents** (`domain/documents.ts`): `home`, `about`, `impact`, `site_facts`, `legal_privacy`, `legal_terms`, `legal_safeguarding`, `legal_child_protection`.
- **Post states** (`domain/post-status.ts`): `draft` → `scheduled` → `published` → `archived`; `draft` → `published` (publish now); `scheduled` → `draft`; `archived` → `draft`. A scheduled post shows publicly from its instant even if the job runs late (`isPostPublic`).
- **Use cases:**

  | Group           | Use cases                                                                                                                                                                                           | Who may call                                                                                                     |
  | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
  | Documents       | `listCmsDocuments`, `listRevisions`, `saveDraft`, `publishRevision`, `getDraftForPreview`, `startPreview`                                                                                           | content manager (reading also super admin; publishing the privacy notice and terms: super admin only, see below) |
  | Public reads    | `getPublishedDocument`, `currentLegalVersion`, `getOrgFacts`, `listPublishedPosts`, `latestPublishedPosts`, `getPublishedPostBySlug`, `publishedPostSlugs`, `nextPostGoingLive`                     | anyone                                                                                                           |
  | Facts readiness | `orgFactsReadiness`, `getOrgFactsForPreview`                                                                                                                                                        | staff admin, super admin, content manager                                                                        |
  | Posts           | `checkPostWriter`, `createPost`, `updatePost`, `getPostForEdit`, `listPosts`, `uploadPostImage`, `describePostImage`, `schedulePost`, `unschedulePost`, `publishPost`, `archivePost`, `restorePost` | content manager                                                                                                  |

- **Privacy notice and terms (#370):** publishing either also publishes the next Version of its Consent document, which can never change. So a content manager writes and saves the Draft, and a **super admin** publishes it (`cms.publish_consent_page`: Step-up within 10 minutes), after recording counsel’s approval of that exact draft and ticking a confirmation that names the version it creates. `publishRevision` refuses an unreviewed draft or a confirmation for another version. The confirmed number is the page's next CMS version, which matches the Consent document's while only the CMS publishes them. Every other Content document keeps content-manager publishing.
- **Legal review (#370, `legal-review.ts`, table `legal_review`):** each policy page and `/refunds` shows "Draft: This page has not yet been reviewed by a lawyer" until a super admin records, after Step-up, that FOA's lawyer approved the exact text the page shows, with where the approval is recorded (counsel's answers live on #392). For privacy and terms, approval names the draft revision and its text fingerprint, so an edit requires fresh approval before publication; for the other CMS policy pages, the notice follows the review of the published revision; `/refunds` (not in the CMS) is reviewed by a fingerprint of `messages/en-IN/refunds.json`, so any copy change does the same. The repo fallback text shown before version 1 is never reviewed. Recording and withdrawing are audited (`legal_review.recorded`, `legal_review.withdrawn`: page, version, reference). The line is decided at request time (`src/components/legal/review-line.tsx`); the static shell, a Draft preview and a failed read all show it. Super admins record reviews in the "Legal review" section of `/admin/cms`; there is no separate legal dashboard. Use cases: `isLegalPageReviewed` (anyone), `listLegalReviews` (content manager, super admin), `recordLegalReview`, `withdrawLegalReview` (super admin, Step-up).
- **Pilot wording (#370):** the policy pages make no promise the pilot can't keep: no analytics or SMS provider, "aim to reply within 48 hours", breach reports "as the law requires", the safeguarding cases seen only by the Safeguarding lead and deputy, named providers and their locations, WorkOS's sign-in email sent through Resend (ADR-0011), and pending notices, storage and archive decisions, certificates for accepted entries, and a free pilot (no fees). **Donations (#503):** privacy names Razorpay (donation payments, India) and Resend (donation email and WorkOS's sign-in email, United States) and lists what donors give; terms, `/refunds` and `/pricing` offer one-time giving through Razorpay "when online giving is open", promise no tax section, and say only what the code does about refunds (a gift paid from outside India is refunded in full; other donation refunds "pending legal review"). The school-route consent paragraph stays "pending legal review" until counsel's exact wording arrives (#392). Agents may draft policy wording; the owner approves it before it merges (#503), and counsel's approval is recorded before a version is published (#370). `src/content/legal/pilot-claims.test.ts` holds the removed claims out and the legal duties in.
- **Pages:** staff `/admin/cms`, `/admin/cms/[key]`, `/admin/blog`, `/admin/blog/new`, `/admin/blog/[id]`; public `/`, `/about`, `/impact`, `/blog`, `/blog/[slug]`, the legal pages, `sitemap.ts`. Public pages read through `cached.ts` with cache tags.
- **Events:** `cms.post_scheduled` (delayed to the publish instant) → `cms.publish_scheduled_post`; `files.file_processed` → `cms.publish_post_image` (copies derivatives to the public bucket); `cms.post_published` goes to dispatch, but no route sends anything yet.
- **Open:** FOA's org facts (HR-21, `facts.ts`); how posts and stories differ on screen (HR-51).
- **Tests:** `publishing.test.ts`, `consent-page-publishing.test.ts`, `legal-review.test.ts`, `posts/*.test.ts`, `posts/slug-race.pg.test.ts`, `cached.test.ts`, `src/content/legal/pilot-claims.test.ts`, `tests/e2e/111-cms.spec.ts`, `tests/e2e/112-blog*.spec.ts`.

### codes

Random human-facing codes: a fixed prefix plus Crockford base32 symbols without I, L, O or U (`codes.ts`). No tables, no use cases. Exports `generateCode`, `withUniqueCode` (retries on a unique-constraint clash) and `INSTITUTION_CODE`. Internal ids stay UUIDv7; a code is never derived from personal data.

| Code                   | Format                              | File                                                        |
| ---------------------- | ----------------------------------- | ----------------------------------------------------------- |
| Institution ID         | `FOA-I-` + 5                        | `codes/codes.ts`                                            |
| Registration reference | `{comp}-I-` + 5                     | `registration/domain/institution-registration-reference.ts` |
| Registration number    | `{comp}-R-` + 6                     | `registration/domain/registration-number.ts`                |
| Participant ID         | `FOA-P-{YY}` + 6                    | `participants/domain/participant-code.ts`                   |
| Entry ID               | `{comp}-E-` + 6                     | `entries/domain/entry-code.ts`                              |
| Safeguarding reference | `SG-{YY}-` + 6                      | `safeguarding/domain/reference.ts`                          |
| Contact reference      | `CM-{YY}-` + 6 (not checked unique) | `contact/reference.ts`                                      |

### competitions

Competitions and their status; `terms/` holds fees, award schemes and pinned consent versions.

- **Tables:** `competition`, `competition_age_group`, `competition_category`, `competition_key_date` (`competitions.ts`); `competition_transition_block` (`competition-transitions.ts`); `competition_fee`, `competition_award_scheme`, `competition_consent_document` (`competition-terms.ts`); cancellation columns `cancelled_at`, `cancel_reason` and the `competition_cancellation_email` table (80b).
- **Use cases:** `createCompetition`, `getCompetitionForEdit`, `updateCompetition`, `listCompetitionsForAdmin`, `previewCompetition`, `publishCompetition`, `listPublishedCompetitions`, `getPublishedCompetition`, `publishedCompetitionSlugs`, `advanceCompetitionStatus`, `listCompetitionsForCancellation`, `cancelCompetition`, `getCompetitionCancellation`. Terms: `getCompetitionTermsForEdit`, `setCompetitionFees`, `setRoundAwards`, `attachConsentDocument`, `detachConsentDocument`, `getCompetitionDocumentVersion`.
- **States** (`domain/status-machine.ts`):

  | From                                                                                              | To (cause)                                                   |
  | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
  | `draft`                                                                                           | `published` (manager)                                        |
  | `published`                                                                                       | `registration_open` (schedule, at `registration_opens`)      |
  | `registration_open`                                                                               | `registration_closed` (schedule, at `registration_closes`)   |
  | `registration_closed`                                                                             | `school_judging` (schedule, at `submissions_close`; guarded) |
  | `school_judging`                                                                                  | `foa_judging` (schedule, at `school_round_closes`; guarded)  |
  | `foa_judging`                                                                                     | `results_published` (approved results, at scheduled release) |
  | `draft`, `published`, `registration_open`, `registration_closed`, `school_judging`, `foa_judging` | `cancelled` (cause `cancellation`; final)                    |
  | `results_published`                                                                               | final; cannot be cancelled                                   |

- **Rules:**
  - The code is 3 to 6 letters plus a two-digit year, for example `PAWS27` (`domain/code.ts`). Publishing refuses until `domain/publish-rules.ts` finds no problems.
  - **Status jobs:** publishing saves one `competitions.key_date_scheduled` event per key date. A job whose date has moved finds itself stale and does nothing (`status-jobs.ts`, `advance-status.ts`).
  - **Guards:** a scheduled move blocked by a guard records one open `competition_transition_block` row and tells the managers; each guard's `retryOn` events retry it (`transition-guards.ts`). The only guard so far is judging's rubric check.
  - **Fees** are bigint paise and lock once registration opens. **Award schemes:** `ranked_123`, `medals_gsb` or `grades_ab`, per round (`school`, `foa_final`).
  - **Pins:** a competition pins one published version per attachable consent purpose. A newer version changes nothing until a manager re-attaches (`domain/consent-attachments.ts`).
  - **Cancelling** (80b): one transaction locks the competition and plans with `domain/cancellation.ts`; supersedes discretionary refunds still `requested` or `failed`; starts one system `cancellation` refund per paid batch (`startSystemRefund`); cancels unpaid and free registrations and open batches; tells families and coordinators. A paid registration stays `confirmed` until its refund is back (`cancel-competition.ts`).
- **Who may call:** create, edit, preview, publish: `competition_manager`. Read published: anyone. `competition.advance_status`: the worker only. Set fees: `stepUp(competition_manager)`. `competition.cancel`: `stepUp(super_admin)` only (HR-34); `competition.cancel.read`: `super_admin`.
- **Pages:** staff `/admin/competitions`, `.../new`, `.../[id]/edit`, `.../[id]/preview`, `.../[id]/terms`, `.../[id]/cancel`, `.../[id]/rubrics`, `.../[id]/announcements`; public `/competitions`, `/competitions/[slug]`, `/documents/[purpose]/[version]`.
- **Events:** `competitions.key_date_scheduled`, `competition.transition_blocked`, `competition.disciplines_changed`, `registration.competition_cancelled`, `institution_registration.competition_cancelled`; `competition.published`, `competition.key_dates_changed` (a published one's dates edited) and `competition.cancelled`, each → `reminders.schedule` (#84).
- **Tests:** `create.test.ts`, `publish.test.ts`, `status-jobs.test.ts`, `transition-guards.test.ts`, `cancel-competition.test.ts`, `cancel-competition.pg.test.ts`, `terms/fees.test.ts`; E2E `70-competitions-*.spec.ts`, `72-competition-terms.spec.ts`, `80-cancel-competition.spec.ts`.

### consent

Versioned consent documents, and consent as an event log (ADR 0009).

- **Tables** (`consent.ts`): `consent_document` (published versions; `drizzle/0012_64_consent_document_immutable.sql` refuses UPDATE, DELETE, TRUNCATE) and `consent_event` (`given` or `withdrawn`).
- **Purposes** (`domain/purposes.ts`): `privacy_notice`, `terms`, `messages`, `competition_terms`, and the guardian purposes `participation`, `public_display`, `display_school`, `display_city`, `social_media`, `auction`, `communications`, the volunteer declarations (#123) and the adopter's `adoption_contact_sharing` and `adoption_success_story` (#130; recorded by the adoption module, the story one withdrawable there). Methods: `web_form`, `otp_link`, `paper_form`, `staff_recorded`. An adult can give only `messages` themselves.
- **Use cases:** `previewConsentDocument`, `publishConsentDocument`, `currentConsentDocument`, `listConsentDocumentVersions`, `giveConsent`, `withdrawConsent`, `myConsents`, `childConsents`, `giveChildConsent`, `withdrawChildConsent`, `childConsentHistory`. Not use cases (callers authorize first): `recordSignUpConsent`, `recordRegistrationConsents`, the participation-gate helpers.
- **Rules:** a consent's state is its latest event; a call that changes nothing appends nothing. Publishing inserts the next version; a published version is never edited. **Participation gate:** a minor takes part only with the guardian's participation consent on the competition's attached version; giving it moves a `pending_guardian` registration to `pending_payment` in the same transaction (`participation-gate.ts`, gated by `guardianFlowsActive`).
- **Who may call:** publish and list versions: staff admin, super admin. Current version: anyone. Own consents: signed in. `consent.child.*`: the child's guardian.
- **Pages:** `/admin/consent-documents`, `/account/consents`, `/guardian/children/[id]/consents` (and `/history`), `/documents/[purpose]/[version]`, the sign-up messages box.
- **Events:** `consent.withdrawn`. **Open:** legal copy (HR-20, HR-33). Production has no consent versions until staff publish version 1. The privacy notice and terms are published only through their CMS pages, by a super admin after Step-up (#370); the other purposes (competition terms, guardian and declaration documents, judges') through `/admin/consent-documents`, by the owner once counsel approves the wording.
- **Tests:** `consent.test.ts`, `documents.test.ts`, `child-consent.test.ts`, `participation-gate.test.ts`, `participation-gate.pg.test.ts`; E2E `64-consent.spec.ts`, `82-guardian-consent.spec.ts`.

### consent-forms

School paper consent: a coordinator uploads a scan of a form a guardian signed; FOA staff accept or reject it. Only an accepted form counts as consent.

- **Tables** (`consent-forms.ts`): `consent_form_upload`, `consent_form` (statuses `pending_review`, `accepted`, `rejected`, `withdrawn`; rejection reasons `illegible`, `not_signed`, `wrong_student`, `wrong_competition`, `uses_unclear`, `other`). The participation declaration sits on `institution_registration.participation_declared_at`.
- **Use cases:** `requestConsentFormUpload`, `submitConsentForm`, `withdrawConsentForm`, `reviewConsentForm`, `declareParticipation`, `listSignedFormsForRegistration`, `listConsentFormsForReview`, `getConsentFormForReview`.
- **Rules** (`domain/review.ts`): no submit while a form for that student is pending or when a ticked use was not offered; staff can't review their own upload; accepting needs a clean file; rejecting needs a reason, and `other` a note of up to 500 characters.
- **Who may call:** submit, withdraw, declare: coordinator. Read: staff admin, super admin. Review: `stepUp(staff_admin or super_admin)`.
- **Pages:** `/institution/registrations/[ref]/consents`; staff `/admin/consent-forms`, `/admin/consent-forms/[id]`.
- **Events:** `consent.form_reviewed`. **Gated:** the `consent_form` file purpose is non-production, so this is dormant in production (HR-32, HR-33).
- **Tests:** `submit.test.ts`, `review.test.ts`, `queue.test.ts`; E2E `83-signed-form-consent.spec.ts`.

### consent-links

School link consent: a coordinator sends a link to the guardian contact the school holds. The guardian asks for a one-time code, enters it, then gives or declines each public use. No account needed.

- **Table:** `consent_link` (channel `email` or `sms`; status `pending`, `used`, `revoked`; "expired" is read from `expiresAt`, never stored).
- **Use cases:** `sendConsentLink`, `revokeConsentLink`, `answerConsentLink`, `sendConsentLinkCode`, `verifyConsentLinkCode`, `listStudentConsents`, `viewConsentLink`.
- **Rules** (`domain/link.ts`): a link lasts 7 days, a code 10 minutes; 5 code attempts and 5 sends, 1-minute resend cooldown; 30 minutes to answer after the code; one answer uses the link up. The code is stored as a keyed digest.
- **Who may call:** send, revoke, list: coordinator or institution admin. View, code, verify, answer: whoever holds the link.
- **Pages:** `/institution/registrations/[ref]/consents`, public `/consent/[token]`.
- **Events:** `consent.link_sent` → `consent_links.deliver`. **Gated:** `consentLinksActive()` is true only in `local` (`repository.ts`).
- **Tests:** `send-link.test.ts`, `answer-link.test.ts`, `answer-link.pg.test.ts`, `verify-link.test.ts`; E2E `83-code-link-consent.spec.ts`.

### guardian-withdrawal

A school-route guardian with no account withdraws a child's participation, or public display consent they gave through a code link, by an emailed code (#408). Staff record the same for phone-only families through `consent-forms/staff-guardian-withdrawal.ts`.

- **Table:** `guardian_withdrawal_code` (keyed hashes only; one row per address). An expired row stops working at once; the next code request, from anyone, deletes every expired row, and no job sweeps the table. `participant_profile.guardian_email_hash` is the guardian email's blind index, written with the profile.
- **Backfill:** school profiles saved before `0180` have no guardian email index. Use `pnpm registration:backfill-guardian-email-hashes --dry-run --target <host>/<database>` to count missing indexes. Run the same command without `--dry-run` with the target database's field keys to fill them. Rerun if the write reports pending profiles. A completed repeat changes nothing.
- **Use cases:** `guardianWithdrawalAvailable`, `requestGuardianWithdrawalCode`, `verifyGuardianWithdrawalCode`, `viewGuardianWithdrawal`, `withdrawAsGuardian`, `endGuardianWithdrawalSession`.
- **Rules** (`domain/code.ts`, `input.ts`): malformed fields are refused as `invalid_input` before any lookup, so no answer depends on what an address holds; human check; five codes per address and ten per network an hour; a code lasts 10 minutes and 5 tries, a new one replaces it; a right code opens a 15-minute session. Every address gets the same answer and a code, matched or not, and send failures are hidden. The session shows only first name and school; participation is withdrawable for current enrolments of minors under that email, display consent only where that address gave it by link. Withdrawals are consent events with method `email_code`; repeating changes nothing. Works while child routes are paused.
- **Who may call:** anyone on the site; never the platform's own processes.
- **Gated:** codes need `emailReady` (`emailSenderReady`), false in production until #388 approves the code email; the page then shows FOA contact facts. The code is sent at once, not through the outbox, like a guardian's phone code, and names no template, so #502's production sender would refuse it too.
- **Migrations:** `0179_408_pre_consent_method_email_code` (rule F2), `0180_408_guardian_withdrawal_codes`, `0181_408_withdrawal_before_declaration`. Staff and verified guardians can withdraw school participation before the school has accepted a declaration. Without an accepted declaration, the event has no document reference.
- **Tests:** `self-withdrawal.test.ts`, `registration/guardian-email-hashes.test.ts`.

### contact

The public contact form, routed by topic to a staff team, and the staff inbox.

- **Tables** (`contact.ts`): `contact_message`, `contact_note` (append-only, `drizzle/0025_113_contact_note_append_only.sql`).
- **Use cases:** `submitContactMessage`, `listContactInbox`, `getContactMessage`, `assignContactMessage`, `changeContactMessageStatus`, `addContactNote`.
- **States** (`domain/status.ts`): `new` → `in_progress` or `closed`; `in_progress` → `closed`; `closed` → `in_progress`. Closing needs a reason: `resolved`, `no_action_needed`, `spam` or `duplicate`.
- **Rules:** seven topics, each routed to a staff role (`DEFAULT_CONTACT_ROUTING`, defaults until FOA confirms); the team is stored on the message. Submitting checks fields, spends the human check, runs the bot screen (`MIN_FILL_MS = 3000`) and takes the sender's allowances in one transaction ([`public-forms`](#public-forms)). The acknowledgement holds only the reference and topic, never the sender's words (anti-relay). Messages are kept 24 months after closing (retention sweep).
- **Who may call:** anyone may submit. The inbox: super admin or a team role (`staff_admin`, `competition_manager`, `community_manager`, `adoption_coordinator`, `finance`, `content_manager`); staff admin and super admin see every team.
- **Pages:** `/contact`; staff `/admin/inbox`, `/admin/inbox/[id]`. **Events:** `contact_message.received`. **Open:** acknowledgement wording (HR-50).
- **Tests:** `submit.test.ts`, `inbox.test.ts`, `acknowledge.test.ts`; E2E `113-contact-inbox.spec.ts`.

### directory

The NGO directory (#127). An NGO, rescue organisation, shelter, independent rescuer or foster caregiver registers a **directory listing**; FOA staff verify it before it goes public. The listing is the organisation: `organisation_representative` grants are scoped to its id (`organisation:<listingId>`).

- **Tables** (`directory.ts`): `directory_listing` (type, name, description, `services` as a `directory_service[]`, encrypted address, contact phone and email, plain city, state and pin code, `public_contact_fields`, status, reason, `verified_at` of the first verification, `owner_user_id`); `directory_listing_document` (a `kind` on a file of purpose `directory_document`; goes with its file). Every enum has all its values from the start (ADR 0004).
- **States** (`domain/listing-status.ts`): `pending_verification` → `verified` or `rejected` (staff), or `withdrawn` (its people); `verified` → `suspended` (staff) or `withdrawn`; `suspended` → `verified` (reinstated); `rejected` and `withdrawn` are final. Staff moves need a reason of 1 to 1,000 characters; withdrawing takes an optional one.
- **Edits** (`domain/listing-edit.ts`): detail edits on a verified listing go live at once; a new name or type sends it back to `pending_verification` and emits `directory.listing_submitted` again. Rejected, suspended and withdrawn listings can't be edited. The slug is made once from the name and stays stable across edits; erasure removes it.
- **Who acts for a listing** (`listingResource`): its registrant until FOA first verifies it, then only its organisation representatives, so revoking the role bites even for the registrant. The first verification grants the registrant the role; later verifications grant nothing.
- **Use cases:** `registerListing`, `listMyListings`, `getMyListing`, `updateListing`, `withdrawListing`, `requestListingDocumentUpload` (its people); `listListingsForReview`, `getListingForReview`, `getListingDocumentUrl`, `verifyListing`, `rejectListing`, `suspendListing`, `reinstateListing` (staff admin, super admin); `getPublicListing`, `publicListingSlugs` (anyone).
- **Rules:** one open listing per registrant (`directory_listing_one_open_per_owner`); an Indian mobile is required; the public page shows only the contacts the listing ticked, never the address (HR-61 default). Documents: PDF, JPEG or PNG up to 10 MiB, at most 10 per listing; only staff open them, through Files' delivery gate, which audits each read; the uploader can't. The checklist of expected documents per type is a guide, not enforced (HR-62).
- **Pages:** `/ngos/register`, `/organisation`, `/organisation/[id]`, `/organisation/[id]/edit` (signed in); staff `/admin/directory`, `/admin/directory/[id]`; public `/ngos/[slug]` (read fresh so erasure cannot leave cached contact details; `src/proxy.ts` answers any slug that isn't a verified listing with a 404).
- **Events:** `directory.listing_submitted` (no route yet), `directory.listing_verified`, `.rejected`, `.suspended`, `.reinstated` → `notifications.dispatch`, which emails and inboxes the registrant with the reason (`drizzle/0088_127_directory_messages.sql`).
- **Seeds for #129:** adoption listings point at `directory_listing.id` and check `isPubliclyListed(status)` and the representative role at its scope. `h.seed.directoryListing({ status })` builds one in tests.
- **Search (#128):** `searchListings({ pin | lat+lng, service?, radius? })` (anyone) lists verified listings within 5, 10 (default), 25 or 50 km, nearest first, at most 50, each as `toPublicListing` plus its distance. A listing sits at its pin code's centre in `pincode_location` (`pincodes.ts`), never at its address, so distances are approximate and shown as "less than 1 km" or "about N km"; a listing whose pin code has no centre isn't found. Distance is the haversine formula in plain SQL on earthdistance's sphere (`search.ts`; the same maths in `domain/geo.ts`), behind a latitude-longitude box; the `earthdistance` extension waits on HR-60 and would also need loading in PGlite. A browser location is rounded to two decimals (about 1 km) in the browser and again by `domain/search-input.ts`. A GIN index on `services` serves the service filter.
- **Pin codes:** `pnpm directory:import-pincodes <file.csv> [--target <host>/<database>]` reads India Post's "All India Pincode Directory" CSV (data.gov.in) and saves one centre per pin code, the median of its post offices (`domain/pincode-import.ts`, `domain/csv.ts`); rerunning it changes nothing. The licence and the real import wait on HR-59, so production has no centres yet and the search finds nothing there. The preview seed saves sample centres for ten pin codes around Pune, Nashik, Satara and Mumbai (`SAMPLE_PINCODE_CENTRES`); `fixtures/pincodes-sample.csv` is a hand-written sample in India Post's layout for tests. Tests save centres with `h.seed.pincodeCentres([...])`.
- **Page:** public `/ngos` (in the footer and sitemap): a GET form (pin code, service, distance) that works without JavaScript, plus a "Use my location" island; `Permissions-Policy` allows `geolocation=(self)` on that path only (`directorySearchHeaders`). Results are read per request, never cached.
- **Retention:** policy `directoryListings`, kept while listed, no job yet (HR-31). Approved erasure withdraws and anonymises an owned listing, removes its identifying slug and ownership, and removes the subject’s uploaded directory documents. An eligible existing representative can take over an organisation’s listing, which stays private pending new details and verification; the listing ID preserves its animal, verification and representative records. A legal hold preserves the personal data but withdraws the held listing from publication. `pincode_location` holds no personal data.
- **Tests:** `register.test.ts`, `decide.test.ts`, `update.test.ts`, `documents.test.ts`, `review-queue.test.ts`, `outcome-messages.test.ts`, `public.test.ts`, `search.test.ts`, `pincodes.test.ts`, `register.pg.test.ts`, `domain/*.test.ts`, `src/server/seed/directory.test.ts`, `src/proxy.directory.test.ts`, `scripts/import-pincodes-args.test.ts`; E2E `127-ngo-directory.spec.ts`, `128-directory-search.spec.ts`.

### donations

One-time online donations in INR with receipts (#106). Recurring (#107), offline and 80G (#108) and transparency (#110) build on it.

- **Tables** (`donations.ts`): `donor` (who gave, as they gave this time; name and email encrypted, `email_hash` blind index, `organisation_name`, `disclose_organisation`), `donation` (status, `origin`, amount, wall choice, both declarations, its `payment_batch_id` and the SHA-256 of its checkout token), `receipt` (one per captured donation; `FOA-RCPT-{FY}-{000000}`, every printed field frozen in `snapshot`; `cancelled_at` on a full refund, never renumbered), `receipt_sequence` (one counter row per financial year), `receipt_link` (a 7-day link: only the token's hash; `issued_to` donor or finance). Every status and origin (`online_checkout`, `offline_entry`, `recurring_charge`) is in the first migration.
- **Money path:** a donation is paid through a payment batch of purpose `donation` (no competition, no items). Payments keeps the one funnel (signature, replay guard, the gateway's record, the batch lock) and hands the batch to `modules/payments/purposes.ts`, which calls this module's handler (`payments.ts`, decision in `domain/donation-capture.ts`): a domestic INR payment for the full amount captures the donation and numbers its receipt in the same transaction (`receipts/issue.ts`: counter row locked until commit, so gapless); foreign INR money while `org.fcraEnabled` is off is refunded at once (system refund kind `foreign_payment`) and gets no receipt; anything else (another amount, another currency, a second payment, money after expiry) goes to payment review (#79). Finance may accept late money in review, which captures the donation. A refund reaching `refunded` moves the donation and cancels the receipt once nothing is left.
- **States** (`domain/donation-status.ts`):

  | From                             | Event → new status                                                                                                          |
  | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
  | `pending`                        | `captured` → `captured`; `payment_failed` → `failed`; `checkout_expired` → `expired`; `foreign_captured` → `refund_pending` |
  | `failed`                         | `captured` → `captured`; `checkout_expired` → `expired`; `foreign_captured` → `refund_pending`                              |
  | `expired`                        | `late_capture_accepted` (from review) → `captured`; `foreign_captured` → `refund_pending`                                   |
  | `captured`, `partially_refunded` | `refund_processed_in_full` → `refunded`; `refund_processed_in_part` → `partially_refunded`                                  |
  | `refund_pending`                 | `refund_processed_in_full` → `refunded`                                                                                     |
  | `refunded`                       | none                                                                                                                        |

- **Ledger:** source `donation` (id = donation id) posts Dr 1100 / Cr 4200 (person), 4210 (company) or 4220 (CSR); source `foreign_donation` (id = gateway payment id) posts Dr 1100 / Cr 2100; refunds reverse them (`ledger/sources/donations.ts`, `ledger/consumers.ts`). The nightly reconcile posts any it missed. The accounts come from `drizzle/0106_106_donation_defaults.sql` (HR-47 confirms them).
- **Use cases:** `getDonationTerms`, `startDonation` (anyone signed in or out; a guest only while `donations.allowGuest`; a signed-in minor gets `minor_must_ask_guardian`); `payForDonation`, `confirmDonationCheckout`, `payDonationTestCheckout`, `getDonationOutcome` (whoever holds the checkout token); `getReceiptByToken` (whoever holds the link); `reissueReceiptLink` (the donor's account, emailed; or finance, shown on screen); `requestReceiptLinkByEmail` (anyone; same answer whether it matched; 5 an hour per address, 20 per network); `listDonations`, `getDonation` (finance only); `requestDonationRefund` (finance, staff admin, super admin; another finance user decides it with `approveRefund`); `expirePendingDonations` (worker or CLI).
- **Settings:** `donations.enabled` (off; seeded on locally), `donations.allowGuest` (on), `donations.minAmountRupees` (100), `donations.maxAmountRupees` (1,00,000), `donations.pendingExpiryHours` (24).
- **Pages:** `/donate` (the form while open, "not open yet" otherwise), `/donate/checkout/[donationId]?t=` (bearer page: nonce CSP with Razorpay's origins, matched by `src/proxy.ts`), `/donate/thank-you?d=&t=`, `/receipts/[token]`, `/receipts/request`, staff `/admin/donations`, `/admin/donations/[id]`. The bearer pages send `no-store`, `no-referrer` and `noindex`, and `robots.txt` disallows them.
- **Events and jobs:** `donation.captured` → `donations.send_thank_you` (mints the first receipt link as the email goes) and `ledger.post_donation`; `donation.foreign_payment_received` → `ledger.post_foreign_donation`; `donation.refunded` → `donations.send_refund_notice`; `receipt.link_requested` → `donations.send_receipt_link`; schedule `donations.expire_pending` hourly at :17 IST. Message templates `donation.thank_you`, `donation.receipt_link`, `donation.refunded`, `donation.foreign_refunded` (audience `donor`).
- **Seams:** #107 and #108 start donations with their own `origin` and number receipts through `receipts/issue.ts`; #108 adds the receipt's tax block and the donor's PAN behind `org.has80G`; #110 reads the 42xx accounts and `donor.disclose_organisation`. **Open:** HR-15 (live keys), HR-47 (chart, receipt layout, FY token, the foreign test), HR-50 (copy), HR-51 (amounts, expiry), HR-16 (80G).
- **Tests:** `start-donation.test.ts`, `capture-donation.test.ts`, `foreign-donation.test.ts`, `refund-and-expiry.test.ts`, `receipt-links.test.ts`, `admin-and-outcome.test.ts`, `receipt-numbers.pg.test.ts`, `domain/*.test.ts`, `src/server/seed/donations.test.ts`; E2E `106-donate.spec.ts`.
- **Offline donations (#108):** finance with step-up records cheque, bank transfer or cash at `/admin/donations/offline` with name, email, donor type, received date, declarations and a private uploaded proof (`offline_donation_proof`). `requestOfflineDonationProofUpload`, `getOfflineDonationTerms` and `recordOfflineDonation` require finance and step-up. A completed proof is locked during recording and can fund only one donation; `getOfflineDonationProof` is finance-only and serves only clean scanned bytes (not through Files' general reader). No payment batch is needed. The receipt is numbered in the recording transaction, and the existing `donation.captured` event posts the actual received date/method (cash or bank, not gateway clearing), emails the donor and reconciles by donation id. `donations.enabled` continues to default off; `org.has80G` defaults off and only super admin can change it, with step-up and audit. While 80G is on the form requires PAN, stored encrypted in `donor.pan_ciphertext` and masked in the v2 receipt snapshot. The 80G wording is frozen at issue; a legacy gift without PAN keeps an ordinary receipt. HR-16 and HR-47 remain open (registration and accountant's exact receipt wording and requirements). Donor PAN and proof references are financial records (`donationRecords`, eight years after FY end pending HR-31).

#### Monthly recurring donations (#107)

- `recurring_donation` links a signed-in adult to a gateway mandate, its monthly amount and status. `gateway_plan` reuses the plan per gateway/amount. The cancellation request and confirmed cancellation are deliberately separate; an outbox delivery retries a refused provider request.
- `startRecurringDonation`, `confirmRecurringCheckout`, `getMyRecurringDonation`, `listMyRecurringDonations`, `cancelRecurringDonation` are the donor seams. Finance can use `listRecurringDonations` and cancel; the worker's `expireAbandonedRecurringDonations` handles unauthorised mandates. All gateway signals fetch authoritative subscription and charge records.
- One captured charge passes through the donation capture transaction and receives a receipt and the usual donation ledger posting. A failed cycle sends one notice and consumes no receipt number. A charge after cancellation request is returned through the system refund path and the 2100 liability account, with no donation or receipt.
- While `org.has80G` is on (#108), starting a monthly mandate requires a valid PAN before opening the gateway subscription. The PAN is encrypted on the mandate's donor record; each captured charge uses the shared receipt-issuing seam, which freezes the masked tax block only when 80G is on and the donor has a PAN. Existing mandates without a PAN issue ordinary receipts.
- Pages: `/dashboard/donations`, `/dashboard/donations/recurring/[id]`, `/donate/checkout/monthly/[id]`, `/admin/donations/recurring`. The public donate page links to monthly giving while enabled. Previews simulate the first charge through the fallback gateway; seeded members demonstrate active, past-due and cancelled mandates.
- Default off: `donations.recurringEnabled`. HR-09/15 gateway test/live subscription approval, HR-51 amount bounds (₹100–₹15,000), 120 monthly cycles and 24-hour authorisation window, HR-50 message wording and HR-47 liability accounting remain owner decisions.

### entries

An **Entry** is the work one confirmed individual registration submits for a competition: a picture, a video (#86) or an essay, typed or as a PDF (#86). A registration has at most one Entry. Its first completed upload (or typed essay) creates the row and the **Entry ID**. Later submissions retry a failed first file or replace the **live file**. The words travel with the file: there is no draft. Why every status value exists before any judging uses it: ADR 0004.

- **Tables** (`entries.ts`): `entry`, `entry_file` (kind `image`, `video`, `document` or `text`; a typed essay's `essay_body` and `word_count`, #86), `entry_upload_grant`, `entry_transition`.
- **Use cases:** `startEntryUpload`, `completeEntryUpload`, `submitEssayText` (#86), `listMyEntries`, `getEntry`, `getEntryUploadOptions`, `listCompetitionEntries`. The worker applies scan and derivative results in `apply-file-outcome.ts`.
- **Pages:** `/participant/entries`, `/participant/entries/new`, `/participant/entries/[code]`, and links on `/participant` (PR #268). The upload flow is grant → PUT → complete and recovers when a grant's answer is lost (`src/app/(workspace)/participant/entries/_lib/upload-flow.ts`). No page calls `listCompetitionEntries` yet.

**Who may act:**

| Action                       | Who                                                                                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entry.submit`, `entry.read` | The registration's owner. A verified guardian with an active link owns their ward's registration; a linked teen owns their own. `submitEssayText` checks `entry.submit` too. |
| `entry.submit_for_student`   | On the school route (#87): a coordinator or the authorised person of the student's institution, at that institution's scope.                                                 |
| `entry.list_mine`            | Any signed-in member; the list holds only their own entries and their wards'.                                                                                                |
| `entry.list_competition`     | A competition manager for that competition, or a global one (second factor required).                                                                                        |

An individual registration's owner submits it; on the school route (`route = institution`) the student's institution submits through the same two calls (`authorizeEntrySubmission` in `registration-facts.ts`), and only while the competition's `digital_scope` is `all_participants` (`shortlist_only` otherwise, until #91). Another institution's coordinator is refused (forbidden) before anything else is checked. The registration must be `confirmed` (`registration_not_confirmed`). A guardian-owned minor profile needs participation consent (`participation_consent_required`); on staging and production `guardianFlowsActive` is false, so that check refuses even with consent on file.

**Two calls:**

```ts
const started = await as(actor).startEntryUpload({
  registrationId,
  discipline, // optional; see below
  file: { name: "bowl.heic", type: "", size: 1_800_000 },
});
if (!started.ok) return started;
// PUT the bytes to started.uploadUrl with started.headers, before expiresAt.
const done = await as(actor).completeEntryUpload({
  registrationId,
  fileId: started.fileId,
  title: "Water bowl",
  description: "A clay bowl left on the lane.",
  statement: "", // optional
});
// done: { ok: true, entryCode, status: "processing" } until the checks finish
```

`startEntryUpload` checks the file, the window and the registration, then presigns a private upload under the purpose for the discipline's kind of file (`entry_image`, `entry_video` or `entry_document`); the Entry is unchanged until `completeEntryUpload`. A video's `file.durationMs`, when the browser could read it, is checked against the length limit (`too_long`). Completing the same `fileId` again returns the Entry as it stands. `getEntryUploadOptions` serves only the first-upload form; once an Entry exists it returns `entry_exists` with its code.

**Discipline** is chosen with the first submission and stays fixed: the Entry's current one, else the requested one if the competition offers it, else the competition's only discipline (`discipline_not_offered`, `discipline_required`). Its format (`formatOf` in `rules.ts`): `drawing`, `painting`, `art`, `craft`, `photography` take a picture; `videography` a video; `essay` typed text or a PDF.

**File rules** in `domain/upload-rules.ts` (until FOA sets limits, HR-37): `DEFAULT_IMAGE_RULE` JPEG, PNG, WebP, HEIC, HEIF up to 20 MiB; `DEFAULT_VIDEO_RULE` MP4, MOV, 3GP, WebM up to 200 MiB and 3 minutes (a second of slack); `DEFAULT_DOCUMENT_RULE` PDF up to 10 MiB. `checkUpload` refuses `empty`, then `wrong_type`, then `too_large`, then (a video whose length the browser read) `too_long`. An empty or `application/octet-stream` type falls back to the file name's extension (how a phone HEIC or MOV gets through); `completeEntryUpload` checks the stored type without that fallback. After a clean scan, media work makes a picture's `thumb_320` and `display_1600`, or a video's `video_mp4` and `video_poster` (worker-media's ffprobe refuses a clip over the limit: the entry fails with `video_too_long`); an essay PDF gets its raster-only `pdf_clean` copy (#96) and is live once that is ready. `getEntry` shows the live picture's large copy, the video's copy and poster (never the original), the typed essay or the PDF, each through a short-lived signed URL, and `latestProblem` when a media job failed.

**Typed essays** (`submitEssayText`, #86): up to 1,500 words and 20,000 characters (`domain/essay-text.ts`; refusals `empty`, `too_many_words`, `too_long`). Nothing to scan, so the owner's ruling (2026-11-19) applies: the text is live and the entry `submitted` at once, with the receipt. It is stored through the rich-text sanitiser's `essay` profile (`src/server/rich-text/essay.ts`): paragraphs of plain text, never HTML, with control and direction-override characters removed but no markup stripped (a typed `<b>` stays text). Over a submitted entry it replaces the live file in one step, typed or PDF; after a rejected or failed first file it moves the entry to `processing`, then `submitted`.

**Window:** opens at `registration_opens`, closes at `submissions_close` (open instant included, close excluded). A missing date means `submission_not_open`. The upload counts when `completeEntryUpload` succeeds; scans and derivatives may finish after the close.

**One Entry, three actions** (`decideUpload` in `domain/submission.ts`):

| Situation                   | Action    | Entry status after complete                          |
| --------------------------- | --------- | ---------------------------------------------------- |
| No row yet                  | `create`  | `processing`, with a new Entry ID                    |
| `rejected` or `failed`      | `retry`   | back to `processing`                                 |
| `processing` or `submitted` | `replace` | unchanged; the new file is a **pending replacement** |

A `sent_back` entry is also replaceable until its verification resubmission deadline (#92). Other statuses return `entry_locked`. A new upload supersedes any file still `pending` or `processing`; the live file stays until the new one is `live`. Text limits (`domain/entry-text.ts`): title 120, description 500, statement 1,500, after trim; title and description required. A replacement's words wait on the file as `pendingText` and move onto the Entry only when it goes live.

**Statuses.** Files: `pending` → `processing` (clean scan) → `live` (derivatives ready); bad scan `pending` → `rejected`; unopenable `processing` → `failed`; replaced → `superseded`. At most one file per Entry is `live`. Entries:

| From                 | To           | When                             |
| -------------------- | ------------ | -------------------------------- |
| new                  | `processing` | first upload completed           |
| `processing`         | `submitted`  | first file becomes live          |
| `processing`         | `rejected`   | first file fails the virus check |
| `processing`         | `failed`     | first file cannot be processed   |
| `rejected`, `failed` | `processing` | the participant retries          |
| new, `processing`    | `submitted`  | a typed essay is saved (#86)     |

Finalising a school round (#89, [`school-round`](#school-round)) adds `submitted` → `school_shortlisted` → `submitted_to_foa` and `processing`, `rejected`, `failed`, `submitted` → `not_shortlisted`. Shortlist-only entries start `school_shortlisted` and move to `submitted_to_foa` once their upload is live and the round is finished (#91). Individual entries go straight from `submitted` to `submitted_to_foa` at submission close; verification moves forwarded entries to `foa_verified` or `sent_back`, and corrections return them to `submitted_to_foa` (#92). Each move writes a history row. Outcomes that arrive late, twice, or for a dropped file change nothing.

**Who sees what:** `listMyEntries` returns the member's and their wards' entries, newest first, with `checking` while an upload is in flight. `getEntry({ code })` is for the participant, linked teen or guardian; another person's code and an unknown code both throw forbidden. `listCompetitionEntries` (staff) omits `processing`, `rejected` and `failed` and does not include who made the work.

**Notices** (routes in `drizzle/0066_85_entry_messages.sql`; email and in-app; SMS waits for HR-14; wording for HR-36):

| Event                 | When                                           | Adult template            | Guardian template                  |
| --------------------- | ---------------------------------------------- | ------------------------- | ---------------------------------- |
| `entry.submitted`     | first file becomes live                        | `entry.received`          | `entry.received.guardian`          |
| `entry.file_rejected` | virus check failed (also on replacement)       | `entry.file_rejected`     | `entry.file_rejected.guardian`     |
| `entry.file_failed`   | file could not be opened (also on replacement) | `entry.processing_failed` | `entry.processing_failed.guardian` |

A replacement that goes live emits `entry.replacement_live` for the verification resubmission handler (#92). On the school route nobody has an account, so the route rows reach nobody; `entries.send_family_receipt` (`family-receipt.ts`, #87) emails the student's family contact (a minor's guardian or the adult student) template `entry.received.family` by its `family_contact` route, as the registration confirmation does. The coordinator gets nothing.

**Refusals.** `startEntryUpload`: `shortlist_only` (school route), `registration_not_confirmed`, `participation_consent_required`, `discipline_not_offered`, `discipline_required`, `empty`, `wrong_type`, `too_large`, `too_long`, `submission_not_open`, `deadline_passed`, `entry_locked`, `upload_limit`. `completeEntryUpload` adds `file_not_found`, `upload_missing` (PUT, then complete again) and `upload_rejected` (storage held something else and deleted it). Both return `invalid_input` for a bad body.

**Upload grants** (`upload-grants.ts`): at most 3 unfinished uploads per uploader, 6 grants per uploader in the window (30 for a coordinator uploading for a class, #87), one unfinished grant per registration. Pass `replacesFileId` or `restartPendingUpload: true` to retire the current grant and take its slot. Each grant schedules its own expiry and a sweep of the staged object an hour later.

- **Tests:** `domain/status.test.ts`, `domain/submission.test.ts`, `domain/upload-rules.test.ts`, `domain/essay-text.test.ts`, `use-cases/submit-entry.test.ts`, `use-cases/entry-outcomes.test.ts`, `use-cases/replace-entry-file.test.ts`, `use-cases/entry-authz.test.ts`, `use-cases/video-entry.test.ts`, `use-cases/essay-entry.test.ts`, `use-cases/complete-entry-upload.pg.test.ts`, `use-cases/submit-essay-text.pg.test.ts`, `src/server/rich-text/essay.test.ts`, `src/app/(workspace)/participant/entries/_lib/upload-flow.test.ts`; E2E `85-entries.spec.ts`, `86-video-essay.spec.ts`.

### files

Uploads, the scan, derivatives and signed delivery. The steps are in [Files pipeline](#files-pipeline).

- **Tables:** `file_asset` (`files.ts`); `file_processing`, `file_derivative` (`media.ts`).
- **Purposes** (`domain/purposes.ts`): `test_upload` 10 MiB (not production), `cms_image` 20 MiB, `offline_payment_proof` 10 MiB, `entry_image` 20 MiB, `entry_video` 200 MiB and 3 minutes (#86), `entry_document` 10 MiB PDF (#86), `consent_form` 10 MiB (not production), `directory_document` 10 MiB (#127; staff-only, like `consent_form`), `adoption_photo` 15 MiB (#129; public only as its resized copies). A video original is never served; people watch its derivatives.
- **File states** (`domain/file-status.ts`): `pending_upload` → `uploaded` (or `rejected`) → `scanning` → `clean`, `quarantined` or `rejected`; any → `deleted`. `quarantined`, `rejected` and `deleted` never come back.
- **Use cases:** `requestUpload` (any signed-in user), `completeUpload` (the uploader), `getFileDownloadUrl` (uploader, staff admin, super admin, plus the status gate), `getFileStatus` (uploader), `getFileDerivativeUrl` (no page caller yet). Other modules also use the files domain directly: entries' upload grants, `cms/posts/images.ts`, consent forms, offline payment proofs.
- **Routes:** `/api/files/presign`, `/api/files/[id]/complete`, `/api/files/[id]`; the `/account/files` demo outside production.
- **Gaps:** production media is deferred (#318), so no derivatives are made. Quarantined files are removed by the retention sweep (flagged by `file_asset.quarantine_purge_pending`), except files an `entry_file`, `consent_form`, `file_processing`, `file_derivative` or `offline_payment` row still names; a quarantined payment proof is kept with its payment.
- **Video** (#86): `domain/video-sniff.ts` (MP4, QuickTime and 3GP match each other at the scan), `domain/video-probe.ts` (ffprobe's JSON), `domain/video-transcode.ts` (the pure plan and ffmpeg's argument lists: one demuxer, two threads, every piece of metadata dropped), `process-video.ts` (the job), `src/server/ports/media-ffmpeg.ts` (the adapter). `pnpm test:media` runs the ffmpeg contract (`media-ffmpeg.media.test.ts`) with local ffmpeg and ffprobe on PATH (see [local media testing](docs/media-activation.md#local-testing-synthetic-data-only)).
- **Essay PDF** (#96): `process-pdf.ts` and `src/server/ports/media-pdf.ts` build `pdf_clean` from Poppler's rendered page pixels with annotations hidden. Bounded at 40 pages, a 2,200-pixel page edge, 64 MiB of output, and two minutes of rendering; too large, unreadable or timed-out files fail instead of exposing originals or truncated copies. Raster copies are not searchable; identity visibly written into the essay itself is not automatically redacted. `files.backfill_essay_pdfs` queues older clean live/processing essay PDFs with no media job (100 every ten minutes), without changing a live entry's status.
- **Tests:** `upload.test.ts`, `scan-handler.test.ts`, `scan-retry.test.ts`, `process-image.test.ts`, `delivery.test.ts`, `domain/video-*.test.ts`, `src/server/ports/media-ffmpeg.test.ts`, `src/worker-media/process-media.test.ts`; E2E `63-files.spec.ts`.

### guardians

A member declares they are a child's parent or lawful guardian and verifies by code, then adds children.

- **Tables** (`guardians.ts`): `guardian` (declaration, `verification_method` `email_otp` or `phone_otp`), `guardian_link`, `guardian_invitation` (`teen_login` or `guardian_request`; `pending`, `accepted`, `revoked`).
- **Use cases:** `registerAsGuardian`, `myGuardianProfile`, `startGuardianVerification`, `confirmGuardianVerification`, `addChild`, `listChildren`, `getChild`, `inviteTeenLogin`, `withdrawTeenInvitation`, `viewTeenInvitation`, `acceptTeenInvitation`, `myGuardians`, `viewGuardianRequest`, `acceptGuardianRequest`.
- **Rules:** verification sends a code to the member's own verified email (directly, not through the outbox) and grants the global `guardian` role; a verified record is fixed. A child under 13 gets a guardian-managed profile with no login; 13 to 17 can be invited to their own login (`MINOR_LOGIN_MIN_AGE`). A **guardian request**: a teen with no guardian names one by email; the link lasts 7 days and is accepted only by a verified guardian with that address. A child's login can never hold guardian, staff, school or judge roles.
- **Who may call:** register and own list: signed in. Manage children: `guardian` (and owner of the child). Viewing an invitation or request: anyone with the link.
- **Pages:** `/guardian`, `/guardian/register`, `/guardian/children/new`, `/guardian/children/[id]`, `/invitations/[token]`.
- **Events:** `guardian.teen_invited`, `guardian.guardian_requested`. **Gated:** off in production and `ci` (`availability.ts`, `guardianFlowsActive`; E2E `55-guardian-launch-pause.spec.ts`). SMS waits for HR-14.
- **Tests:** `children.test.ts`, `verify-guardian.test.ts`, `teen-login.test.ts`, `claim-child.pg.test.ts`; E2E `81-guardians.spec.ts`.

### institution-submissions

The school route's side of submitting (#87). The uploads themselves go through the [`entries`](#entries) use cases, which take a coordinator for their institution's students.

- **Table** `conduct_certification` (`conduct-certification.ts`): one row per institution registration (unique), with `certified_by_user_id`, `certified_at` and `statement_version`. Written once; no revoking in M2.
- **Use cases:** `listInstitutionSubmissions` (the roster: every student of one institution registration with Entry ID, status, next step `submit`/`replace`/`retry` or a hold, counts, the deadline, whether conduct is certified), `getStudentSubmission` (one student's entry, its live picture and the upload allowed now, by registration number), `certifyConduct` (once; audited as `conduct.certified`; needs a confirmed student and an uncancelled competition; a second call answers `already_certified`), `getConductCertification`.
- **For #89:** `isConductCertified(db, institutionRegistrationId)` and `requireConductCertified(db, id)` (throws `ConductNotCertifiedError`, code `conduct_not_certified`) in `conduct.ts`.
- **Rules:** the roster is pure (`domain/roster.ts`); its gate comes from the competition's digital submission scope and entries' window rule. The statement's wording is a draft (`messages/en-IN/institutionSubmissions.json`, HR-36) with its version in `domain/conduct-statement.ts`; change both together.
- **Who may call:** `institution_submissions.read`, `conduct.read`, `conduct.certify`: the institution's coordinators and authorised person, at its scope (as `institution.coordinate`).
- **Pages:** `/institution/registrations/[ref]/submissions`, `.../submissions/[number]` (reuses the participant upload form), `.../conduct`; the registration page links to the roster once a student is confirmed.
- **Seed:** `src/server/seed/institution-submissions.ts`: the verified school's registration for Trees for Birds (TREES27, free, open for submissions) with submitted, checking, rejected, not-started and unconfirmed students.
- **Migrations:** `0089_87_conduct_certification`, `0090_87_entry_family_receipt` (the family receipt's template and route).
- **Tests:** `conduct.test.ts`, `certify-conduct.pg.test.ts`, `submissions.test.ts`, `domain/roster.test.ts`, `entries/use-cases/coordinator-submit.test.ts`; E2E `87-coordinator-submissions.spec.ts`.

### institutions

An authorised person registers an institution; FOA staff verify it; the authorised person invites coordinators.

- **Tables:** `institution` (`institutions.ts`; `pending_verification`, `verified`, `rejected`, `suspended`); `institution_invitation` (`institution-invitations.ts`; channel `email` or `phone`).
- **Use cases:** `registerInstitution`, `getMyInstitution`, `listInstitutions`, `getInstitutionForReview`, `decideInstitution`; coordinators: `inviteCoordinator`, `viewInvitation`, `acceptInvitation`, `listCoordinators`, `removeCoordinator`, `revokeInvitation`.
- **States** (`domain/status.ts`): `pending_verification` → `verified` or `rejected`; `verified` → `suspended`; `suspended` → `verified` (reinstated, keeps its ID); `rejected` final. Every decision needs a reason (up to 1,000 characters).
- **Rules:** one open registration per person. The first verification assigns the Institution ID and makes the authorised person `institution_admin`. An invitation lasts 7 days; re-inviting withdraws the earlier link; accepting needs an account whose verified email was invited. `institution.created_by` (the authorised person) is `NOT NULL` with no `ON DELETE`, so that user row can't be deleted while the institution exists.
- **Who may call:** register, view own: signed in. List, review, decide: staff admin, super admin. Manage coordinators: `institution_admin`. `institution.coordinate` (used by registration, payments, consent): coordinator or admin at that institution.
- **Pages:** `/institutions/register`, `/institution`, `/institution/coordinators`, `/invitations/[token]`; staff `/admin/institutions`, `/admin/institutions/[id]`.
- **Events:** `institution.verified`, `.rejected`, `.suspended`, `.reinstated`, `institution.coordinator_invited`.
- **Tests:** `register.test.ts`, `decide.test.ts`, `coordinators/*.test.ts`; E2E `73-institutions.spec.ts`, `74-institution-coordinators.spec.ts`.

### judging

Rubrics per discipline, the guard that keeps a competition out of school judging until its rubrics are published, and the judging guide.

- **Tables** (`judging.ts`): `rubric` (`draft`, `published`, `superseded`), `rubric_criterion`. `drizzle/0034_88_rubric_immutability.sql` freezes a rubric once it leaves draft (`rubric_not_editable`).
- **Use cases:** `createRubricDraft`, `updateRubricDraft`, `publishRubric`, `startRubricRevision`, `listRubrics`, `getDisciplineRubrics`, `getJudgingGuide`, `listJudgingGuides`.
- **Rules:** publishing needs criteria whose weights total 100; each criterion is scored 0 to 10 (HR-37). A newer version supersedes the old. No rubric changes once the competition is in school judging. **Guard:** every discipline needs a published rubric before `registration_closed` → `school_judging`.
- **Who may call:** manage and list rubrics: `competition_manager`. Read the guide: coordinator or institution admin.
- **Pages:** `/admin/competitions/[id]/rubrics`, `.../rubrics/[discipline]`, `/institution/competitions/[code]/judging-guide`, the guide list on `/dashboard`.
- **Events:** `rubric.published` (retries a blocked move). **Missing:** scoring, shortlisting and judges (#89 onward).
- **Tests:** `rubrics.test.ts`, `judging-guide.test.ts`, `school-judging-rerun.test.ts`; E2E `88-rubrics.spec.ts`.

#### FOA judging rounds (#95)

Competition managers create draft rounds and pin each enabled discipline’s published rubric; opening re-pins, then preserves those immutable versions. A round has its own level, award scheme, physical-artwork rule and status (`draft`, `open`, `locked`, `cancelled`). Only the invited verified account may accept a judge invitation, which grants the `judge` role at the exact round scope. The outbox sends the encrypted invitation link, and onboarding records the code of conduct and confidentiality terms as consent events and the conflict declaration. `loadJudgeReadiness()` is the single gate for assignments and the future blind scoring reads. `conflictedEntryIds()` checks declared institution conflicts, staff flags, live institution roles, guardianships and the judge’s own profile; scoring must recheck these live facts. `physicallyReadyEntryIds()` is the fail-closed adapter for #94’s physical-readiness definition. Digital rounds admit FOA-verified entries only. The admin rounds pages expose settings, judges, pool, assignments and conflicts; judges can see only their rounds and onboarding, not entries yet (#96).

#### Blind scoring (#96)

`listMyAssignments`, `getBlindEntry` and `saveScoreSheet` are round-scoped judge-only use cases in `judging/blind`. Each call checks current onboarding and conflicts (physical rounds additionally recheck artwork readiness), and the allow-listed view contains only entry code, discipline, category, age group, and live derived work. The score sheet saves patches against the pinned rubric with field versions, reports conflicting edits, and keeps completion/change audit records without copying free-text comments. A removed or conflicted assignment deletes its sheet and scores; the audit remains. Locked rounds are readable but not writable.

#### Rankings, round lock and outcomes (#97)

`getRoundRankings` computes provisional rankings from current active, ready, conflict-free judge assignments and physically ready originals where required. Complete sheets are normalised to 100 using the pinned rubric's criterion ranges and weights, then averaged exactly as rational numbers, separately for each discipline and age group. Equal totals go to the higher criterion means in descending weight (rubric order breaks equal weights), then the median sheet total, then a shared rank (the next place skips). The tie rule is recorded at lock; display rounding never decides a tie (provisional HR-40).

`lockJudgingRound` serialises with assignment changes and score saves on the same judging-round row. Every assigned sheet must be complete and eligible; an empty round also refuses. A staff admin or super admin can override with a reason of 10–500 characters, recorded in the audit alongside the incomplete assignment references. The lock writes immutable exact rank snapshots in `round_result`, then changes the round to locked; database triggers prevent direct score/rank mutations (participant erasure can cascade). A missing complete sheet is never scored as zero: an entry with no complete eligible sheet has no ranked snapshot. Locked ranking views still hide physical works no longer held, without rewriting the historical result.

`tagRoundOutcomes`: a scoped competition manager can tag a ranked entry in a locked round as winner, runner-up, finalist, special mention or none. Award positions match the round's scheme; suitability for auction is an independent flag, not auction consent. Ranked and medal schemes prefill the top three ranks (including shared ranks), grade schemes begin untagged (HR-40). Outcomes, alone, may change after lock; their changes are audited. Winners, runners-up and finalists are advancing outcomes for chained rounds (#98). #99 will snapshot the selected locked round's recognition tags for publication. Staff work at `/admin/judging/rounds/[id]/rankings`. The live scoring seed shows completed and incomplete work; the milestone `97-round-lock.spec.ts` creates a dedicated physical round and judge per browser project, scores the verified original blind and locks it. `results.test.ts` and `results.pg.test.ts` cover the use-case and concurrent-lock seams, plus pure domain ranking and transition tables.

#### Chained judging levels (#98)

A competition manager may set a draft round’s entry source to FOA-verified entries or the advancing outcomes of another round in the same competition. Levels can be omitted; links, not level names or creation times, determine the chain. A round cannot source itself, a cancelled or foreign round, or a source that closes a loop. The competition row serialises source configuration and results publication; once the competition publishes results the graph and recognition tags are frozen. A linked round cannot open or admit entries until its source locks. The pool screen reports the current source and advancing count; explicit admission reads the locked snapshot's winner, runner-up and finalist tags, then independently checks FOA verification and the receiving round's physical-artwork rule. No assignments, scores or prior awards are copied. Repeated admissions are idempotent; changing the source (or physical rule) after admission is refused. Advancing tags may be added after lock; withdrawing an advancing tag already used by a live successor is refused rather than erasing independent judging work (provisional HR-40). Abandoned cancelled successors do not block that correction. The pilot defaults are unchanged. Sample preview data includes a waiting global continuation of the national physical round. `chains.test.ts`, `chains.pg.test.ts` and `98-chained-rounds.spec.ts` cover scoped configuration, admission, independent scoring, concurrent cycle refusal and the staff journey.

### results (#99)

- `src/server/modules/results/`: the manager selects a locked final round in the competition (no non-cancelled continuation), then prepares a hashed immutable snapshot of tagged recognition, prize and delivery instructions. A second scoped manager or staff/super admin must use fresh step-up to approve; only the worker can publish at or after the agreed instant. Rejection is terminal; a replacement is a distinct release. The competition moves `foa_judging` → `results_published` and may no longer be cancelled. Preparation never creates a rank or reads private scoring comments.
- `result_release` and `result_award` hold no copied names, schools or cities. The private trusted `publishedResults(db, competitionId)` projection supplies the released award lines to certificates, engagement and artwork workflows. Auction suitability remains independent of an award. The public `getPublicResults({slug})` calls live `publicUse(..., {use:"results"})` for every recognition; no public credit is persisted or cached. The results page is not indexed and exposes no raw IDs or file links. A live waiting view is linked from every non-cancelled public competition, so the usual cached competition status cannot delay finding the published results.
- Staff `/admin/competitions/[id]/results` and public `/competitions/[slug]/results`. `results.release_due` schedules the durable release; the actual committed instant is emitted as `results.published` for the artwork return window and later subscribers. One `results.prize_awarded` event per placed registration goes to the adult or verified guardian (school family contact separately), respecting the existing notification routes. Prize copy and choice of delivery remain FOA operational decisions (HR-44–46).
- Public consent and future scheduling are tested through the use-case harness, real migrations and fake clock; the `99-results-release.spec.ts` journey checks staff and public accessibility. Completed preview `AUCT27` has a real release and an already closed return window; `ORIG27` remains available for judging journeys.

### certificates (#100)

The `results.published` delivery issues unique, numbered certificates once for each eligible confirmed registration: participation, school merit and the best released final recognition. A decided shortlist-only school round includes enrolled pupils with no digital entry. Numbers use the IST issue year (`FOA-C-{YY}-{10}`); replay keeps issued, revoked and replaced identities. PDF readiness is a separate state machine. A render waits without spending attempts while the site's address, certificate storage, the PDF renderer or the published signatory is missing (`certificates/domain/readiness.ts`), or while the renderer's Sandbox snapshot is missing or expired (each such render alerts Sentry as `certificates.snapshot`); it checks again every 6 hours. `/admin/certificates` shows staff every reason the website can see from the same check (address, signatory); storage and the renderer belong to the media consumer, so otherwise it says the PDFs are being made and can take up to 6 hours after a fix. `certificate.render` runs in worker-media with the self-contained approved logo and QR template, using the private Gotenberg 9 HTML route, not a remote URL. The web and default workers cannot render PDFs. A completed release sends one ready message per eligible account (a verified guardian receives one for all their children, not the minor's own login).

`/verify` and `/verify/[number]` use a per-request CSP nonce, no authentication, no indexing or caching, and a hashed 30-per-minute IP limit. The response exposes only certificate information and live allowed credit also present on the snapshot. `/dashboard/certificates` and `/api/certificates/[id]/pdf` use current participant/guardian ownership; even staff have no direct PDF download. `/admin/certificates` uses competition scope and the staff factor gate to list and retry failed PDFs. Generated `certificate_pdf` file assets have no uploader, only the certificate's participant relationship; the ordinary file endpoints refuse them and the rights export follows the validated certificate reference. HR-42/44/46 sample signatory, design, safeguarding and eligibility defaults await FOA sign-off. Seeded releases issue the same real records; when a local Gotenberg URL is explicitly provided, the seed renders their PDFs for local journeys. On preview, the worker handles rendering once deployed. Test fakes are at the PDF port only.

### Certificate corrections and institution ZIPs (#101)

A competition manager acting in the competition’s scope must pass a fresh second factor and record a reason to revoke or reissue an issued certificate. Revoking is terminal; reissuing changes the recipient name printed on the private PDF, not the approved recognition or registration, and creates a new random number through the same renderer. The previous number verifies as revoked. Audits keep IDs, state and the fact that a reason was recorded, not the private reason or names. The reason stays with the original certificate; the correction notice uses the recipient’s current verified account or school family contact, and never messages a minor’s own login. SMS remains subject to HR-14.

The institution registration’s dashboard offers its verified institution’s coordinator or authorised person a single private ZIP of all its currently issued, rendered PDFs, named by certificate number. In-progress or failed individual PDFs must be rendered first; the worker never packages a partial set, another institution’s PDF, or a revoked number. Requests are idempotent while the matching archive is pending/ready; the certificates.build_archive job runs in the media consumer itself, without a Sandbox (#349). The download endpoint rechecks current institution scope, verified status, confirmed registrations, clean PDF references and exact current certificate manifest before issuing a private attachment URL (up to five minutes). The ZIP expires 24 hours after request; corrections invalidate it at once and queue deletion. A storage bearer link previously handed out can work only until its expiry or object deletion. Legal holds retain private evidence without issuing new download links. Erasure removes the entire containing ZIP, not a different student’s data; mixed-subject ZIPs are not part of one person’s rights export. The in-memory archive builder bounds total input at 256 MiB and fails without a partial ZIP if that bound is exceeded.

### stamping (#102)

- `src/server/modules/stamping/` creates versioned gallery, social and certificate-share copies, stored as private `file_derivative` rows. The trusted helpers `queueStamp`, `stampedImage` and `liveEntryStampSource` accept only a clean safe display derivative, or an issued/rendered generated certificate PDF. A caller must first authorize its resource and current purpose-specific consent. Normal file readers cannot request stamped kinds; no original or unstamped fallback.
- `stamping.requested` runs in the media queue on the media worker (local only while media is deferred). The adapter uses sharp and Poppler, scales the exact committed colour/black/white watermark PNGs (or approved tiles-only apple-touch icon below 48 pixels) without modifying the mark, samples contrast at the placement, and re-encodes without metadata. Certificate shares rasterize the first page and add a footer, never covering the QR or text. Settings version is in each deterministic kind/key; retries cannot create duplicate artifacts. Copies follow existing file retention/erasure (HR-30/31).
- Participants and verified linked guardians use `requestCertificateShare` and `getCertificateShareUrl` on their own issued certificates and download a PNG from `/api/certificates/[id]/share`; revoked/superseded or not-ready certificates cannot be shared. The public auction image route `/media/auctions/[lotCode]` reads only a gallery stamp with live auction consent and no-store. Gallery (#103) and social export (#104) must check their own consents. Placement/design awaits HR-43.

### gallery (#103)

- `src/server/modules/gallery/` lets content managers, staff admins and super admins pick a finished eligible entry, explicitly review its public title and story and wait for a safe stamp before publishing. `gallery_item` binds an opaque Gallery item ID to the exact consent event and live image; states `draft`, `published`, `hidden`, `unpublished`. A new grant alone cannot republish an old item: a curatorial pick/review or restore/review and publish is required. Staff second factor applies to every staff operation, including the private stamped preview `/api/admin/gallery/[itemId]/image`.
- `/gallery`, `/gallery/[itemId]` and the home featured block read live; filter by competition, discipline, category or published recognition; the distinct facet choices come from all currently visible artwork, independent of page/cursor/filter, using the same live consent and stamp gate. Public credit is computed from current own/verified guardian/school-route evidence (public display, school/city opt-ins separately), with minor first name plus surname initial. The projection reveals neither entry/participant IDs nor file keys; only `/media/gallery/[itemId]` streams private `stamp_gallery_v1` 800px WebP bytes, with `?size=thumb` selecting a separately stamped ≤480px `stamp_gallery_thumb_v1` copy for narrow screens. Both copies come from the safe display derivative and both are purged by route. No optimiser, signed URL, source fallback or cached personal data. A withdrawn or hidden item and its media URL refuse immediately, before worker delivery; public item detail and report pages are noindex. Gallery navigation uses a fresh document rather than a prefetch of revocable data.
- `consent.withdrawn` invalidates the item for its exact subject, competition and grant, or rechecks school/city credit without hiding the artwork. A single durable `gallery_purge` request follows every published-to-hidden/unpublished transition and credit withdrawal. Default SLA `gallery.withdrawalPurgeMinutes=15`; timed retries, once-only overdue and terminal alerts after 24h. Private stamped copies remain in the private bucket, available only to other independently authorised purposes; no public object exists to refetch. The explicit default no-store purge adapter is a no-op by design (with shared path validation). Cloudflare and the in-memory fake share a purge contract. A Cloudflare port adapter exists but is not wired to production credentials (HR-13, HR-30/44); do not enable a cache on these paths without the provider and safeguarding sign-off.
- Visitors may report a visible item at `/gallery/[itemId]/report` through the public forms human-check and per-IP allowance; a bounded script-free fallback `/gallery-report/[itemId]` also redeems the signed proof. Report text/contact is encrypted, not in the audit/outbox or admin home queue. `/admin/gallery/reports` lets a content manager dismiss reports or immediately hide their item's public content and action open reports. `reports_to_review` connects to the #117 role-scoped admin home; safeguarding reports remain separate. Report retention follows the entry provisionally (HR-31/44), erasure queues purge before deleting the item and reports; subject export includes their own curation but not confidential reporter material.
- Synthetic preview AUCT27 samples use explicitly granted demo consent and actual stamped illustration pixels; three published, one draft, two featured. Seed reruns preserve withdrawals/hidden state. Test coverage: `gallery.test.ts`, `pick.pg.test.ts`, `gallery.test.ts` under seed, `cdn-purger.test.ts`, `103-gallery.spec.ts` and `103-gallery-crawl.spec.ts`.

### social export (#104)

- `src/server/modules/social-export/` gives content managers, staff admins and super admins (with staff second factor) a private `/admin/social-export` queue from reviewed, published Gallery items. A distinct live social-media grant, including its current document pin, is required on top of the exact gallery grant and clean live source. Candidates and rows recheck both grants and credit under the subject and gallery locks. The caption starts with the reviewed title/story and is independently editable until marked posted; credit is always computed, never copied into stored text. Captions are encrypted and audit entries contain identifiers/status only. Pending/posted is a manual record, never a social-network integration.
- A queued item requests `stamp_social_v1`, the private 1600px maximum-edge PNG with the approved FOA mark, through the real media outbox. A failed render can be requested again for that exact export; retry cannot requeue a withdrawn grant. `/api/admin/social-export/[id]/image` checks the same permissions/source and returns a five-minute private no-store attachment URL, never the gallery copy, safe display source or original. `/api/admin/social-export/[id]/caption` returns the reviewed caption plus live approved credit as a private text attachment. Already downloaded files and previously issued attachment URLs cannot be recalled; FOA must remove anything posted manually when consent is withdrawn (HR-44).
- Adult creators can withdraw their own independently granted `public_display` or `social_media` consent in `/account/consents`; children's guardian/OTP/signed-form consent routes remain unchanged. A withdrawal hides the export immediately, even before worker delivery. The appended `social_export.withdraw_consent` subscriber removes the affected pending or posted record transactionally for the exact subject, competition, document and historical grant, preserving minimal audit history. Old delivery/regrant cannot revive the old export or remove a freshly queued grant. Moderation hides retire the associated export immediately; after explicit gallery review and restoration, a curator must queue anew. The private stamp is not a public object and follows the owning file's retention/erasure. Rights export includes the subject's own caption, not file locators or grant references. HR-43/44 remain owner decisions.
- Preview data contains two independent explicit demo social grants (adult and child), one pending queue entry and an eligible candidate; real synthetic illustration stamps are pre-rendered, labelled sample artwork, and rerunning the seed does not undo a withdrawal or retire action. Tests: social-export use-case/seed/school/PG suites and `104-social-export.spec.ts` (desktop/mobile, real PNG and live caption attachment, axe).

### surveys (#134)

Competition managers prepare one short, choice-only feedback survey per competition, with 1–10 questions (ratings can use choices 1–5). A draft can be changed; explicit sending is refused before immutable results publication and locks the question list. `surveys.enabled` defaults off pending FOA's approval (HR-66, on in local/preview seeds). The survey opens for 30 days or until the manager closes it.

- `saveSurvey`, `sendSurvey`, `closeSurvey`, `listSurveyCompetitions`, `getSurvey`, `exportSurvey` require the scoped competition manager role and staff second factor. Results and CSV contain only aggregate counts, not names, contact details, individual answers or links. Formula-looking question/option labels are escaped.
- One invitation per account across confirmed adult participation, current verified guardian/child communications consent, and current verified-school coordinator grants with messages consent. No invitation to a minor's own login. Dispatch and response recheck publication, linkage, age, consent, availability; a guardian's own participation and their children's links are evaluated independently, then deduplicated as one adult respondent. `mySurveys` and `getSurveyAnswerForm`/`answerSurvey` use the signed-in account or a scoped 256-bit keyed bearer link (hash only in the invitation table); closing, expiry or loss of eligibility blocks it. Email/in-app only through notifications, never SMS.
- `survey.invitation_due` is an ID-only outbox event. One transactional invitation row owns the answers and answers-once invariant. The privacy inventory and rights export include the person's own response; erasure removes invitations and answers. `retention.surveyResponsesDays` defaults to 365 days after closure, with normal legal holds and provisional retention (HR-31). Retained aggregate counts change on deletion.
- Pages `/admin/surveys`, `/dashboard/surveys`, `/feedback/[token]`; CSV `/admin/surveys/export.csv?competitionId=...`. The bearer page is no-store/noindex/no-referrer and excluded from analytics. `readSurveyResults` and `surveyFeedbackMetrics` provide trusted aggregate seams for objectives (#135). Send/invitation period is anchored at `sentAt`; answers at `answeredAt`.

### reports (#117)

- `src/server/modules/reports/`: `getAdminHome()` and `listQueueItems({ key, cursor?, limit? })` show live waiting work, scoped by the owning policies. The admin dashboard opens `/admin`; queue cards lead to a paged list of codes and dates, and each item opens its existing work screen. Institution decisions are staff/super admins; digital verification is FOA verifier only; physical receipt uses the artwork policy; results approvals use the results reviewers; refunds needing a decision are finance only; safeguarding is the designated lead only, including counts (audited). Approval step-up is enforced by the owning action rather than expiring the queue card. The registry is the extension point for gallery reports (#103).
- `listReportCompetitions()`, `getCompetitionReport({ competitionCode })`, `exportCompetitionReportCsv({ competitionCode })`: staff/super admins, finance, and competition managers over their current competition grants. Registration facts are confirmed registrations, submitted entries (a submission timestamp and an entry status beyond processing/rejected/failed), school picks, FOA-verified entries, and currently issued competition certificates. Counts are grouped independently by the registration's route and age group; school shortlist is not applicable to the individual route. No inner join between these fact grains. Fee totals use accepted INR registration fee captures and completed INR fee refunds against those captures (excluding returns of duplicate payments and unsupported historical non-INR receipts) with the ledger's capture semantics; each batch contributes once. Amounts are bigint paise. CSV and the report use the same aggregate model; no participant records or codes, no private data, formula-like labels neutralised and export audited. `/admin/reports` lists authorised competitions and `/admin/reports/competitions/[code]` gives the report and uncached CSV attachment. No new personal-data fields or migrations.
- Preview examples: `CHECK27` has a typed essay waiting for verification and `RSLT27` has a separately prepared locked final release waiting for a different approver. Existing `SKIES26` demonstrates fees and shortlist, `ORIG27` mixed route/age totals and artwork, and `AUCT27` actual issued certificates. No existing judging demo is changed. `reports/admin-home.test.ts`, `reports/competition-report.test.ts` and `117-reports.spec.ts` exercise the use-case and browser seams.

### Objective reports and social metrics (#135)

- Leadership (global staff admin or super admin, second factor) has `getObjectiveReport({ from, to })` and `exportObjectiveReportCsv({ from, to })`. It is a cross-module report, never a wider grant to a scoped competition manager or to finance or content staff. The existing competition report remains scoped as before. `/admin/reports/objectives` and `/admin/reports/objectives/export.csv` present the same aggregate model over whole inclusive IST calendar days, converted to half-open UTC instants for timestamped facts. Exports are uncached and audited with report/period/format only, never identities or raw financial ledger entries.
- Participation counts current confirmed registrations (confirmation date, excluding cancelled competitions) and distinct participant profiles overall and by route. Engagement counts actual ladder milestones achieved, first club approvals, distinct joining club members, completed events by start date and check-ins by attendance date. Partnerships count currently verified institutions by first verification date and type. Volunteer minutes and distinct volunteers are from approved hours by the actual IST workday. Donations sum accepted INR captures and settled refunds by their own occurrence dates, separately (net = captures minus refunds; exclude fees, auctions, refused and duplicate payments). Feedback uses `surveyFeedbackMetrics`: eligible retained invitations by send date and responses by answer date, without an invented cross-cohort response rate.
- Global content managers (and super admins) record or correct `social_snapshot` observations using `recordSocialSnapshot({ channel, recordedFor, followers, posts, reach, impressions, engagements })`. One channel/date is unique, same input is a no-op, changing counts serialises with another correction and audits the changed field names. Counts are nonnegative integers; unavailable reach, impressions and engagements are null. `getSocialReport` and `exportSocialReportCsv` also allow leadership. `/admin/reports/social` and its CSV show observations in order, comparing followers with the preceding observation even before the period; overlapping reach is not summed. No external social API, individual tracking, handles, arbitrary strings, or new personal-data columns.
- The report reflects retained current facts, not a preserved as-of database snapshot: cancellation, erasure, retention, verification status and later approvals may change past-period totals. Preview adds a separate `KIND27` completed pilot with actual published school position and finalist, historical community membership and eligible approved ambassador, consented answered feedback, a real captured/refunded donation with its receipt and ledger reversal, and dated channel observations. Existing AUCT27 survey and ambassador application workflows remain intact. Seam 1 fixtures and PostgreSQL race: `reports/objectives.test.ts`, `reports/social.test.ts`, `reports/social.pg.test.ts`; browser journey `135-objectives.spec.ts`.

### ledger

FOA's double-entry books (#105), with the period lock, the two-approver rule, budgets and the accountant's export (#109).

- **Tables** (`ledger.ts`): `ledger_account` (chart of accounts), `ledger_posting` (unique `seq`; unique (`source_type`, `source_id`)), `ledger_line`. `drizzle/0059_105_ledger_guards.sql` adds triggers: UPDATE, DELETE, TRUNCATE fail on postings and lines; at COMMIT each posting must have its declared line count and equal debits and credits. It also seeds the chart. `ledger-periods.ts`: `ledger_period` (one row per IST month, `open` or `locked`), `finance_approval` (a request waiting for a second approver: `operation` text, `payload`, status `pending`, `approved`, `rejected`, `cancelled`, `expired`, all enum values up front). `drizzle/0108_109_ledger_period_guard.sql` refuses any posting dated on or before the lock line, refuses deleting period and approval rows, and backfills a period row for every month that has postings. `ledger-budgets.ts`: `ledger_budget` (unique (account, month), paise up to Rs 1,000 crore).
- **Chart** (`domain/chart.ts`): system accounts `1000` Bank, `1010` Cash, `1100` Gateway clearing, `3000` Accumulated fund, `4100` Registration fees. Others are editable. The accountant must confirm codes and names (HR-47).
- **Use cases:** `listPostings`, `getPosting`, `listLedgerAccounts`, `listLedgerPeriods`, `listFinanceRequests`, `budgetVsActual` (finance, `ledger.read`); `createManualEntry`, `reversePosting`, `createLedgerAccount`, `updateLedgerAccount`, `deactivateLedgerAccount` (finance, `ledger.write`); `requestPeriodLock`, `requestPeriodUnlock` (finance, `ledger.period_request`); `approveFinanceRequest` (`stepUp(finance)`); `rejectFinanceRequest`, `cancelFinanceRequest` (finance, `ledger.approval_decide`); `setBudget` (finance, `ledger.budget_set`); `exportLedger` (`stepUp(finance)`); `postPaymentCapture`, `postRefund`, `backfillLedgerFromPayments`, `expireFinanceRequests` (worker, seed or CLI only). Only manual entries can be reversed.
- **Period lock** (`periods.ts`, rules in `domain/period-lock.ts`, transition table in `domain/period-lock.test.ts`): locked months form a prefix; the latest is the lock line. Months lock oldest first and reopen newest first; the current month may be locked early. Manual entries and reversals into a closed month are refused (`period_locked`); a capture or refund dated in one lands in the first month after the lock line as a **late adjustment** (its `period_month` is later than its IST month). Every posting takes ROW EXCLUSIVE on `ledger_period` before reading the lock line and a lock takes SHARE ROW EXCLUSIVE, so the two serialise (`period-lock.pg.test.ts`).
- **Two-approver rule** (`approvals.ts`, `approval-requests.ts`, rules in `domain/approval.ts`): a lock, a reopening, and a manual entry moving more than `ledger.manualEntryApprovalThresholdRupees` wait as a request. A different finance user approves behind a fresh second factor, and the operation runs in the approver's transaction after its own rules are checked again (a refusal leaves the request pending); the requester can't approve or reject, only cancel. A request expires after `ledger.approvalExpiryDays` (fixed when it is made). Each operation registers its payload and how it runs, so a later money operation adds an entry, not a table. Requests, decisions, locks and reopenings are audited with ids, months, amounts and statuses only.
- **Budgets** (`budgets.ts`, rules in `domain/budget.ts`): a budget per income or expense category per month; budget versus actual covers the current financial year by default (up to 24 months), with actuals by `period_month` (income is credits less debits, spending debits less credits), variance, percent used (truncated to one decimal) and income, spending and net totals.
- **Accountant's export** (`export.ts`, CSV in `domain/journal.ts`, download in `src/app/(staff)/admin/ledger/_lib/export-download.ts`): every line of the postings that happened on the IST days asked for (up to 366), one row per line plus a totals row, with formula-looking text quoted. It refuses to write an unbalanced file. Off until `ledger.accountantExport` is on (HR-47: the columns are provisional).
- **Pages:** `/admin/ledger`, `/admin/ledger/[seq]`, `/admin/ledger/accounts`, `/admin/ledger/entries/new`, `/admin/ledger/periods`, `/admin/ledger/approvals`, `/admin/ledger/budgets`, `/admin/ledger/budgets/report`, `/admin/ledger/export`; route `GET /admin/ledger/export.csv?from=&to=`.
- **Money rules:** paise `bigint`; typed rupees parsed digit by digit, never through a float, up to Rs 100 crore per line. Periods are IST calendar months. A capture debits the asset account for its method (gateway → clearing, cash → cash, cheque or transfer → bank) and credits `4100`; a refund mirrors its capture and never exceeds it. One posting per source: a replay returns `duplicate`.
- **Jobs:** `ledger.post_capture` on `payment.batch_captured`; `ledger.post_refund` on `refund.processed`; nightly `ledger.reconcile_payments` posts anything they missed; daily `ledger.expire_approvals` expires requests past their window.
- **Seed:** a second finance user (`ledger-approver@example.test`), March 2026 locked, a lock of April 2026 and a Rs 75,000 manual entry waiting, and budgets for every month of the current financial year on five categories. The months are fixed so no journey's posting falls in a locked month.
- **Missing:** approvers aren't notified of waiting requests (they check `/admin/ledger/approvals`). Donations post as sources `donation` and `foreign_donation` ([`donations`](#donations)).
- **Tests:** `finance-writes.test.ts`, `payment-postings.test.ts`, `refund-postings.pg.test.ts`, `backfill.test.ts`, `guards.test.ts`, `period-lock.test.ts`, `closed-period.test.ts`, `approval-decisions.test.ts`, `manual-entry-approval.test.ts`, `period-lock.pg.test.ts`, `budgets.test.ts`, `export.test.ts`; E2E `105-ledger.spec.ts`, `109-period-lock.spec.ts`, `109-budgets.spec.ts`.

### transparency

Public ledger read model (#110). No new tables or runtime settings.

- **Use cases:** `getTransparency({fy?})` and `getFundsRaised()` are public; the latter reads the exact donations total of the latest published financial year. The page's FY parameter selects one of the years with a locked month; a missing or unknown FY selects the latest one.
- **Read model:** one repeatable-read, read-only snapshot selects explicitly locked periods, then net credits less debits for income (debits less credits for expenses) by the posting's `period_month`, including late adjustments. All categories count, even inactive ones; public labels, safe system category names or public group names are displayed, never private account names, journal descriptions, memos or budgets. Donation totals are the three donation income accounts (42xx), net of refunds. Reopening a month removes it from the public model.
- **Recognition:** an individual's chosen wall name appears only for an opted-in donation with a positive net contribution in those months; names are deduplicated and never paired with amounts. An organisation's total includes only its disclosed gifts and their published refund reversals. Each gift's disclosure stands on its own, so private gifts are never added to its public total. No names of contacts, emails, PAN, receipt numbers, IDs or transaction-level data are selected. Fully returned donations do not appear as support.
- **Pages:** `/transparency?fy=2026-27` shows the yearly totals, monthly categories, disclosed organisations and donor wall. `/impact` displays the same funds-raised figure and links to that year. Public reads stream at request time, not through the editable CMS or sample counters. HR-47 (accountant confirms the categories and report).
- **Seed:** two historic captured donations with receipts (a named individual and disclosed organisation), posted before March 2026 is locked. No new historic donations are added to an already locked ledger.
- **Tests:** `modules/transparency/transparency.test.ts`, `seed/donations.test.ts`; E2E `110-transparency.spec.ts` on dedicated desktop and mobile databases.

### notifications

Message templates, message routes, dispatch, the inbox and channel choices (#69). Transport rules: [Notifications pipeline](#notifications-pipeline).

- **Tables** (`notifications.ts`): `message_template` (per key, channel, locale, versioned), `message_route` (event, template, audience, channels, whether the law requires it), `message_delivery` (one per message per channel; unique on event, template, recipient, channel; `user_id` nullable, with a blind-index `contact_hash` for contacts without accounts), `inbox_item`, `notification_preference`.
- Default templates and routes are data, inserted by custom migrations (for example `drizzle/0019_69_notification_defaults.sql`). There is no admin page for routes; a route changes only through a migration.
- **Use cases:** `listMessageTemplates`, `getMessageTemplate`, `updateMessageTemplate` (content manager, super admin); `listInbox`, `countUnread`, `markInboxItemRead`, `markAllInboxRead`, `getNotificationPreferences`, `updateNotificationPreferences` (any signed-in user, own rows).
- **Pages:** `/admin/templates`, `/admin/templates/[key]`, `/account/inbox`, `/account/notifications`, the inbox badge.
- **Delivery states:** `pending`, `sending` (claimed by compare-and-set in `contact-delivery.ts`), `sent`, `failed`, `suppressed`. Suppression reasons: `preference_off`, `consent_withdrawn`, `sms_disabled`, `sms_unregistered`, `no_contact`, `no_guardian`. A `failed` row retries with its outbox delivery.
- **Audiences** (`audiences.ts`): `subject_user`, `individual_payer`, `registration_owner`, `guardian_of_participant`, `contact_sender`, `family_contact`, `contact_team`, `safeguarding_leads`, `competition_managers`, `finance_team`, `breach_recipient`, `announcement_registrants`, `announcement_contacts`, `reminder_registrants`, `reminder_contacts`, `campaign_recipient` (#126), plus the cancellation audiences and event registrants / event reminder recipients (#125).
- **Gaps:** see [Code gaps](#code-gaps) (no idempotency key on the SMS port; production email delivers only the donation messages, ADR-0011). SMS needs DLT template ids (HR-14).
- **Tests:** `dispatch.test.ts`, `inbox.test.ts`, `templates.test.ts`, `channels.test.ts`; E2E `69-messages.spec.ts`.

### offsite-copy

The nightly copy of production R2 files to Backblaze B2, and the restore (#68). No use cases and no policy.

- **Table:** `offsite_copy`, the manifest (one row per copied object with etag, size and when it left R2). Losing it is safe: the next run copies everything again and never purges a copy it has no row for.
- **Entry points:** the schedule `offsite_copy` (`schedule.ts`) and `pnpm offsite:restore --bucket <bucket> --key <key>` (`scripts/offsite-restore.ts`).
- **Schedule:** disabled in the managed deployment; the retained callable job does nothing outside production, and missing production settings fail. Later bounded on-demand scheduling and restoration require separate approval.
- **Settings and restore:** [Off-site copy runbook](docs/media-activation.md#off-site-copy-and-restore-retained-capability-not-activated).
- **Safety** (`domain/plan.ts`): if R2 lists no objects while B2 holds live copies, the run refuses (`empty_listing`). Marking more than 10% (and at least 10) raises `OffsiteMassDeletionWarning`.
- **State:** not configured or scheduled in production (HR-25, #318).
- **Tests:** `run-copy.test.ts`, `restore.test.ts`, `schedule.test.ts`, `config.test.ts`; live contract in [Live contracts](#live-contracts-pnpm-testlive).

### participants

The individual route: an adult registers and pays for themselves, and a guardian or teen does the same for a minor.

- **Tables:** none of its own; writes `participant_profile` and `registration` (`registration.ts`) and payment batches.
- **Use cases:** `registerAsIndividual`, `payForMyRegistration`, `confirmMyPayment`, `payMyTestCheckout`, `listMyRegistrations`, `hasMyRegistrations`, `individualRegistrationForm`.
- **Rules:** the first registration makes a profile with a **Participant ID** `FOA-P-{YY}` + 6 (never a sign-in credential). A stored date of birth is fixed. Adult means 18 or over on India's calendar. A minor's registration starts `pending_guardian`, then waits for payment; payment also needs participation consent. Paying makes a payment batch of one at the individual fee; a fee of 0 confirms at once; only the gateway's own record confirms a payment. `payMyTestCheckout` works only with the fallback gateway.
- **Who may call:** create and list own: signed-in member. Pay: the registration's profile owner.
- **Pages:** `/participant/register/[slug]`, `/participant/registrations/[id]/pay`, `/participant` (dashboard). **Gated:** minor flows only where `guardianFlowsActive()`.
- **Tests:** `register-as-individual.test.ts`, `register-minor.test.ts`, `register-while-accepted.pg.test.ts`, `pay-for-my-registration.test.ts`; E2E `78-individual-registration.spec.ts`, `81-minor-registration.spec.ts`.

### physical-artwork

The original work of a digitally verified Entry, requested by a competition manager only where the competition's physical-artwork rule permits it (#93). One immutable Artwork ID per entry; top-N requests are serialized per competition.

- Use cases: `requestPhysicalArtwork` (batch, all-or-nothing), `recordArtworkDispatch` (one or more entries belonging to the same sender), `markArtworkReceived`, and scoped staff and sender read models. A coordinator sends for their school; the participant or verified guardian sends an individual entry. A parcel that arrives without recorded dispatch can be received and is flagged.
- `domain/status.ts` declares all eight custody statuses; #93 moves requested → dispatched → received, or requested → received. #94 verifies received works against the digital entry and consent checklist, requires clean front/back condition photos, records material, dimensions and storage location, and blocks verification while a discrepancy is open. The append-only custody trail records receipt, storage, moves, exhibition, retention and return. The single readiness predicate (verified, on exhibition or retained) is used inside the FOA round admission transaction; returned and discrepant originals are never ready.
- Condition photos use an artwork-scoped upload grant and the Files scan gate, are private and staff-only, and are delivered exclusively by five-minute signed URLs. The first trusted `results.published` event opens a configurable 30-day return window from the actual publication instant. Adult creators, verified guardians and scoped school coordinators may ask for a return; an idempotent scheduled delivery retains unrequested verified works when it closes. #99 must emit this event from the transaction that publishes the results. Before that recorded publication, requests and retention fail closed.
- Courier tracking is manual; the request snapshots its packaging instructions, shipping payer, facility address and IST dispatch deadline. The 14-day dispatch window and 72-hour reminder lead are runtime settings. A blank receiving address blocks production requests (HR-40); local/preview uses the explicitly fake sample address. SMS remains off until DLT approval.
- `artwork.requested` and `artwork.received` notify the responsible sender; a minor's external messages go to verified guardians. The `artwork_dispatch_due` reminder uses the shared reminder registry, re-checking status and cancellation at run time. Each mutation is audited.
- Pages: `/admin/artwork`, `/admin/artwork/[artworkCode]`, `/admin/artwork/[artworkCode]/verify`, `/admin/artwork/discrepancies`, `/institution/artwork`, `/dashboard/artwork`. ORIG27 preview seed examples show overdue, requested, dispatched, received, discrepant and verified artwork, including private condition photos. The #94 journey creates a separate just-published competition to exercise an open return window.
- Tests: `physical-artwork/domain/*.test.ts`, `artwork.test.ts`, `artwork.pg.test.ts`, preview-seed test and `93-physical-artwork.spec.ts` and `94-artwork-custody.spec.ts`. The custody and judging pool seam tests exercise the unready/ready truth table and return-window boundaries.

### auctions

A lot is a separately scheduled sale of one verified physical artwork (#131).
Drafting needs the artwork in **verified**, **on exhibition** or **retained** custody, no open discrepancy or return request, a competition permitting auction, a results return window that has actually closed, and current consent to its pinned auction document. No drafts or reservations before results or during the window. An adult creator's own consent counts; a minor's verified, currently linked guardian must consent (school-route verified OTP or accepted signed-form evidence also counts). Credit is calculated from current consent on each read, never entered by staff; a work entered as a minor retains the first-name/last-initial cap, without school or city. Public lots include only scheduled or open lots before closing, their curated story, dates, starting price, current highest accepted bid and safe credit, never reserve price, buyer identity or a private File.

- Lot statuses belong to the Auctions module, not the physical custody enum. The partial unique index holds at most one active lot per artwork. The custody module records reservation and release under the original's row lock; custody changes cannot bypass a lawful reservation; a timely family return has precedence over any legacy premature unsold reservation and atomically cancels/releases it. Cancelled or unsold lots release the unchanged pre-listing custody status.
- `createLot`, `listEligibleArtwork`, `scheduleLot`, `cancelLot`, `getLotForAdmin` and `listLotsForAdmin` require the auction manager role and staff second factor. Jobs `openLot`, `closeLot` and `settleClosedLot` are worker-only. Future outbox deliveries open/close at the lot's dates; the close job rechecks a changed deadline. The worker cancels unsold active lots on `consent.withdrawn`, while fresh public reads refuse stale or revoked evidence immediately. Adult creators can withdraw competition-specific auction consent on `/account/consents`; guardians use their child's consent screen.
- Prices are bigint INR paise, reserve is at least the strictly positive base, and opening must be future when created and scheduled. Runtime setting `auctions.enabled` defaults off (HR-63); drafts are private, scheduling/public browse need explicit enablement. Preview seed enables only fake auction data.
- Public pages: `/auctions` and `/auctions/[lotCode]` (detail noindex), staff pages: `/admin/auctions`, `/admin/auctions/lots/new`, `/admin/auctions/lots/[lotId]`. No unstamped public original or private storage key. Award labels come only from the immutable published Results release (#99), after current auction consent is verified; never scores, prizes, draft tags or age categories. Stamped image projection is added by #102; until then the image is null, never an unstamped original.
- Bidding (#132): `placeBid` takes the signed-in User's own adult/binding bid declaration (current version), exact bigint paise and lot code. Known minor accounts, including held or linked teen profiles, cannot bid even if they declare adulthood. Unknown-age adults declare themselves as in Donations; no separate date-of-birth/contact profile is collected. Lock the buyer (including privacy erasure exclusion), lot, current creator consent and settings, then decide; the bid history, audit, deadline extension and previous leader's outbid event commit together. One unique lot/amount, one winner of simultaneous equal bids. The first bid must reach base, later bids must increase by `auctions.minIncrementPaise` (default 5,000 paise = ₹50). `auctions.antiSnipingWindowMinutes` (default 5, 0 disables) extends the exact closing instant by that interval only for accepted bids strictly inside the window. A stale close job reschedules once at the new date. The visible lot detail refreshes its uncached price and closing time every five seconds; native binding bid form checks the latest amount server-side. `auction.bid_outbid` dispatches email/inbox only to the displaced bidder; self-raises send nothing. Preview seed includes an accepted sample bid.
- **Winning payment and delivery (#133):** a closed lot with a surviving reserve-met bid enters `awaiting_payment` with exactly one open `auction_offer`. The configured window (`auctions.paymentWindowHours`, default 72 h) is snapshotted at offer creation; `auctions.maxPaymentOffers` (default 3) bounds the cascade. A stale expiry job cannot change a paid or superseded offer. On expiration, the next highest distinct eligible buyer receives their own exact bid amount; once exhausted, the lot becomes `relisted` (terminal for this lot, releases the original so a manager can schedule a new lot without rewriting bid history). No qualifying first bid settles unsold. Withdrawing consent cancels open offers; capture rechecks live consent, buyer adult eligibility, settings and the clock. A sold original is permanently held against another lot or a conflicting physical custody move.
- **Payment seam:** `getMyAuctionOffer`, `listMyAuctionOffers`, `openAuctionCheckout`, `confirmAuctionCheckout`, and test-only `payAuctionTestCheckout` authorize the signed-in winner. The common gateway webhook and `syncBatch` route `auction_sale` to the Auctions purpose handler. Checkout, capture and expiry lock the payment batch before the lot. Expiry fetches any existing order’s provider payment records outside the transaction first; outages or stale snapshots defer fallback. Only an exact domestic INR capture with positive predeadline observation or matching signed `payment.captured` event time evidence can sell. The signature-verified event’s top-level timestamp and payment-ID fingerprint are retained, not the raw body or payer contact; payment entity creation time and webhook receipt time are not capture evidence. Additional, superseded, withdrawn, foreign or mismatched payments enter review. A full capture whose timeliness is unknown retains the original in its open offer and books a return liability; later trusted timely evidence can settle it atomically, reclassifying the liability to the single sale posting. Finance cannot guess a capture instant; explicit refund/keep adjudication releases fallback (refund waits until processed). INR review money posts a clearing/return liability and approved refunds reverse it. Registration refund requests cannot silently reverse a sold original or creator payable; direct sale adjustment requires accountancy approval (HR-64). No donation or 80G receipt is issued.
- **Proceeds:** per-competition `auctionCreatorShareBps` defaults to zero; Finance can read and set the policy with step-up, but a change requires a separately staff-published consent document pinned by its competition manager with an exact canonical auction proceeds disclosure matching the configured share. Legacy documents without explicit share support only the existing default zero; a change requires an explicit new version. Re-pinning or changing economics while an unsettled lot exists is refused. Adult creators can renew their earlier own auction consent; guardians and school-route consent use the existing versioned flows. Only current compatible acknowledged terms can reserve or award; the accepted share is recorded on the offer and never recalculated. Exact paise: creator's share rounds down, FOA keeps the remainder; credit `4300` auction proceeds and `2200` creator shares payable, debit `1100` gateway clearing. `2210` holds review money. The sale and posting commit together and reconcile by the unique source id; replay changes nothing. No automatic payout or GST invoice (HR-64 policy provisional; `auctions.enabled` defaults off).
- **Delivery and acknowledgement:** Buyer saves their encrypted Indian delivery address; auction manager records courier/tracking, dispatch, delivery and confirmed receipt; buyer may confirm receipt after dispatch. Receipt clears the delivery address; erasure clears contact and tracking, while the batch, amount, share rule, paid status and ledger evidence outlive deleted artwork/bid links. `auction.sale_captured` says thank you to adult creators or verified guardians, not a minor's login, and to live scoped school coordinators/admins. A school family's separate thank-you uses its current verified OTP email evidence and communications consent; for paper-only/no verified address, school staff relay privately. No buyer identity is included in public views or creator letters. Buyer rights exports own offers/delivery fields; creators see only their own sale and share evidence, never buyer links/address/tracking.
- **Pages:** `/account/auctions`, `/account/auctions/[lotCode]` use the shared private Checkout island; `/admin/auctions/lots/[lotId]` manages fulfilment; `/admin/ledger/auction-proceeds` sets the competition policy. Preview seed includes separate desktop/mobile winning offers and a previously delivered sample sale, all under a pinned sample 25% consent version and its exact ledger split. The public auction shell is unchanged.
- Tests: `auctions/domain/*.test.ts`, `auctions/lots.test.ts`, `auctions/lots.pg.test.ts`, `auctions/bidding.test.ts`, `auctions/bidding.pg.test.ts`, `auctions/payment.test.ts`, `auctions/payment.pg.test.ts` (capture versus expiry), `auctions/letters.test.ts`, seeds and browser `131-auction-lots.spec.ts`, `132-auction-bidding.spec.ts`, `133-auction-payment.spec.ts`.

### payments

Payment batches, Checkout, the gateway webhook, offline payments, payments needing review, and refunds (`refunds/`). Gateway selection: [Payment gateway](#payment-gateway).

**Tables** (`payments.ts`, `refunds.ts`, `payment-test-gateway.ts`):

| Table                                       | Holds                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `payment_batch`                             | One gateway order: total in paise, status, capture method (`gateway` or `offline`). Never deleted.           |
| `payment_batch_item`                        | One registration's fee in a batch. A partial unique index lets only one live batch hold a registration.      |
| `gateway_webhook_event`                     | One row per webhook, keyed by gateway and event id. No body stored (it carries the payer's email and phone). |
| `offline_payment`                           | A cheque, transfer or cash that finance recorded, with reference and proof file. One per batch.              |
| `payment_review_case`                       | One per captured payment the batch couldn't accept.                                                          |
| `refund`, `refund_item`                     | A refund and the registrations it covers. Only one live refund per item.                                     |
| `gateway_test_order`, `_payment`, `_refund` | The fallback test checkout only.                                                                             |

**Use cases:**

| Use case                                                                                              | Who may call (action)                                            | Page                                                                                    |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `payInstitutionFees`, `confirmCheckout`, `payTestCheckout`, `getFeesToPay`, `getPaymentBatch`         | coordinator, institution admin (`payments.pay`, `payments.read`) | `/institution/registrations/[ref]/pay`, `.../payments/[batchId]`                        |
| `receiveGatewayWebhook`                                                                               | anyone; the signature authorises it                              | `/api/webhooks/razorpay`                                                                |
| `requestOfflinePaymentProofUpload`, `recordOfflinePayment`                                            | finance, staff admin, super admin + step-up                      | `/admin/payments/batches/[id]`                                                          |
| `listPaymentReviewCases`, `getPaymentReviewCase`, `getPaymentBatchForStaff`, `getOfflinePaymentProof` | money staff                                                      | `/admin/payments/review`, `/admin/payments/review/[id]`, `/admin/payments/batches/[id]` |
| `resolvePaymentReviewCase`, `recordDashboardRefund`                                                   | money staff + step-up                                            | `/admin/payments/review/[id]`                                                           |
| `requestRefund`                                                                                       | competition manager, staff admin, super admin                    | `/admin/payments/batches/[id]/refund`                                                   |
| `approveRefund`, `rejectRefund`, `retryRefund`, `recordManualRefund`                                  | finance only + step-up                                           | `/admin/refunds/[id]`                                                                   |
| `listRefunds`, `getRefund`, `getRefundableBatch`                                                      | finance, staff admin, super admin, competition manager           | `/admin/refunds`                                                                        |

**Payment batch states** (`domain/batch-status.ts`):

| From                  | Event → new status                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `created`             | `order_opened` → `order_created`; `order_refused` → `failed`; `superseded` or `competition_cancelled` → `cancelled`; `offline_recorded` → `captured` |
| `order_created`       | `captured` → `captured`; `superseded` or `competition_cancelled` → `cancelled`; `offline_recorded` → `captured`; `review_opened` → `needs_review`    |
| `captured`            | none. A paid batch stays paid; refunds are separate rows.                                                                                            |
| `failed`, `cancelled` | `review_opened` → `needs_review`                                                                                                                     |
| `needs_review`        | `review_confirmed` or `review_cleared` → `captured`; `review_dismissed` → `cancelled`                                                                |

**Refund states** (`domain/refund-status.ts`). Kinds: `discretionary` (starts `requested`), `cancellation` and `duplicate` (start `approved`).

| From                   | Event → new status                                                           |
| ---------------------- | ---------------------------------------------------------------------------- |
| `requested`            | `approved` → `approved`; `rejected` → `rejected`                             |
| `approved`             | `sent` → `processing`; `processed` → `refunded`; `gateway_failed` → `failed` |
| `processing`           | `processed` → `refunded`; `gateway_failed` → `failed`                        |
| `failed`               | `retried` → `approved`; `rejected` → `rejected`                              |
| `refunded`, `rejected` | none                                                                         |

Nobody may decide a refund they requested (`same_person`). Methods: `gateway`, or `manual` for a batch paid offline. Kind `foreign_payment` (#106) returns a donation's foreign payment at once, approved by the system.

**Purposes** (`purposes.ts`, #106): `syncBatch`, resolving a review case and settling a refund hand a batch whose `purpose` isn't `registration_fee` to that purpose's module, in the same transaction. The `auction_sale` purpose (#133) uses the same funnel; accepted captures and review liability postings are atomic with offer changes.

**Review cases** (`domain/review-case.ts`): reasons, in check order: `already_paid`, `registration_cancelled`, `amount_mismatch`, `registration_closed`, `batch_superseded`, `paid_while_in_review`, `participation_consent_required`. Outcomes `confirm`, `refund` or `keep`; `confirm` only when the reason allows it, the batch wasn't captured, the currency is INR and the amount positive. A resolution reason of 10 to 2,000 graphemes is required.

**Money rules:**

- Every amount is a positive `bigint` in paise (`amount_minor`). Refunds must be INR.
- **The gateway decides.** A Checkout return, a webhook or paying again only names a batch. `sync-batch.ts` reads the order's payments from the gateway and decides in one locked transaction (`domain/capture-decision.ts`). Known payment ids are never acted on again, so a batch is confirmed once and each payment reviewed once.
- **Webhooks:** the signature is checked in `src/server/ports/razorpay/webhook.ts`. A replayed event id answers `duplicate`. Refund events sync refunds (`refunds/sync-refund.ts`).
- **Refund idempotency:** every gateway refund goes through `sync-refund.ts` with an idempotency key of refund id and attempt number, plus notes naming both. If an answer is lost, the next run finds the refund by its notes and adopts it.
- `refund.dashboard_processed` tells the payer after finance records a dashboard refund of a receipt in another currency.

**Events:** `payment.batch_captured` (receipt and ledger), `refund.approved` → `refunds.send`, `refund.processed` (message and ledger), `refund.failed`.

**Missing:** a sweep that re-checks open batches against the gateway ([Code gaps](#code-gaps)).

- **Tests:** `receive-gateway-webhook.test.ts`, `review-detection.test.ts`, `resolve-review-case.test.ts`, `refunds/gateway-outcomes.test.ts`, `refunds/receipt-compatibility.pg.test.ts`, port contract `src/server/ports/payment-gateway.contract.ts`; E2E `77-*.spec.ts`, `79-offline-payments.spec.ts`, `80-refunds.spec.ts`.

### privacy

The data inventory, its admin page, the retention sweep and legal holds (#114).

- **Inventory** (`inventory.ts`, explained in [`docs/privacy/data-inventory.md`](docs/privacy/data-inventory.md)): each personal-data column with its purpose and retention period. Every period says `toConfirm: true` until counsel confirms (HR-31); financial records have an 8-year floor.
- **Coverage** (114-1, `domain/coverage.ts`): every schema column is classified exactly once, either as personal (category, owner, policy, and what happens on expiry: `delete_row`, `set_null`, `tombstone`, ...) or as not personal (`non-personal.ts`). **A new column fails `domain/coverage.test.ts` until you classify it.**
- **Use cases:** `getInventory` (super admin, staff admin); `runRetentionSweep` (worker or CLI); `previewRetentionSweep` (super admin); `placeLegalHold`, `releaseLegalHold` (super admin + step-up); `listLegalHolds` (super admin, staff admin).
- **Tables** (`privacy.ts`): `legal_hold`, `retention_run_progress`.
- **Sweep** (114-2): runs `privacy.retention_sweep` in the 03:30 IST nightly run. A policy registry (`policies/`) holds one policy per kind of record. The setting `retention.enforce` is **off by default**, so a run only counts; one `retention.<key>Days` setting per policy. It removes dispatched outbox rows, message deliveries, captured messages, quarantined files, expired sessions and verifications, old invitations, released holds, closed contact messages after 24 months, safeguarding reports after their period, and financial records after their floor. A legal hold stops a record being removed. The registry is `SWEPT_POLICIES` and `LIFECYCLE_POLICY_KEYS` in `policies/index.ts`; module-owned policies (safeguarding reports, `BREACH_RECORDS`) are in `policies/module-owned.ts`. `institution.created_by` and `offline_payment.proof_file_asset_id` stay `NOT NULL`, so the sweep never nulls them. Capture mailboxes no longer prune on send and verification cleanup is off: the sweep owns both, so wherever `retention.enforce` is off captured messages and expired verifications pile up until a super admin turns it on.
- **Pages:** `/admin/privacy` (inventory, sweep preview and the legal-hold forms, `_components/hold-forms.tsx`).
- **Rights requests, export and erasure:** [`privacy/requests`](#privacy-requests) (#115).
- **Seed:** `src/server/seed/privacy.ts`.
- **Tests:** `inventory.test.ts`, `domain/coverage.test.ts`, `inventory-view.test.ts`, `sweep.test.ts`, `holds.test.ts`, `quarantined-files.test.ts`, `financial-retention.pg.test.ts`, `hold-session.pg.test.ts`; E2E `114-privacy-inventory.spec.ts`, `114-privacy.spec.ts`.

### privacy requests

Privacy rights requests and the grievance officer's queue (#115), in `src/server/modules/privacy/requests/`: a user, or a verified guardian for a linked child, asks for a copy of the data, a correction or an erasure; the **grievance officer** answers by the due date.

- **Tables** (`privacy-requests.ts`): `privacy_request` (reference `PR-{YY}-` + 6; type, status, relation, subject as `(subject_kind, subject_id)` with no foreign key so it outlives an erasure; correction details, refusal reason and resolution encrypted; export and erasure-approval columns), `privacy_request_note` (encrypted, never edited, never shown to the requester), `privacy_overdue_digest` (one row per IST day), `erasure_record` (ids only: subject, every account and profile covered, what was done with each kind of record, the latest date a kept kind lapses).
- **States** (`domain/request-status.ts`): `submitted` → `in_progress` (start, assign), `rejected`, `cancelled` (requester, only before work starts); `in_progress` → `completed` (a correction, an export), `partially_completed` (an erasure that kept something), `rejected`. Closed statuses are final.
- **Who files what** (`domain/filing.ts`): anyone signed in about themselves; a verified guardian about a linked child under 18; a teen (13 to 17) asks for access and correction, erasure goes through their guardian. One open request of each type per person (advisory lock, `submit.pg.test.ts`).
- **Use cases:** requester `submitPrivacyRequest`, `listMyPrivacyRequests`, `getMyPrivacyRequest`, `cancelPrivacyRequest`, `listPrivacyRequestSubjects`, `getPrivacyExportLink`; officer `listGrievanceQueue`, `getGrievanceRequest` (audited), `assignPrivacyRequest`, `startPrivacyRequest`, `addPrivacyRequestNote`, `rejectPrivacyRequest`, `completeCorrection`, `buildSubjectExport`, `previewErasure`, `executeErasure` (step-up); worker `flagOverduePrivacyRequests`.
- **Who may call** (`policy.ts`): a request is read by whoever filed it and the verified guardian of the child it is about; only whoever filed it cancels it or downloads its export (staff never do). Everything else is `grievance_officer` only (a global staff role; super admin is not a wildcard).
- **Export** (`subject-data/`): the worker collects every section of the person's data (`sections.ts`: rows decrypted, sign-in secrets and keyed hashes withheld; the ids of other rows naming them; their own uploads' bytes), checks each row is theirs (`guard.ts`), and stores a store-only ZIP (`zip.ts`) at `<prefix>privacy_export/<id>.zip`, outside the Files module. The link works for `privacy.exportLinkHours`, then a delayed job deletes the ZIP. Account-linked donor identity/contact/PAN, gifts, recurring mandate details and frozen receipts are included with explicit field allowlists; receipt bearer links, checkout hashes, subscription credentials and private finance proof are excluded. Gifts without an account link are not attributed by matching email. `sections.test.ts` fails until a new table about a person is exported, referenced or left out with a reason.
- **Erasure** (`subject-data/erasure-plan.ts`, `erasure.ts`): the officer previews what is deleted, anonymised, withdrawn and kept (with the basis and until when), and approves that plan by its fingerprint; the worker re-plans and refuses a changed plan. Consents are withdrawn (method `staff_recorded`), entries and their files deleted, a profile with a paid registration anonymised, payments and consent evidence and the audit log kept, the account kept while a payment it made is under its 8-year floor (setting), evidence kept under a legal hold. Optional donor recognition (individual wall names and organisation disclosure) is withdrawn even under a hold, and a durable cancellation request stops every live account-linked recurring mandate. The worker waits for provider-confirmed cancellation and reconciles late charges via the ordinary refund path before removing account data; provider failures leave the request open and retryable. Donation and receipt records and ledger postings remain intact. A deleted account's owner gets the `privacy_request.erased` email directly.
- **Settings:** `privacy.requestDueDays` (30), `privacy.erasureDueDays` (30), `privacy.exportLinkHours` (72), `privacy.erasureEnabled` (off; seeded on locally), `privacy.erasureKeepsPayerAccount` (on), `retention.privacyRequestsDays` (1095). All wait for counsel (HR-30).
- **Pages:** `/dashboard/privacy`, `/dashboard/privacy/new`, `/dashboard/privacy/[id]`; staff `/admin/privacy/requests`, `/admin/privacy/requests/[id]`.
- **Export ownership:** coordinator- or guardian-uploaded entry files, signed forms and artwork photos follow the subject's validated record, not the uploader. A personal export lists uploader-only file references without including another participant's work. Fee items follow the registration; the shared school payment batch belongs only to its payer.
- **Events:** `privacy_request.submitted`, `.rejected`, `.completed`, `.overdue_digest` → `notifications.dispatch` (audiences `privacy_requester`, `grievance_officers`, `grievance_digest`); `privacy_request.export_requested` → `privacy.build_export`; `privacy_request.export_expired` (delayed) → `privacy.expire_export`; `privacy_request.erasure_approved` → `privacy.execute_erasure`.
- **Migrations:** `0092_115_pre_enum_role_grievance_officer` (rule F2), `0093_115_privacy_requests`, `0094_115_privacy_request_messages`, `0095_115_erasure_record`, `0096_115_erasure_notice`.
- **Tests:** `requests/*.test.ts`, `requests/domain/*.test.ts`, `requests/subject-data/*.test.ts`, `submit.pg.test.ts`; E2E `115-privacy-requests.spec.ts`.

### public-forms

Shared guards for public forms (#113).

- **Tables** (`public-forms.ts`): `form_rate_limit` (counts per form, scope and keyed hash of the IP network or address; never the raw value), `human_check_redemption` (spent challenges). Both clean up after themselves.
- **Use case:** `issueHumanCheckChallenge`: anyone, signed in or out; platform actors refused.
- **Helpers:** `takeFormAllowance`, `formKeyedHash`, `publicSender`, the proof-of-work check (`proof-of-work-check.ts`, port `src/server/ports/human-check.ts`).
- **Callers:** contact and safeguarding submissions. **Open:** the proof-of-work difficulty is a default (HR-51).

### registration

Institution registrations, their students' enrolments, and confirming registrations once paid.

- **Tables** (`registration.ts`, shared with `participants` and `guardians`): `institution_registration` (one institution in one competition; Registration reference `{code}-I-` + 5), `participant_profile` (`owner_kind` `institution`, `self` or `guardian`), `registration` (one participant in one competition; `route` `institution` or `individual`; a confirmed one gets a Registration number `{code}-R-` + 6).
- **Use cases:** `registerInstitutionForCompetition`, `listCompetitionsForInstitution`, `enrolStudent`, `listEnrolledStudents`, `withdrawStudent`, `importStudents`, `describeStudentImport`. Not a use case: `confirmRegistrations()` (`confirm.ts`), called by payments inside its capture transaction.
- **States** (`domain/registration-status.ts`; causes `coordinator`, `participant`, `payment`, `guardian`, `cancellation`):

  | From                                                           | To (cause)                                                         |
  | -------------------------------------------------------------- | ------------------------------------------------------------------ |
  | (new, institution route)                                       | `enrolled` (coordinator)                                           |
  | (new, individual route)                                        | `pending_payment`, or `pending_guardian` for a minor (participant) |
  | `enrolled`                                                     | `withdrawn` (coordinator), `confirmed` (payment)                   |
  | `pending_payment`                                              | `confirmed` (payment)                                              |
  | `pending_guardian`                                             | `pending_payment` (guardian, participant), `withdrawn` (guardian)  |
  | `confirmed`                                                    | `refunded` (payment, once the refund's money is back)              |
  | `enrolled`, `pending_payment`, `pending_guardian`, `confirmed` | `cancelled` (cancellation)                                         |
  | `withdrawn`, `refunded`, `cancelled`                           | nothing                                                            |

- **Rules:** the **registration window** follows the competition's status, and the closing instant closes it even if a status job runs late. Enrolling or withdrawing needs an open window and a verified institution. The age group is the age in completed years on the cut-off date. A student is recognised again by name and date of birth, or roll number, through a keyed hash. **Student import:** every CSV row follows the single-enrolment rules; good rows are enrolled, bad rows come back as a report; nothing of the file is kept. Withdrawing keeps the row; enrolling again makes a new one. A minor's registration confirms only with the guardian's participation consent.
- **Who may call:** no `policy.ts`; every use case authorizes `institution.coordinate` for that institution.
- **Pages:** `/institution/competitions`, `/institution/registrations/[ref]` (list, enrol, withdraw), `.../students/new`, `.../import` (with `template.csv` and `sample.csv`). No staff page lists registrations.
- **Events:** `registration.institution_registered` → `registration.notify_principal`; `registration.confirmed` → `registration.send_confirmation`.
- **Missing:** an adult can't withdraw their own unpaid registration; principal and confirmation SMS wait for DLT (HR-14).
- **Tests:** `enrol-student.test.ts`, `enrol-student.pg.test.ts`, `import-students.test.ts`, `register-institution.test.ts`; E2E `75-*.spec.ts`, `76-import-students.spec.ts`.

### reminders

Named reminders before a deadline, sent to whoever still owes it when each one runs (#84 unit 84b). The first is `entry_submission_due`.

- **Registry** (`registry.ts`): each reminder is a `ReminderDefinition`: its name, its subject type (`competition`, `physical_artwork` or `event`), the hour settings that time it, its message template, its deadline (`deadlineOf`), the subjects the sync visits, who owes it (`owes`, as groups of registrations and the roster roles to remind) and its template values. **Adding one** (#90 school-round shortlist, #93 dispatch, #125 events): a file in `definitions/`, one line in `REMINDERS`, its hour settings in the settings catalogue (group `reminders`, copy in `adminSettings.json`), and a custom migration with its template and matching routes on `reminder.due` (like `0080_84_reminder_messages`). `registry.test.ts` fails until all four are there. An event (#125) has its own live account audience instead of a competition roster; email and in-app only.
- **Table** `reminder_job` (`src/server/db/schema/reminders.ts`): one row per planned reminder: name, subject, offset, the deadline it was planned for, `fire_at`, `status` (`scheduled`, `fired`, `cancelled`, `superseded`; all in the first migration), `fired_at`. A partial unique index allows one live plan per reminder, subject, deadline and offset. No personal data; who was reminded is in `message_delivery`, keyed by the row's id.
- **Scheduling** (`schedule-reminders.ts`, `domain/schedule.ts`): `competition.published`, `.key_dates_changed` and `.cancelled` → `reminders.schedule`, plus the hourly `reminders.sync`. Rows that still match the deadline and the settings stay; the rest are superseded (cancelled with their competition); each new row is saved with a delayed `reminder.due` event at `fire_at`. An offset whose time has gone is skipped, not sent late.
- **Running** (`run-reminder.ts`): `reminder.due` → `reminders.run` locks the row and checks it against things as they are now: the deadline unchanged and ahead, the offset still in settings, no nearer reminder due too (after an outage only the nearest goes). Then it asks who owes the deadline, plans a competition roster through `announcements/delivery-plan.ts` and sends through `roster-delivery.ts`; for events it uses the common notification dispatcher with its scoped reminder template. A fired row's retry sends only what didn't go. Each firing is audited (`reminder.fired`, by the system).
- **`entry_submission_due`** (`definitions/entry-submission-due.ts`): `submissions_close`; offsets `reminders.entrySubmissionDueFirstHours` (72) and `...SecondHours` (24), 0 for none (HR-37). A confirmed registration owes it with no entry, or only a rejected or failed one (`processing` counts as made). Individuals: the adult, or a minor's guardians. Schools, under `all_participants` only: each coordinator, once per run. Template `reminders.entry_submission_due` (email, in-app, SMS once DLT-registered, HR-14; copy HR-36).
- **Use cases** (`index.ts`): `scheduleReminders`, `syncReminders` (`reminder.schedule`: the worker or the seed), `runReminder` (`reminder.run`: the worker). No person calls them; there is no page.
- **Migrations:** `0079_84_reminders`, `0080_84_reminder_messages`. **Seed:** `seed/reminders.ts` plans the seeded competitions' reminders.
- **Tests:** `reminders-*.test.ts`, `registry.test.ts`, `domain/*.test.ts`, `reminders.pg.test.ts`, `seed/reminders.test.ts`.

### safeguarding

The public "report a concern" form and the **safeguarding lead**'s queue.

- **Tables** (`safeguarding.ts`): `safeguarding_report` (words in encrypted columns), `safeguarding_incident_log` (`note`, `status_change`, `escalation`; append-only, `drizzle/0029_116_incident_log_append_only.sql`).
- **Use cases:** `submitSafeguardingReport`, `listSafeguardingReports`, `viewSafeguardingReport`, `moveSafeguardingReport`, `assignSafeguardingReport`, `addIncidentLogEntry`.
- **States** (`domain/report-status.ts`): `new` → `triaged` (sets severity `critical`/`high`/`medium`/`low`); `triaged` → `investigating` or `resolved`; `investigating` → `escalated` (with the authority's reference) or `resolved`; `escalated` → `resolved`; `resolved` final; later facts go in the incident log.
- **Rules:** works without an account; the answer reveals nothing about the report. Human check plus a per-IP limit (`safeguarding.reportsPerIpPerHour`, default 10). Reference `SG-{YY}-` + 6. Notes up to 4,000 characters. **Retention:** 7 years after resolution or until the child turns 25, whichever is later; open reports are kept while open.
- **Who may call:** anyone may submit. Everything else: `safeguarding_lead` only; super admin is not allowed.
- **Pages:** `/safeguarding/report`, `/safeguarding/report/sent` (with the quick-exit bar from `src/app/@exit/`); staff `/admin/safeguarding`, `/admin/safeguarding/[id]`.
- **Events:** `safeguarding.report_submitted`; leads get `safeguarding.report_alert`, which never includes the contents. **Open:** HR-48.
- **Tests:** `submit.test.ts`, `queue.test.ts`, `policy.test.ts`, `retention-policy.test.ts`; E2E `116-safeguarding-reports.spec.ts`.

### school-round

A school's first Round on the institution route (#89). The words are in `GLOSSARY.md` (School round, Category, Panel, Shortlist, School position, Judging attestation).

- **Tables** (`school-round.ts`): `school_round` (one per institution registration, unique; status `open`, `overdue`, `finalised`, `closed_on_behalf`, all declared now; the attestation and finalise columns; `families_notified_at`), `school_round_panel_member`, `school_round_pick` (a row exists exactly when the entry is shortlisted; `position` nullable; unique position per round and category), `school_round_transition`.
- **Opening:** `competition.school_judging_started` (emitted by `makeScheduledMoves` when a competition enters school judging) → `school_round.open_rounds`: one open round per active institution registration with at least one confirmed student, even with no entries. Safe to repeat.
- **Use cases:** `getSchoolRound`, `recordPanel` (1 to 10 members, name and role up to 120 characters; replaces the list), `saveShortlist` (one category at a time over `domain/picks.ts`: only `submitted` entries of that category, up to `shortlist_per_category`, positions 1 to `school_positions`, each once; a refused save names every problem and changes nothing), `finaliseSchoolRound`, `listSchoolRoundOutcomes` (`pending` until finalised, then `shortlisted` with position or `not_shortlisted`; for M4 #100). Changes lock the round row; `open` and `overdue` rounds can be changed while the competition is in judging (`round_not_editable`).
- **Finalising** (`domain/finalise.ts` plans it): needs a panel, the conduct certification (#87) and the judging attestation (`finalise_blocked` lists every blocker). In one transaction each pick moves `submitted → school_shortlisted → submitted_to_foa` (all-participants scope; owner decision 2026-11-19) and every other entry of the registration `not_shortlisted`, through `entries/school-round-outcome.ts`; the round records who attested and finalised and the statement version (`domain/judging-statement.ts`, wording HR-36); one audit row `school_round.finalised`; and `school_round.shortlist_finalised`, emitted nowhere else (`only-finalise-emits.test.ts`). Under shortlist-only scope (#91), the coordinator creates each pick's entry during the school round, with a digital file and versioned declarations. It goes to FOA only after both the upload is live and the round is finished.
- **Families:** `school_round.queue_family_outcomes` queues one `entry.school_shortlisted` or `entry.not_shortlisted` per entry, or `registration.not_shortlisted` for a confirmed student without an entry in shortlist-only scope, once per decision (`families_notified_at`); `school_round.send_family_outcome` emails the family contact (a minor's guardian or the adult student) by the `family_contact` route (`drizzle/0103_89_school_round_messages.sql`). Email only (HR-14).
- **Who may call:** `school_round.read`, `.manage`, `.finalise`: the institution's coordinators and authorised person. `school_round.outcomes.read`: the platform, a competition manager of the competition (or global), the institution.
- **Page:** `/institution/registrations/[ref]/school-round` (panel form, a form per category, the finalise checklist and attestation, the finalised shortlist); linked from the submissions roster.
- **Seed:** `src/server/seed/school-round.ts`: Kinder Skies (SKIES26, now all-participants) has the verified school's open round with three submitted entries, a panel of two and two picks, one placed 1st; conduct not certified.
- **Migrations:** `0102_89_school_round`, `0103_89_school_round_messages`.
- **Deadline and corrections (#90):** the status job at `school_round_closes` marks unfinished rounds `overdue` and tells coordinators; nothing finalises automatically. The `school_round_shortlist_due` reminder uses the shared registry, with 72- and 24-hour defaults. Competition status reaches `foa_judging` at that date only once every school round is finished. `listSchoolRoundsForManager`, `closeSchoolRoundOnBehalf` (overdue only, reason required, applies the school’s draft picks), and `reopenSchoolRound` (only during school judging, reverts entry histories, keeps draft picks, refuses verified entries) are scoped to competition managers, on `/admin/competitions/[id]/school-rounds`. Closing on behalf emits `school_round.closed_on_behalf` and is audit-logged. Reopening resets the old attestation and only changed family outcomes or positions are emailed again (`school_round_family_notice`).
- **Shortlist-only (#91):** `startShortlistedEntry` and `completeShortlistedEntry` are scoped to the school's coordinators. They create the entry, pick and versioned `school_round_declaration` together, within the category's shortlist limit. No entry is manufactured for an unshortlisted student. A failed upload can be retried after the round finishes; the registration-keyed `school_round_family_notice` deduplicates outcomes across reopening in both scopes.
- **Tests:** `domain/*.test.ts`, `open-school-rounds.test.ts`, `record-panel.test.ts`, `save-shortlist.test.ts`, `finalise-school-round.test.ts`, `family-outcomes.test.ts`, `list-school-round-outcomes.test.ts`, `only-finalise-emits.test.ts`, `seed/school-round.test.ts`; E2E `89-school-round.spec.ts`, `90-overdue-rounds.spec.ts`; #90 use-case tests `overdue-school-rounds.test.ts`, `manage-round.test.ts`.

### second-factor

Staff TOTP or passkey, step-up, staff session lifetimes. Overview: [Sign-in, sessions and the second factor](#sign-in-sessions-and-the-second-factor).

- **Tables** (`second-factor.ts`): `second_factor` (`totp` or `passkey`), `session_second_factor`, `second_factor_lockout`, `webauthn_challenge`.
- **Use cases:** `startTotpEnrolment`, `confirmTotpEnrolment`, `verifySecondFactor`, `mySecondFactors`, `staffAccess`, `removeSecondFactor`, `resetSecondFactors`, `startPasskeyRegistration`, `finishPasskeyRegistration`, `startPasskeyVerification`, `finishPasskeyVerification`.
- **Rules:** 5 failures in 15 minutes lock the user (not the session) for 15 minutes. A passkey challenge is answered once within 5 minutes. TOTP secrets are sealed by `secret-box.ts`. The staff session limit is enforced at session creation, at role grant and at actor resolution.
- **Who may call:** view, enrol, verify: signed in. Remove: `stepUp(signedIn)`. Reset: `stepUp(super_admin)`.
- **Pages:** `/account/security`, `/auth/second-factor`, `/auth/step-up`, the gate in `src/app/(staff)/layout.tsx`. **Missing:** no page calls `resetSecondFactors` yet (the super admin's recovery path).
- **Tests:** `totp.test.ts`, `passkey.test.ts`, `step-up.test.ts`, `staff-gate.test.ts`, `reset-revocation.pg.test.ts`; E2E `60-staff-two-factor.spec.ts`.

### settings

Runtime settings a super admin changes without a deploy.

- **Table:** `setting`. **Use cases:** `listSettings` (super admin), `changeSetting` (`stepUp(super_admin)`). `readSetting` and `databaseSettings` back the `settings` port.
- **Page:** `/admin/settings`.
- **Sign-up (#343):** `auth.signupMode` is closed, listed addresses only, or open. Local and CI default open. Production defaults to listed and stays closed until the privacy notice and terms have published revisions and a super admin records an owner sign-off issue after Step-up. Production listed sign-up requires a matching WorkOS invitation and FOA allowlist entry. Approved open sign-up accepts a verified WorkOS email without an invitation. Closing or narrowing access requires no sign-off. Settings changes audit previous and new values and any sign-off by issue number. The allowlist stores normalized addresses encrypted with a separate blind index; added addresses expire after 30 days and removal revokes access immediately. Sign-in is separate.
- **Catalogue** (`catalogue.ts`):

  | Key                                                                          | Default    | Note                                                  |
  | ---------------------------------------------------------------------------- | ---------- | ----------------------------------------------------- |
  | `auth.staffSessionHours`                                                     | 12         | 1 to 24                                               |
  | `auth.emailSignIn`                                                           | true       | production also needs WorkOS ready                    |
  | `auth.googleSignIn`                                                          | false      | requires WorkOS Google OAuth and policy-copy approval |
  | `sms.enabled`                                                                | false      | waits for HR-14                                       |
  | `org.has80G`, `org.fcraEnabled`                                              | false      | HR-16                                                 |
  | `org.legalName`, `org.registrationType`, `org.registrationNumber`, `org.pan` | empty      | HR-21                                                 |
  | `safeguarding.reportsPerIpPerHour`                                           | 10         | HR-48                                                 |
  | `breach.authorityEmail`                                                      | empty      | HR-49                                                 |
  | `ledger.manualEntryApprovalThresholdRupees`                                  | 50000      | manual entries above it wait for a second approver    |
  | `ledger.approvalExpiryDays`                                                  | 7          | 1 to 90                                               |
  | `ledger.accountantExport`                                                    | false      | HR-47; seeded on                                      |
  | `reminders.entrySubmissionDueFirstHours`, `...SecondHours`                   | 72, 24     | hours before submissions close; 0 for none (HR-37)    |
  | `retention.enforce`                                                          | false      | the sweep only counts until a super admin turns it on |
  | `retention.<policy>Days`                                                     | per policy | one per retention policy                              |
  | `privacy.requestDueDays`, `privacy.erasureDueDays`                           | 30         | days to answer a rights request; HR-30                |
  | `privacy.exportLinkHours`                                                    | 72         | a data export's link, then the export is deleted      |
  | `privacy.erasureEnabled`                                                     | false      | carrying out erasures waits for HR-30                 |
  | `privacy.erasureKeepsPayerAccount`                                           | true       | keep a payer's account under the financial floor      |
  | `volunteers.applicationsOpen`                                                | false      | HR-55, HR-38; seeded on for local runs                |
  | `volunteers.minAgeYears`, `volunteers.guardianApprovalBelowAgeYears`         | 14, 18     | 13 to 18 and 18 to 21 years (HR-57)                   |
  | `adoption.minAdopterAgeYears`                                                | 18         | 18 to 25 years (HR-62)                                |

- **Tests:** `settings.test.ts`, `catalogue.test.ts`, `values.test.ts`; E2E `62-settings.spec.ts`.

### verification

FOA verification of digital entries (#92).

- **Use cases:** `listVerificationQueue`, `getVerificationEntry`, `verifyEntry`, `sendBackEntry` (global FOA verifier, staff second factor required); `resubmitEntry` (participant, guardian or school coordinator).
- **Rules:** school-route entries are forwarded by the finished school round, individual entries at submissions close. A verifier may verify or send back with a reason; the decision records entry history, audit and notification. A sent-back entry may be corrected until its captured deadline (`entries.resubmissionDays`, default seven); a changed file must pass processing before the entry returns to FOA.
- **Tables and pages:** `entry_verification`, preserving each decision and resubmission; `/admin/verification`, `/admin/verification/[id]`, and correction actions on entry detail pages. Tests: `verification/*.test.ts`, `verification/domain/decide.test.ts`, E2E `92-foa-verification.spec.ts`.

### volunteers

People apply to volunteer, and FOA vets anyone who will work near children (#123). Approved volunteers manage service assignments and hours; #124 adds numbered service certificates and the engagement milestone.

- **Table** `volunteer_application` (`src/server/db/schema/volunteers.ts`): interests (`volunteer_interest[]`), weekly availability (jsonb), the encrypted date of birth the age gate counted from (copied from the applicant's participant profile when they have one, typed otherwise), the guardian who decided, the two consent events an approval rested on, who decided and an encrypted decline reason. One open application per person (partial unique index).
- **States** (`domain/application-status.ts`, every value in the first migration): `awaiting_guardian` → `submitted`, `guardian_declined` or `withdrawn`; `submitted` → `approved`, `declined` or `withdrawn`; the rest are final, and the person applies again with a new application. `approved` is reachable only from `submitted`.
- **Rules:** age on India's calendar at `ctx.clock` (`ageAt`); under `volunteers.minAgeYears` (14) refused with nothing written; under `volunteers.guardianApprovalBelowAgeYears` (18) needs a verified guardian actively linked to the teen's guardian-kept profile, or it is refused (`guardian_required`). A linked teen's age is always the one their guardian entered. A bad stored setting only makes the rule stricter. Both declarations are consent purposes (`volunteer_safeguarding_declaration`, `volunteer_code_of_conduct`) recorded through the consent log on their current versions at apply time; approval needs both current (`*_missing`, `*_outdated`, `*_unpublished`), and an applicant re-accepts a republished one from their page. Approval grants the global `volunteer` role through `grantGlobalRole` (audit `role.granted` names the community manager).
- **Use cases:** `applyToVolunteer`, `acceptVolunteerDeclarations`, `myVolunteerApplication` (signed in, own only); `decideAsGuardian`, `childVolunteerApplication` (the teen's verified guardian); `withdrawVolunteerApplication` (the applicant or that guardian); `listVolunteerApplications`, `getVolunteerApplication`, `declineVolunteer` (community manager, super admin); `approveVolunteer` (the same, with step-up).
- **Pages:** `/dashboard/volunteer`, `/guardian/children/[id]/volunteer`, staff `/admin/volunteers`, `/admin/volunteers/[id]`. Staff publish the declarations at `/admin/consent-documents`; drafts are in `src/content/legal/volunteer-declarations.ts`.
- **Events:** `volunteer.guardian_approval_requested`, `volunteer.application_submitted`, `volunteer.application_approved`, `volunteer.application_declined` → `notifications.dispatch`, audiences `volunteer_applicant` (a teen in the inbox only), `volunteer_guardians` and `community_managers` (`message-audiences.ts`).
- **Gated:** applying is refused until a super admin turns on `volunteers.applicationsOpen` (off in production until HR-55 and HR-38); production also has no declaration versions until FOA publishes them, so applying refuses `declaration_unpublished` there.
- **Retention:** `volunteerApplications` deletes a declined or withdrawn application 365 days after it closes (`privacy/policies/volunteers.ts`); an approved one stays while the person volunteers (HR-31).
- **Migrations:** `0081_123_pre_volunteer_consent_purposes` (rule F2), `0082_123_volunteer_applications`, `0083_123_volunteer_messages`.
- **Seed:** `src/server/seed/volunteers.ts`: community manager Neha Kapoor (`community-manager@example.test`, seed authenticator), approved volunteer Priya Nair, Arjun Mehta waiting for the community team, and Rohan Desai's application waiting for Kavita Desai.
- **Tests:** `domain/*.test.ts`, `apply.test.ts`, `guardian-decision.test.ts`, `review.test.ts`, `policy.test.ts`, `volunteer-messages.test.ts`, `decide.pg.test.ts`, `src/server/seed/volunteers.test.ts`; E2E `123-volunteer-applications.spec.ts`.
- **Service (#124):** Community managers create drafts, publish, assign current global volunteers, remove assignments or cancel; assigned volunteers and managers can start and complete work. `domain/task-status.ts` is the transition table. Individual assignment history remains; logs are integer minutes on an IST calendar day, 1–1440 minutes total non-rejected per volunteer/day. Hours are submitted against an actual task/assignment; managers other than the volunteer decide once. Only approved hours count in `getMyVolunteerRecord`, the reporting seam and certificates. First approval writes the lifetime volunteer milestone, all approvals write one timeline item per hours entry. Personal work notes and reasons are encrypted.
- **Certificates:** `requestVolunteerCertificate` snapshots approved minutes, uses shared numbering, PDF render, private downloads/share and public QR verification. Adult recipients hold a user certificate, linked teen recipients their actual participant profile; exactly one holder; no synthetic profiles. Public verification withholds names (HR-55), shows snapshot duration and date. Same total returns the current active number; a revoked number cannot be recreated by its holder; additional approved service yields a new snapshot. Managers can retry, revoke or reissue with step-up through certificate correction. Legal holds protect service evidence; subject erasure removes service histories and generated files (including shares).
- **Pages:** `/dashboard/volunteer/{tasks,hours,certificate}`, child's volunteering history page, `/admin/volunteers/tasks`, `/admin/volunteers/tasks/new`, `/admin/volunteers/tasks/[taskId]`, `/admin/volunteers/hours`. Seed: tasks in six statuses, service entries in all three statuses, a real volunteer certificate and engagement milestone. Tests `work.test.ts`, `work.pg.test.ts`, `work-privacy.test.ts`, `124-volunteer-work.spec.ts`.

### Worker jobs and schedules

The on-demand Worker (#317) replaced the VPS worker; production moves to it at the owner's cutover (#323):

- **Outbox handlers** run when a private Vercel Queue callback drains due rows. An app commit schedules its wake-up off the response path; an enqueue outage leaves recoverable rows. Delayed work and retries wait for `availableAt`; abandoned claims wait for lease expiry. A bounded drain signals the earliest outstanding time before acknowledging. No business state or personal data enters Queues.
- **Schedules:** one 03:30 IST nightly occurrence starts the seven routine jobs in durable bounded steps and repairs due/lost signals, including future work. `offsite_copy` and essay PDF backfill have no production schedule. Reminder/date changes emit and replan work when changed, not only nightly.
- Production uses the separate Neon pooled `foa_worker` connection (`WORKER_DATABASE_URL`, `sslmode=verify-full`), in Singapore. Queues are used only on a hosted deployment (`VERCEL`) with `APP_ENV=production` (`queuesEnabled` in `src/server/outbox/vercel-wake.ts`; it reads `APP_ENV`, never `VERCEL_ENV`, and the env schema lets a Vercel deployment run only as production). A candidate deployed with `--prod --skip-domain` runs no production work before promotion: Vercel delivers a Queue message only to the deployment that [published it](https://vercel.com/docs/queues/concepts#deployments-and-versioning), and static and dynamic Schedules fire only on the environment's [current deployment](https://vercel.com/docs/schedules/concepts#environments). The candidate's smoke requests write nothing, so it publishes nothing. The Worker's pool, like the website's, is replaced after 20 s unused (`freshAfterIdle`), so the first callback after a quiet spell doesn't use connections that timed out while the instance was frozen. The Queue triggers in `vercel.json` are private; the HTTP manual drain (`/api/preview/drain`) answers only `APP_ENV=local` with its token, for E2E. An optional local-only polling worker (`pnpm worker:dev`) is also available.
- **Three queues, three topics (#349):** the default queue (`foa-outbox`, the Worker's `/api/queues/outbox`), the Scan queue (`foa-scan`, `/api/queues/scan`) and the Media queue (`foa-media`, `/api/queues/media`). The last two use separate routes in the media worker. A commit or a handler's commit rings the topic of every queue it added Deliveries to; a Scan or media Wake-up names its queue, and its long waits use one-time Schedules in that topic's namespace. A consumer rings the other queues its handlers added work to, then its own next due time, before acknowledging. The nightly run repairs lost signals for all three queues. The media consumer accepts a signal only on its own topic, uses the same `foa_worker` role and `WORKER_DATABASE_URL`, runs in `sin1`, stops claiming after one minute and has a 240 s deadline, below its leases (5 minutes; Scan 10, a placeholder until #354 measures it). It claims only the work whose processing is set up (`runnableHandlers` in `src/server/outbox/queues.ts`): today only the Institution certificate ZIP, and only with its own storage key; Scan, Derivatives and certificate renders wait for #354, #353 and #358. Deferred work stays pending. A wake from a commit or nightly repair ends without opening the database or scheduling another wake when no eligible handler is available. Its failures go through the Worker's Sentry reporting and the log archive's `worker.media_*` events. Locally, `/api/preview/drain` takes the default and Scan queues; `WORKER_QUEUE=media pnpm worker:dev` takes Scan and media.
- Late wakes, retries, and duplicate signals recheck database state. Email/SMS delivery is at least once: provider acceptance just before a Worker crash may cause another send. Payment, receipt and Outbox rows commit together; OTP delivery stays in-request.
- Registry: `src/server/outbox/handlers.ts`; event-to-handler map: `SUBSCRIBERS` in `src/server/outbox/events.ts`; explicit historical schedule disposition in `src/server/outbox/nightly.ts`. See [ADR 0008](docs/adr/0008-outbox-is-the-delivery-queue.md).

**Hosted checks (#317, run 2 December 2026 on a throwaway project; [evidence](docs/vps-exit/worker-hosted.md)):** Queues and Schedules beta access, the private triggers (404 from the platform on public HTTP), a static schedule fire, no Schedule run on a `--skip-domain` candidate, a delayed wake (due 16:50:00, dispatched 16:50:01.7), lease expiry (reclaimed 1.7 s after the lease ended), a one-time future wake created by the code and a one-time wake delivered (24 s after its minute, inside the 1-minute jitter), and Neon going idle after the jobs. The first fire found a module-load crash in the nightly callback, now fixed. Still to check, at cutover (#323): the real 03:30 IST occurrence with the Sentry `foa-nightly` check-in, Worker error alerts, and provider failures with real providers. Duplicate and retry behaviour is covered by Seam 1 tests only. Keep compatible earlier deployments through the 7-day Queue retention window: a deleted old deployment loses the delayed signals it published, and the next Drain or nightly run repairs them. Do not activate real providers for these checks.

| Job                                             | Kind                                 | Runs when                                             | Code                                                                  |
| ----------------------------------------------- | ------------------------------------ | ----------------------------------------------------- | --------------------------------------------------------------------- |
| `offsite_copy`                                  | disabled (manual only)               | no production schedule                                | `modules/offsite-copy/schedule.ts`                                    |
| `privacy.retention_sweep`                       | nightly                              | 03:30 IST                                             | `modules/privacy/schedule.ts`                                         |
| `privacy.flag_overdue`                          | nightly                              | 03:30 IST                                             | `modules/privacy/requests/overdue.ts`                                 |
| `privacy.build_export`, `privacy.expire_export` | outbox (expiry delayed)              | `privacy_request.export_requested`, at link expiry    | `modules/privacy/requests/subject-data/export.ts`                     |
| `privacy.execute_erasure`                       | outbox                               | `privacy_request.erasure_approved`                    | `modules/privacy/requests/subject-data/erasure.ts`                    |
| `ledger.reconcile_payments`                     | nightly                              | 03:30 IST                                             | `modules/ledger/backfill.ts`                                          |
| `ledger.expire_approvals`                       | nightly                              | 03:30 IST                                             | `modules/ledger/approvals.ts`                                         |
| `reminders.sync`                                | nightly                              | 03:30 IST                                             | `modules/reminders/schedule.ts`                                       |
| `notifications.dispatch`                        | outbox                               | most events                                           | `modules/notifications/dispatch.ts`                                   |
| `ledger.post_capture`, `ledger.post_refund`     | outbox                               | `payment.batch_captured`, `refund.processed`          | `modules/ledger/consumers.ts`                                         |
| `donations.expire_pending`                      | nightly                              | 03:30 IST                                             | `modules/donations/expire.ts`                                         |
| `donations.expire_abandoned_recurring`          | nightly                              | 03:30 IST                                             | `modules/donations/recurring/cancel.ts`                               |
| `files.backfill_essay_pdfs`                     | disabled (manual only)               | no production schedule                                | `modules/files/backfill-essay-pdfs.ts`                                |
| `ledger.post_donation`                          | outbox                               | `donation.captured`                                   | `modules/ledger/consumers.ts`                                         |
| `ledger.post_foreign_donation`                  | outbox                               | `donation.foreign_payment_received`                   | `modules/ledger/consumers.ts`                                         |
| `donations.send_thank_you`                      | outbox                               | `donation.captured`                                   | `modules/donations/messages.ts`                                       |
| `donations.send_receipt_link`                   | outbox                               | `receipt.link_requested`                              | `modules/donations/messages.ts`                                       |
| `donations.send_refund_notice`                  | outbox                               | `donation.refunded`                                   | `modules/donations/messages.ts`                                       |
| `refunds.send`                                  | outbox                               | `refund.approved`                                     | `modules/payments/refunds/sync-refund.ts`                             |
| `files.scan_file`                               | outbox, Scan queue, 10-minute lease  | `files.file_uploaded`                                 | `modules/files/scan-handler.ts`                                       |
| `files.process_image`                           | outbox, media queue (local only yet) | `files.processing_requested`                          | `modules/files/process-image.ts`, `src/worker-media/process-media.ts` |
| `files.process_video`                           | outbox, media queue, 20-minute lease | `files.video_processing_requested`                    | `modules/files/process-video.ts`, `ports/media-ffmpeg.ts`             |
| `entries.apply_file_outcome`                    | outbox                               | every `files.*` outcome event, `files.file_ready`     | `modules/entries/apply-file-outcome.ts`                               |
| `entries.send_family_receipt`                   | outbox                               | `entry.submitted` (school route only)                 | `modules/entries/family-receipt.ts`                                   |
| `school_round.open_rounds`                      | outbox                               | `competition.school_judging_started`                  | `modules/school-round/open-school-rounds.ts`                          |
| `school_round.queue_family_outcomes`            | outbox                               | `school_round.shortlist_finalised`                    | `modules/school-round/family-outcomes.ts`                             |
| `school_round.send_family_outcome`              | outbox                               | `entry.school_shortlisted`, `entry.not_shortlisted`   | `modules/school-round/family-outcomes.ts`                             |
| `entries.expire_upload_grant`                   | outbox, delayed                      | at grant expiry                                       | `modules/entries/upload-grants.ts`                                    |
| `entries.sweep_staged_upload`                   | outbox, delayed                      | shortly after expiry                                  | `src/server/outbox/handlers.ts`                                       |
| `cms.publish_scheduled_post`                    | outbox, delayed                      | at the publish instant                                | `modules/cms/posts/publishing.ts`                                     |
| `cms.publish_post_image`                        | outbox                               | `files.file_processed`                                | `modules/cms/posts/images.ts`                                         |
| `competitions.advance_status`                   | outbox, delayed                      | at each key date                                      | `modules/competitions/advance-status.ts`                              |
| `competitions.retry_blocked_moves`              | outbox                               | `rubric.published`, `competition.disciplines_changed` | `modules/competitions/advance-status.ts`                              |
| `registration.send_cancellation`                | outbox                               | `registration.competition_cancelled`                  | `modules/competitions/cancellation-message.ts`                        |
| `announcements.fan_out`                         | outbox                               | `competition.announcement_sent`                       | `modules/announcements/fan-out.ts`                                    |
| `reminders.schedule`                            | outbox                               | a competition published, re-dated or cancelled        | `modules/reminders/schedule-reminders.ts`                             |
| `reminders.schedule_event`                      | outbox                               | event published, changed or cancelled                 | `modules/reminders/schedule-reminders.ts`                             |
| `events.settle`                                 | outbox, delayed                      | `event.end_due`, at the current end                   | `modules/events/end.ts`                                               |
| `events.refill_places`                          | outbox                               | `event.places_changed`, after attendee erasure        | `modules/events/registrations.ts`                                     |
| `reminders.run`                                 | outbox, delayed                      | `reminder.due`, at each reminder's fire time          | `modules/reminders/run-reminder.ts`                                   |
| `campaigns.deliver_message`                     | outbox                               | `campaign.message_due`, one per recipient             | `modules/campaigns/deliver.ts`                                        |
| `breaches.fan_out`                              | outbox                               | `breach.fan_out_requested`, one page per delivery     | `modules/breaches/fan-out.ts`                                         |
| `breaches.send_authority_notice`                | outbox                               | `breach.authority_notice`                             | `modules/breaches/authority-message.ts`                               |
| `consent_links.deliver`                         | outbox                               | `consent.link_sent`                                   | `modules/consent-links/delivery.ts`                                   |
| `institutions.send_coordinator_invitation`      | outbox                               | `institution.coordinator_invited`                     | `modules/institutions/coordinators/invitation-message.ts`             |
| `contact.send_acknowledgement`                  | outbox                               | `contact_message.received`                            | `modules/contact/acknowledge.ts`                                      |
| `registration.notify_principal`                 | outbox                               | `registration.institution_registered`                 | `modules/registration/principal-message.ts`                           |
| `registration.send_confirmation`                | outbox                               | `registration.confirmed`                              | `modules/registration/confirmation-message.ts`                        |
| `guardians.send_teen_invitation`                | outbox                               | `guardian.teen_invited`                               | `modules/guardians/teen-invitation-message.ts`                        |
| `guardians.send_guardian_request`               | outbox                               | `guardian.guardian_requested`                         | `modules/guardians/guardian-request-message.ts`                       |

Missing jobs: a payment reconciliation sweep.

## Codebase map

```text
.
├── README.md                  this file
├── AGENTS.md, CLAUDE.md       agent instructions (Next 16 docs, issue tracker, labels, glossary rule)
├── GLOSSARY.md                domain dictionary: use these words in code, copy and PRs
├── docs/
│   ├── adr/                   decisions 0001-0009
│   └── privacy/               data-inventory.md, counsel-questions.md (pilot questions for counsel, #382)
├── src/
│   ├── app/                   Next.js App Router: pages, layouts, Server Actions, route handlers
│   │   ├── (auth)/            sign-in and sign-up
│   │   ├── (staff)/admin/     staff screens behind the second-factor gate
│   │   ├── (legal)/           privacy, terms, safeguarding (report form), child protection
│   │   ├── @exit/             quick-exit bar (parallel route)
│   │   ├── account/ dashboard/ participant/ guardian/ institution/ institutions/   signed-in areas
│   │   ├── competitions/ blog/ about/ impact/ donate/ contact/ documents/ ...      public pages
│   │   ├── consent/[token]/ invitations/[token]/   bearer-link pages
│   │   ├── api/               health, files, webhooks/razorpay, csp-report, capture-mailbox, preview/drain, local-storage
│   │   └── monitoring/        same-origin Sentry tunnel
│   ├── server/                all domain logic
│   │   ├── app.ts deps.ts actor.ts use-cases.ts   composition root
│   │   ├── errors.ts ids.ts input.ts              DomainError, UUIDv7, invalid_input
│   │   ├── identity/ access/ audit/ outbox/ mailbox/ observability/ ports/ seed/ db/ crypto/ rich-text/
│   │   └── modules/           domain modules (see Domain modules)
│   ├── worker/                Shared Worker adapters and optional local-only drain
│   ├── worker-media/          image derivative process (child process with a timeout)
│   ├── components/            React components (site shell, forms, competitions, payments, art, ...)
│   ├── lib/                   shared pure helpers: routes, CSP, security headers, SEO, observability
│   ├── i18n/                  next-intl config, formats, message loading
│   ├── content/               static copy: awareness, stories, legal drafts, competitions, sample data
│   ├── assets/                fonts, site photos, AI illustrations (ADR 0003)
│   ├── test/                  Seam 1 harness, PGlite helpers, fakes/
│   ├── proxy.ts, request-proxy.ts   request proxy (redirects, 404s, nonce CSP)
│   ├── env.ts, env.schema.ts  environment parsing and rules
│   └── instrumentation*.ts    env check at start-up, error reporting
├── messages/en-IN/            UI strings, one JSON file per area
├── drizzle/                   SQL migrations and meta/ (journal, snapshots)
├── infra/log-archive/         365-day Log archive: standalone receiver, verification and runbook (#453)
├── scripts/                   migrate, seed, bootstrap-super-admin, offsite-restore, check-build, check-vercel-output, brand and art builds, the owner's open-donations wizard
├── tests/e2e/                 Playwright journeys (Seam 2) with axe; prod-smoke runs read-only against the live site
├── public/                    favicon and brand files (public/brand/README.md: the logo is a registered mark)
├── fixtures/media/            sample media for tests
├── docs/                      ADRs, database guide, media activation, VPS exit (preservation, Sentry, Neon rehearsal)
├── docker-compose.yml         local stack: Postgres, migrate, app
├── Dockerfile                 local targets: build, migrate, runner
├── .github/                   actions/setup, workflows/ (ci.yml, deploy-production.yml, e2e.yml, uptime.yml)
├── next.config.ts             headers, CSP, next-intl plugin
├── vercel.json                region sin1, Git deployments off, Queue triggers, nightly Schedule
└── vitest*.config.ts, playwright.config.ts, drizzle.config.ts, .oxlintrc.json, .oxfmtrc.json
```

Brand files: `pnpm brand:assets` regenerates the derived logo files from the SVG master; `pnpm art:build` builds the site illustrations. Never redraw or recolour the logo.

### Clubs (`modules/clubs`, #121, M6)

- `applyForClub` accepts a student or teacher at a currently verified institution. Scoped institution admins/coordinators and an actual school enrollment linked to one's own profile give a verified affiliation; an active signed-in community member may state their affiliation, explicitly marked self-attested for review. A linked teen must still have a verified active guardian; self-attestation never grants access to the school roster, institution roles or other club members' identities. Accountless children cannot apply or join.
- `club` holds the application and club status; `club_decision` preserves the exact immutable decision for delayed notifications; `club_membership` has one row for each period of membership. Applied → approved/declined/withdrawn; approved → suspended/closed; suspended → approved/closed. Approval serializes on the institution then club row, and approved and suspended clubs count towards `clubs.maxPerInstitution` (default 1). Approval also rechecks current institution verification. Closing ends active memberships. Joining and leaving record `club.joined` and `club.left` through #119's transactional `recordEngagement`, with stable per-membership source keys. The applicant can withdraw; community managers and super admins decide with staff second factor. The institution's scoped admins/coordinators and community managers may view the roster and activity, not ordinary members or the public. No contact details, member age, or profile ID appears there.
- `/clubs/apply`, `/dashboard/clubs`, `/dashboard/clubs/[clubId]`, `/admin/community/clubs` and `/admin/community/clubs/[clubId]` are signed-in, private pages. Club notices are ID-only outbox events, with encrypted decision text loaded from the decision row; a linked teen is notified in-app only and verified guardians receive the service notice. Unknown-age self-attested prospects get in-app only. `clubs.enabled` defaults off until HR-55; the local seed turns it on. HR-57 affiliation and cap defaults, HR-56 message wording, and HR-31 retention periods await confirmation.
- Private club membership rows are removed 730 days after leaving; applicant and reviewer links and decision text are removed 730 days after a club ends (legal holds respected). Private timeline entries remain until subject erasure. Export and erasure use the actual account/linked child subject, not a guardian's account as the child. Erasure withdraws pending applications, unlinks retained clubs, clears decision text, removes memberships and timeline. Reports use approved club decision/club status and membership stint dates; invitations link `/clubs/apply` rather than registering a child automatically.

### Post-competition invitations (`modules/invitations`, #120, M6)

- `competition_invitation` keeps one invitation for each confirmed participant profile in a competition, tied to its immutable published release. `results.published` queues ID-only `competition_invitation.due` jobs alongside the other results subscribers. No invitation is created merely by setting the competition status. The worker checks the released ID and actual publication instant.
- A known adult needs their own current `messages` consent. A child or unknown age needs current `communications` consent given by a live verified guardian; that guardian, never the child's login or a school-supplied address, is the recipient. A recipient account known to belong to a minor is excluded. The dispatcher checks this again before delivery; it sends in-app and to verified email where channel preferences allow. The external message contains only a link to the authenticated `/dashboard/invitations` page, not a child's name or a bearer credential. Definitively rejected email sends may retry; ambiguous provider attempts require reconciliation rather than risking a duplicate.
- `invitations.enabled` defaults off until HR-58 and is on in local seed data. The owner-only, step-up protected `backfillPilotInvitations({ competitionId })` use case takes one explicitly chosen pilot with true published results, never sweeps every historical competition, and skips anyone previously invited. The live path and backfill share durable competition/profile uniqueness; ordered profile locks serialize competing backfills. No scheduled or automatic backfill is installed. Do not invoke it against a real cohort before owner approval.
- `myCompetitionInvitations` and `acceptCompetitionInvitation` are private to the current intended recipient and recheck consent, age and guardianship. Each chosen option is kept once as an explicit interest on the invitation. Community continuation goes to the real membership flow: only actual membership earns the community milestone. Volunteer, club, campaign and event choices continue to their existing application/registration routes, not automatic approval, check-in, volunteer hours or ambassador status. A guardian's child-specific continuation never impersonates a teen's own login.
- Invitation history follows the participant's private engagement history until erasure; a separate guardian account's erasure clears the recipient link without deleting another person's history. The guardian's own export excludes the child's competition, identity and choices; child exports exclude the recipient account ID. Legal holds still apply. The preview seeds the actual published synthetic cohort and reuses its message consent, not new consent after a withdrawal.

## Database and migrations

FOA keeps its data in PostgreSQL 18. Tables are defined in TypeScript with Drizzle ORM. `drizzle-kit` turns schema changes into numbered SQL files in `drizzle/`. The same SQL files build production, CI's database and every test database.

```text
drizzle.config.ts            drizzle-kit settings: schema barrel, output folder, DIRECT_URL
drizzle/
  NNNN_<issue>_<slug>.sql    one file per migration
  meta/_journal.json         the order and timestamp ("when") of every migration
  meta/NNNN_snapshot.json    drizzle-kit's picture of the whole schema after each migration
src/server/db/
  index.ts                   the app's `db` client
  app-db.ts                  `AppDb`: the type use cases accept (app client, test client or a transaction)
  database-url.ts            TLS options, Neon host checks and the migration lock key
  schema/index.ts            barrel: one `export * from "./<module>"` line per schema file
  schema/<module>.ts         one file per module
  types/encrypted-text.ts    the `encryptedText()` column type
scripts/migrate.ts           pnpm db:migrate
scripts/seed.ts              pnpm db:seed
src/test/db.ts               test databases: PGlite with the real migrations
```

In the documented 2026-11-24 production snapshot, migrations `0000`-`0067` were applied. The first follow-up batch added `0068`-`0078`, in merge order: #264's `0068`-`0070`, #266's `0071_114_privacy_retention` and `0072_114_contact_retention_grants`, #262's `0073_80_pre_cancel_enum_values`, `0074_80_cancel_competition` and `0075_80_cancel_messages`, and #267's `0076_116_breach_log`, `0077_116_breach_timeline_append_only` and `0078_116_breach_notice_defaults`. Run `ls drizzle/*.sql | tail` for the current tail.

| Command                                           | What it does                                                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:generate --name <issue>_<slug>`          | Writes a migration for your schema change                                                                                        |
| `pnpm db:generate --custom --name <issue>_<slug>` | Writes an empty migration for hand-written SQL                                                                                   |
| `pnpm db:migrate`                                 | Applies pending migrations to the database in `DIRECT_URL`                                                                       |
| `pnpm db:bootstrap`                               | Sets up a new production database and its three logins ([A new production database on Neon](#a-new-production-database-on-neon)) |
| `pnpm db:verify`                                  | Read-only checks of a migrated database through its three logins                                                                 |
| `pnpm db:seed`                                    | Fills a local database with seed data                                                                                            |
| `pnpm db:studio`                                  | Opens drizzle-kit's table browser                                                                                                |

Every drizzle-kit command and script reads `DIRECT_URL` (from the environment or `.env`), never `DATABASE_URL`. Schema files must never import `server-only`, because drizzle-kit and the scripts load them under plain Node.

### The app's database client

`src/server/db/index.ts` builds one Drizzle client over postgres.js. It connects on first use, so `next build` needs no database.

| Setting           | Value   | Why                                                                             |
| ----------------- | ------- | ------------------------------------------------------------------------------- |
| `prepare`         | `false` | Neon's pooler (PgBouncer, transaction mode) keeps no prepared statements        |
| `max`             | 5       | each Vercel Function instance keeps a small pool                                |
| `idle_timeout`    | 20 s    | idle instances free pooler slots soon                                           |
| `connect_timeout` | 5 s     | fail fast when the pooler is down; a sleeping Neon compute wakes in about 0.5 s |
| `query_timeout`   | 20 s    | backstop; the role's 15 s `statement_timeout` fires first                       |

After 20 s with no use (by the wall clock, which a frozen Vercel Function instance doesn't stop), the next request gets a new pool and the old one closes in the background (`fresh-after-idle.ts`): an instance resumes with connections that work it abandoned left half-open, and a query queued on one failed (#324). The website's and Worker's per-transaction limits end any session such an instance left halfway through sending a query, which would otherwise keep Neon awake.

TLS comes from the URL's `sslmode` (`verify-full` on Vercel); with an encrypting `sslmode`, `directTls()` starts TLS on the first byte (`sslnegotiation=direct`), which Neon's pooled and direct endpoints both accept. The Worker's client also sets `prepare: false`, for Neon's pooled endpoint.

### Servers, databases and roles

Production is one Neon project (Singapore) with one database, `foa`. Plain-words version: [docs/database-guide.md](docs/database-guide.md).

```text
Vercel website  -- DATABASE_URL,        foa_app    --.
Vercel Worker   -- WORKER_DATABASE_URL, foa_worker --+-> Neon pooled endpoint (-pooler host, transaction mode) -> foa
Deploy workflow -- PROD_DIRECT_URL,     foa_migrator --> Neon direct endpoint (session; the migration lock)    -> foa
```

The logins, their rights and time limits are in [A new production database on Neon](#a-new-production-database-on-neon); `src/server/db/bootstrap/roles.sql` is the source. The migrator's address exists only in the GitHub environment `production`: Vercel never holds it, and the deploy refuses to run if it does ([Production deploys](#production-deploys)). CI and laptops use their own throwaway Postgres; nothing but production connects to production.

What this means for migration SQL:

- New tables in `public` get `foa_app`'s rights through default privileges (`src/server/db/bootstrap/database.sql` on Neon). Don't grant on them.
- Don't name roles in migrations: CI and tests run as `foa` or PGlite's superuser, where `foa_app` doesn't exist. To take rights away (append-only tables), read the holders from the table's ACL, as `drizzle/0005_59_audit_append_only.sql` and `drizzle/0059_105_ledger_guards.sql` do. Exception: `drizzle/0072_114_contact_retention_grants.sql` revokes DELETE and TRUNCATE on `contact_message` and `safeguarding_report` from every role but the owner (so from `foa_app`) and grants DELETE to `foa_worker` (and the retired VPS `staging_worker`, `nonprod_worker`), looking the roles up by name and skipping any that don't exist; it also makes `contact_note` and `safeguarding_incident_log` append-only. `src/server/db/bootstrap/database.sql` carries the same grant for a worker made after the migrations. So `foa_app` cannot delete those rows and only the worker's retention sweep can.
- A migration that creates another schema needs `GRANT USAGE ON SCHEMA ... TO foa_app` (default privileges cover only `public`'s objects' rights, not a new schema). None does yet.

### A new production database on Neon

Production moves to a fresh Neon database (#315, decisions #306 and #307). Nothing from the VPS database is copied. Setting it up is part of the cutover (#323); this is how.

**The project.** In the owner's own Neon organisation (Launch plan, not the Vercel-managed one), create a project with Postgres 18 in **AWS Asia Pacific (Singapore)**, `aws-ap-southeast-1`. Then, in the project's settings:

| Setting                          | Value                      | Why                                                                                |
| -------------------------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| Compute size                     | autoscaling 0.25 to 1 CU   | modest; pay for use                                                                |
| Scale to zero                    | on, after 5 minutes idle   | the database sleeps between real visits. Never turn it off or add keep-awake pings |
| History window (instant restore) | 7 days, the Launch maximum | the only recovery FOA has ([Recovery on Neon](#recovery-on-neon))                  |
| Usage notifications (Billing)    | on, sent to the owner      | a job that keeps the database awake shows up as cost                               |

Ignore the `neondb` database and `neondb_owner` role Neon makes. `neondb_owner` belongs to `neon_superuser`: it is the owner's admin login, used only for the bootstrap and for recovery, never by the website, the Worker or a deploy.

**The logins.** `pnpm db:bootstrap` (`scripts/db-bootstrap.ts`, `src/server/db/bootstrap/`) connects as `neondb_owner` and, before any migration:

1. creates `foa_migrator`, `foa_app` and `foa_worker` in SQL (`roles.sql`). Roles made in the Console or API join `neon_superuser`, so never make them there. It sets their time limits, makes `foa_worker` a member of `foa_app`, and assigns unused random initial passwords. Reset all three passwords in Neon Console before using the roles (do not recreate the roles through the Console);
2. creates database `foa`, owned by `foa_migrator`, with ICU `en-US` collation from `template0`. Collation can't change once a database exists. Neon's default (`C.UTF-8`) sorts every capital before every lower-case letter and accents after `z`;
3. as `foa_migrator`, takes every right on the database and on `public` away from `PUBLIC`, and sets the default privileges that give `foa_app` rows (not structure) on every table a migration makes (`database.sql`).

```sh
# Owner's machine, values from the password manager; nothing on the command line.
export NEON_OWNER_URL=...           # neondb_owner, DIRECT endpoint (pooling off), database neondb, sslmode=verify-full
pnpm db:bootstrap
# In Neon Console, reset the three SQL-created roles' passwords;
# keep the generated values in the password manager, never in terminal logs.
# Load the following URLs securely from the password manager:
# DIRECT_URL: foa_migrator, direct, foa
# DATABASE_URL: foa_app, pooled, foa
# WORKER_DATABASE_URL: foa_worker, pooled, foa
APP_ENV=production pnpm db:migrate
pnpm db:verify
```

Build each URL from the Console's connection string for that role: same host, the role's password, database `foa`, `sslmode=verify-full`. The pooled host has `-pooler` after the endpoint id; the direct host doesn't. A rerun of the bootstrap is safe: it re-grants nothing a migration narrowed, and it does not rotate existing Neon role passwords. Production's first super admin comes from [protected production operations](docs/production-operations.md).

| Login          | Connection                     | Used by                                         | Rights                                                                                                                                      | Limits                                                               |
| -------------- | ------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `foa_migrator` | direct (`DIRECT_URL`)          | `pnpm db:migrate` in the production deploy only | owns `foa` and every table; creates `pg_trgm` (a trusted extension)                                                                         | no statement limit; 30 s lock wait                                   |
| `foa_app`      | pooled (`DATABASE_URL`)        | the website on Vercel                           | rows, sequences and functions through default privileges; no CREATE, no TEMP; no DELETE on `contact_message`/`safeguarding_report` (`0072`) | 15 s per statement; 60 s idle in a transaction; 60 s per transaction |
| `foa_worker`   | pooled (`WORKER_DATABASE_URL`) | the Worker                                      | what `foa_app` may do, plus DELETE on `contact_message` and `safeguarding_report` for the retention sweep (`0072`)                          | 60 s per statement, 10 s lock wait; 60 s idle; 3 min per transaction |
| `neondb_owner` | direct, by hand                | the bootstrap and recovery                      | Neon's admin (`neon_superuser`); may act as `foa_migrator` but doesn't inherit its rights                                                   | Neon's defaults                                                      |

The per-transaction limits amend the timeout set #306 fixed and #316 implemented (statement, lock and idle-in-transaction limits only): #324 found an instance frozen partway through sending a query holding a transaction open, which no other limit ends and which kept Neon awake, so `transaction_timeout` was added, 60 s for `foa_app` and 3 min for `foa_worker` (the Queue functions' 180 s limit) ([latency evidence](docs/vps-exit/latency.md)). Production gets them by rerunning `pnpm db:bootstrap`, then `pnpm db:verify`, before cutover (#323).

The database's time zone is UTC, as on the VPS. The limits are role settings, so they hold through Neon's pooler, which logs in to Postgres as the client's role. The migration's advisory lock is a session lock, so `DIRECT_URL` must be the direct endpoint: `pnpm db:migrate` refuses a `-pooler` host. `pnpm db:verify` checks all of this read-only and exits 1 on any failure; `src/server/db/bootstrap/bootstrap.pg.test.ts` runs the bootstrap, every migration, a paid donation as `foa_app`, the refused changes and the Worker's deletions on the real-Postgres test server (`pnpm test:pg`).

Where the VPS bootstrap doesn't carry over (rehearse on a disposable Neon project, not production):

- Neon rejects pre-computed SCRAM passwords sent in SQL; its API also cannot reset a role created without a password. Initialize SQL-created roles with unused random passwords, then reset through the Console before use. The actual deployment passwords never appear in bootstrap SQL, application logs or the repository. Local tests use SCRAM verifiers directly.
- Neon's owner role is not a superuser, so `roles.sql` states only `LOGIN NOCREATEDB NOCREATEROLE INHERIT`. `CREATE ROLE` already leaves out superuser, replication and RLS bypass, and a non-superuser may not name them.
- From Postgres 16 a role's creator gets only the right to administer it, so `roles.sql` grants `foa_migrator` to the owner role `WITH INHERIT FALSE, SET TRUE`: enough to create the database for it and set its default privileges, without inheriting its rights.
- `REVOKE ALL ON DATABASE ... FROM PUBLIC` would also lock out `neondb_owner`, so `database.sql` grants CONNECT to whoever runs it.
- No `pgboss` schema: the Worker no longer needs one on Neon (#317). No `pgbouncer_auth`, staging or preview roles (#306).

### Adding a migration

1. Edit `src/server/db/schema/<module>.ts`. For a new file, add `export * from "./<module>";` to `schema/index.ts`.
2. Run `pnpm db:generate --name <issue>_<slug>`, for example `--name 85_entries`. It writes the SQL, a snapshot and a journal entry.
3. Read the SQL. Look for drops, renames, type changes and `NOT NULL` columns added to tables that have rows. Change the schema and regenerate rather than editing generated SQL.
4. For SQL Drizzle can't express (triggers, functions, revokes, rows such as message templates, new enum values), run `pnpm db:generate --custom --name <issue>_<slug>`. Write below the `-- Custom SQL migration file` line, with `--> statement-breakpoint` between statements.
5. A new extension must also be listed in `extensions` in `src/test/db.ts` (today only `pg_trgm`).
6. Classify every new column in the privacy inventory, or `domain/coverage.test.ts` fails ([`privacy`](#privacy)).
7. Run `pnpm db:migrate` locally, then `pnpm test`. Restart a running `pnpm test:watch`.
8. Commit the schema change, the SQL, the snapshot and `drizzle/meta/_journal.json` together.
9. Make each migration safe for the code that is already live: add first, remove in a later deploy ([How production migrates](#how-production-migrates)).

### Rule F2: a new enum value ships before anything uses it

Postgres refuses to use an enum value in the same transaction that added it ("unsafe use of new value"), unless the type itself was created in that transaction. Drizzle's migrator runs **all pending migrations in one transaction**; `scripts/migrate.ts` only wraps it in a lock. So:

- Put each new value in its own custom migration named `<issue>_pre_<what>`, holding only `ALTER TYPE ... ADD VALUE IF NOT EXISTS '...';` lines (examples: `0053_81_pre_enum_minor_reg`, `0056_82_pre_enum_consent`, `0061_83_pre_file_purpose_consent_form`, `0064_85_pre_entry_image_purpose`, `0068_84_pre_enum_message_delivery`, `0073_80_pre_cancel_enum_values`).
- Then run `pnpm db:generate` for the rest. The generated file repeats the `ADD VALUE` line: delete it. The snapshot keeps the value, so CI stays green.
- No DDL or data statement in the same deploy may use the new value: no default, `CHECK`, index condition or backfill.
- Better still, give a new enum all its values when you create it (ADR 0004).

**Nothing in CI enforces this.** CI's empty-database migration and PGlite create every enum in the same transaction, which Postgres allows. Only a database that already has the type, like production, fails.

The danger is per deploy, not per PR. On 2026-11-24 production had 14 migrations and the deploy of `375eb35d` had 54 pending. `0056_82_pre_enum_consent` added a value to `consent_subject_type` (a type production had since `0011`), and `0060_83_consent_links` used it in a `CHECK`. The run failed and rolled back. The fix was **two deploys**: `4d85f7b7` (up to `0059`), then `375eb35d`.

Before merging migrations, list the values pending migrations add and use (a helper, not in the repo):

```sh
# n = migrations production has applied: the last deploy log's "Applied migrations: N"
n=68
pending=$(jq -r --argjson n "$n" '.entries[$n:][].tag | "drizzle/\(.).sql"' drizzle/meta/_journal.json)
[ -n "$pending" ] && for v in $(grep -ho "ADD VALUE[^']*'[^']*'" $pending | sed "s/.*'\(.*\)'/\1/" | sort -u); do
  grep -l "'$v'" $pending | xargs -r grep -L "ADD VALUE[^']*'$v'" | sed "s|^|$v: |"
done
```

Check each hit. It is safe only if the enum type is created in the same batch, or the match isn't enum use. Otherwise **split the deploy**. Merge and verify the release that adds the enum value before merging the migration that first uses it. If both are already on `main`, manually deploy the earlier commit (`gh workflow run deploy-production.yml -f ref=<sha>`), then deploy `main`. **The next production deploy** applies `0068`-`0078` in one transaction. Two of them add enum values: `0068_84_pre_enum_message_delivery` (`message_delivery_status` gains `sending`) and `0073_80_pre_cancel_enum_values` (`competition_status` and `registration_status` gain `cancelled`). No other migration in `0068`-`0078` names `sending` or `cancelled` (the helper with `n=68` prints nothing), and only app code uses them, after the run commits. So one deploy of `main` is safe; no split is needed. Run the check again if anything lands after `0078`.

### #333: local phone-only account migration

The new migration makes `user.email` NOT NULL and removes the old
email-or-phone check. It deliberately **fails** if phone-only rows still
exist; it neither invents email addresses nor deletes existing accounts.
Preflight on an isolated database: `SELECT count(*) FROM "user" WHERE email IS NULL;`.
If a disposable **synthetic local** database contains old phone-only test
accounts, reset/recreate that database using the local setup below, then
run all migrations and the email-only seed. Do not run a reset or invent
addresses for real accounts; investigate any unexpected records with the
owner before migrating. Existing email accounts and optional encrypted phone
contacts remain unchanged. Legacy phone invitation/link rows are retained
but cannot be accepted or sent, and remain subject to existing retention.

### Never edit an applied migration

The migrator records a hash of each file but never compares it. It applies a journal entry only when its `when` is newer than the newest applied. So:

- An edited migration never runs again in production, while CI and tests get the new SQL. The schemas drift silently. Write a new migration instead.
- Treat everything on `main` as applied: production deploys only `main`.
- An entry whose `when` is older than production's newest is skipped without a word. CI's journal check and the deploy's count check catch that.

### When another branch landed migrations first

If two branches both add `0079_...`, `main`'s numbers win and your branch renumbers by **regenerating, never by renaming**:

1. Save your custom migrations: `mkdir -p /tmp/mine && cp drizzle/NNNN_<issue>_*.sql /tmp/mine/`.
2. Merge main and take its migrations folder whole: `git fetch foa && git merge foa/main`, then `git restore -s foa/main -SW -- drizzle`. Your schema changes in `src/server/db/schema/` stay.
3. Regenerate after main's last migration, in order: each `pre_enum` file (`pnpm db:generate --custom --name <same name>`, paste the saved body), then `pnpm db:generate --name <issue>_<slug>` (delete any repeated `ADD VALUE`), then your other custom files in their old order.
4. Check: `diff` each pasted file against `/tmp/mine`, run `pnpm exec drizzle-kit check`, run `pnpm db:generate` (it must print "No schema changes"), then `pnpm test`.

`git show e3ff6a25 --stat` is a finished example: it kept main's `0058`/`0059` ledger files and moved the Entries files from `0058`-`0060` to `0060`-`0062` with unchanged bodies and new snapshots. #262, #267 and #266 were renumbered the same way this session.

### What CI checks on migrations

The "Migrations" job runs on every PR against a `postgres:18.7-trixie` service:

| Step                              | Fails when                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------ |
| Journal is in order               | `idx` isn't 0, 1, 2, ... or a `when` isn't larger than the one before          |
| `drizzle-kit check`               | snapshots disagree, such as two with the same parent after a bad merge         |
| Migrate an empty database         | any migration fails on a fresh database                                        |
| Schema has no ungenerated changes | `drizzle-kit generate` writes anything: the schema changed without a migration |

None of these sees production's state, so none catches an F2 break or an edited migration.

### How production migrates

The deploy workflow migrates in its own steps, after the build and before the upload ([Production deploys](#production-deploys)):

1. The build (`vercel-build`: `pnpm build && pnpm check:build`) runs without any database address, and the proxy output check passes, before anything touches the database.
2. "Apply the migrations" runs `pnpm db:migrate` as `foa_migrator` over Neon's direct endpoint (`DIRECT_URL` set from the environment secret `PROD_DIRECT_URL`, in this step only). It takes a Postgres advisory lock, so two runs can't apply the same migration, then applies everything pending in **one transaction**: one failure and nothing is applied.
3. "Every migration is applied" (the only other step with `PROD_DIRECT_URL`) fails unless `drizzle.__drizzle_migrations` has exactly as many rows as the journal.

Production is never seeded. The live deployment serves traffic on the new schema for a few minutes, and keeps doing so if the smoke test fails, so a migration must be safe for the code already live. The Worker deploys with the website and never migrates.

### Seed data

`pnpm db:seed` (`scripts/seed.ts`) fills a database with realistic fake records. It is idempotent.

| `APP_ENV`          | What happens                                                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `local` or unset   | Seeds only a database on `localhost`, `127.0.0.1`, `[::1]` or the Compose `db` host, and refuses deployed role and database names (`postgres`, `foa_app`, `foa_worker`, `foa_migrator`, and the retired VPS names `staging_*`, `nonprod_*`, `foa_staging`, `foa_seed`, `foa_pr*`, `foa_br*`) even through a tunnel |
| `ci`, `production` | Exits 0 without connecting                                                                                                                                                                                                                                                                                         |

The seeders run in the order in `src/server/seed/index.ts`: accounts first ([Signing in locally](#signing-in-locally)), then roles, competitions, judging, consent, files, settings, safeguarding, institutions, registrations, payments, refunds, guardians and children, the ledger, notifications, contact, the CMS, posts, and the repo's five stories as posts. Tests use the same **seed builders**.

Production gets no seed data. Custom migrations insert message templates, routes and the chart of accounts. The first super admin comes from the bootstrap command. "Sample content" is placeholder material in code, shown wherever `APP_ENV` isn't `production` (`isSampleContentEnabled()` in `src/lib/site.ts`).

### Encrypted columns and the data inventory

Personal data that identifies someone directly is stored encrypted (ADR 0006).

- `encryptedText("<field>_ciphertext")` (`src/server/db/types/encrypted-text.ts`) is a plain `text` column whose TypeScript type, `Ciphertext`, can only come from `cipher.encrypt()`.
- Each write comes out different, so `eq(column, value)` never matches. To look a value up, store a blind index beside it: a `<field>_hash` column (example: `user.phone_hash`, unique).
- Every personal-data column must be in the privacy inventory with a purpose, a retention period and an expiry action ([`privacy`](#privacy)). `inventory.test.ts` fails if an encrypted column is missing; `domain/coverage.test.ts` fails if any column is unclassified.

### Backups and restore

| What                | How                                                                                           | State                                                  |
| ------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Database            | Neon's 7-day history; restore to a branch ([Recovery on Neon](#recovery-on-neon))             | From cutover (#323); rehearsed on a disposable project |
| Uploaded files (R2) | the Off-site copy to B2 (`offsite_copy`, unscheduled) and `pnpm offsite:restore` for one file | Deferred with media (#309, #318); restore code kept    |

The VPS's pgBackRest backups, its monthly restore drill (#67) and their scripts were removed from the repo in #322 (see `git show 55f2a34c:docker/README.md`). Its backups are deleted only as part of the owner's VPS retirement (#323).

### Recovery on Neon

With the VPS, pgBackRest, its 30 days and the monthly container drill went (#306, #322). Neon keeps every change for the **history window**, 7 days on Launch, and can start a branch from any moment in it. That is FOA's only database recovery: there is no export schedule and no copy outside the Neon project. It brings back rows, including file references, never R2 files; those need the Off-site copy of files to Backblaze B2, which stays switched off until its go-live.

**Restore rehearsal.** Before the cutover, then every three months, and never by rewinding production:

1. Use a disposable synthetic project, never production. As `foa_app`, insert a known synthetic row (for example a contact message from `rehearsal@example.test` with a dated subject) and note the time T.
2. Change or delete it (the retention Worker, or `foa_worker` by hand), so the live branch no longer has it.
3. In the Console, **Branches → Create branch** from the synthetic parent at **a point in time** just after T, named `restore-rehearsal-<date>`, with a compute. (API: `POST /projects/{id}/branches` with `parent_timestamp`.)
4. Connect to that branch's endpoint as `neondb_owner` and check the row is there with the expected values; check on the synthetic parent that it is not. Write both results in the rehearsal note. See [the initial rehearsal](docs/vps-exit/neon-rehearsal.md).
5. Delete the practice branch, then the disposable project and any temporary credentials. Record the dates and results without credentials.

**A real recovery.** Prefer reading the lost rows from a branch at the right moment and copying them back over restoring the whole branch. Never restore to a point before the FOA SQL roles were bootstrapped: in rehearsal, Neon recreated the roles with admin attributes when the historical state lacked them. Run `pnpm db:verify` against the restored branch with its three credentials before attaching a runtime to it; if privileges differ, keep the runtime stopped. If the branch must be restored (Console **Restore**, which keeps the pre-restore state as a backup branch), stop the website and the Worker first. Then, before anyone uses it, **apply the erasure ledger again**: every `erasure_record` with `erased_at` after the restore point exists only on the backup branch, and the restored database still holds those people's data.

```sql
-- On the backup (pre-restore) branch: erasures the restore undid.
select id, subject_kind, subject_id, erased_at from erasure_record
where erased_at > '<restore point>' order by erased_at;
```

Run each erasure again for the same subject through the privacy request flow (#115) on the restored database, so it writes a new `erasure_record`. There is no command for this yet. Delete the backup branch when every erasure is done, and record the recovery.

## Local setup

A local run needs no provider accounts. Outside production, email and SMS go to the **capture mailbox**, payments use the **test checkout**, and uploads stay on your disk. The database is the only thing you run yourself.

### Prerequisites

| Tool       | Version | Notes                                                                                                                            |
| ---------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Node.js    | 26.x    | `engines.node`. CI, the Dockerfile and Vercel use Node 26.                                                                       |
| pnpm       | 12.21.0 | Pinned in `packageManager`. **Node 26 ships without corepack**: `npm install --global pnpm@12.21.0`.                             |
| PostgreSQL | 18      | Easiest through Docker (`postgres:18.7-trixie`, the same image as CI). A local Postgres needs the `pg_trgm` extension (contrib). |

### First run

```sh
pnpm install
docker compose up -d db          # Postgres 18 on 127.0.0.1:5432, login foa/foa, database foa
cp .env.example .env             # the defaults point at that database
pnpm db:migrate
pnpm db:seed                     # seed accounts and data (local only)
pnpm dev                         # http://localhost:3000
```

Next.js reads `.env` and `.env.local`. The scripts (`db:*`, `admin:*`, the worker, drizzle-kit) load them through `scripts/load-env.ts`. Shell variables win, then `.env.local`, then `.env`. Without Docker, create a role and database matching `.env.example` (`foa`/`foa`, database `foa`).

The root `docker-compose.yml` has three services: `db` (Postgres 18.7, volume `pgdata18`, `127.0.0.1:5432`), `migrate` (runs `pnpm db:migrate` once) and `app` (the production build with `APP_ENV=local` on `127.0.0.1:3000`). `docker compose up -d --build --wait` runs all three, but does not seed or set `CAPTURE_MAILBOX_TOKEN`. Day to day, start only `db` and use `pnpm dev`.

### Developing on a laptop

Development runs on the owner's laptop, not on the VPS (#311). The VPS is going away (#315), and nothing in day-to-day work needs it.

- **Workspace:** a normal clone of `SiddharthMuramkar/friends-of-animals` on the laptop, branches and PRs as in [How to work a ticket](#how-to-work-a-ticket). Herdr uses the laptop's own core; agents run there and stop when the laptop sleeps. Claude Code on the web and Codespaces are optional later, not part of the move.
- **Tools:** Node 26, pnpm 12.21.0 (`npm install --global pnpm@12.21.0`), Docker for Postgres 18. See [Prerequisites](#prerequisites).
- **Databases:** the root Compose `db` service for `pnpm dev`, seeding, `pnpm test:pg` and Playwright; Vitest makes its own PGlite database in memory. The seed, `test:pg` and Playwright fixtures refuse a database that isn't on localhost.
- **Providers:** the capture mailbox for email and SMS, the test checkout for payments, the disk store for files. See [What works locally and what needs real keys](#what-works-locally-and-what-needs-real-keys).
- **No production anything:** no production Neon branch, connection address, field key, auth secret or provider key on the laptop, in agent shells or in CI. An integration test against a real service uses dedicated test credentials on purpose. `.env.local` holds local values only.
- **Full checks:** GitHub CI. Add the `full-ci` label to every PR before merging ([The CI workflow](#the-ci-workflow)); it runs real Postgres and the browser journeys.
- **Heavy commands one at a time.** Agents and the owner share one laptop. Wrap `pnpm check`, `pnpm build && pnpm check:build`, `pnpm test:pg` and `pnpm test:e2e` in one shared lock so they queue instead of running together:

```sh
# macOS (lockf ships with the system)
lockf -k /tmp/heavy.lock pnpm check
lockf -k /tmp/heavy.lock sh -c 'pnpm build && pnpm check:build'
# Linux (util-linux)
flock /tmp/heavy.lock pnpm check
```

First run on a new laptop, after the [First run](#first-run) steps: sign in with a seed account through the capture mailbox at `http://localhost:3000`, run `pnpm check` under the lock, and open a PR to see CI go green. The owner's checklist for leaving the VPS, with what to save first, is [`docs/vps-exit/preservation-checklist.md`](docs/vps-exit/preservation-checklist.md).

### Signing in locally

There is no password. You sign in with a one-time **sign-in code**. Outside production the code is written straight to the `captured_message` table. Read it either way:

```sh
# 1. Through the app: set a local token before starting pnpm dev, e.g.
# export CAPTURE_MAILBOX_TOKEN=$(openssl rand -hex 32)
# Keep it in the shell used for pnpm dev and for the request below.
curl -s http://localhost:3000/api/capture-mailbox \
  -H "x-capture-mailbox-token: $CAPTURE_MAILBOX_TOKEN" -H "x-capture-mailbox-to: $ADDRESS"
# 2. Straight from the database:
docker compose exec db psql -U foa -d foa -c \
  "select to_address, body_text, created_at from captured_message order by created_at desc limit 5"
```

The API returns the last 5 messages to that address or phone. It answers 404 if no token is configured or in production, and 401 if a token is configured but the request omits it or sends the wrong one.

**Seed accounts** (`src/server/seed/accounts.ts`), all on the `example.test` domain, all signing in by email code:

| Local part    | Who                                                           |
| ------------- | ------------------------------------------------------------- |
| `super-admin` | Global super admin                                            |
| `member1`     | Member with several roles; also has an optional contact phone |
| `member2`     | Staff admin                                                   |
| `member3`     | No roles                                                      |

Staff need a second factor before any staff page. Every seeded staff account already has an authenticator whose secret is the public constant in `src/server/seed/second-factor.ts`; add it to any authenticator app.

### Making the first super admin

```sh
pnpm admin:bootstrap-super-admin --email <address> [--name "<name>"] [--target <host>/<database>]
```

- The command is for guarded local databases. It connects through the local `DIRECT_URL` and prints the target first.
- It creates a verified account if the address has none, then grants the global super admin role, through the audit log.
- It refuses once any global super admin exists, so on a seeded database it always refuses.
- If supplied, `--target` must match the local `DIRECT_URL`. Use [protected production operations](docs/production-operations.md) for production.
- The new admin enrols a second factor at first staff sign-in. Later roles are granted at `/admin/roles`.

### Background work locally

| Way                  | Command                                                                                                     | Notes                                                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local worker         | `pnpm worker:dev`                                                                                           | `src/worker/main.ts` in watch mode; requires a guarded local database (`WORKER_DATABASE_URL` or `DIRECT_URL`). No schedule/heartbeat writes. Scans only if `CLAMD_HOST` is set; otherwise scans fail and retry. |
| Drain once over HTTP | `curl -X POST http://localhost:3000/api/preview/drain -H "x-capture-mailbox-token: $CAPTURE_MAILBOX_TOKEN"` | Runs every due delivery in the app's process and returns. Needs the token; `APP_ENV=local` only; default queue only (no derivatives).                                                                           |

- See [local media testing](docs/media-activation.md#local-testing-synthetic-data-only) for optional local media processing and the actual video/PDF/stamp contract suite.
- **Uploads without R2:** with `APP_ENV=local` and no `R2_*`, files go to `<system temp>/foa-local-storage`, served through signed URLs on `/api/local-storage/...` (404 on every deployment).
- **Scanning without ClamAV:** with the disk store and no `CLAMD_HOST`, the app uses a stand-in scanner (`src/server/ports/malware-scanner-local.ts`) that flags only EICAR. Files become clean after a drain through `/api/preview/drain`. The worker never uses the stand-in.
- **Payments without Razorpay:** the fallback gateway's test checkout is a dialog on the pay page where you choose pay or decline. No money moves; refunds complete at once.

### What works locally and what needs real keys

| Capability             | Locally (no keys)                                                  | Real service, where configured                                                                                                            |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Email                  | Capture mailbox                                                    | Resend in production (ADR-0011): WorkOS's authentication email, and the donation messages only; other application email is unavailable    |
| SMS                    | Capture mailbox                                                    | MSG91, production only (`MSG91_*`); needs DLT templates                                                                                   |
| Payments               | Test checkout                                                      | Razorpay; `rzp_test_` outside production and on the Preview rehearsal, `rzp_live_` only in production                                     |
| File storage           | Disk store                                                         | Deferred (HR-13); future private R2 and approved public post images                                                                       |
| Malware scan           | EICAR-only stand-in (app drain only), optional local clamd         | Deferred; ClamAV in a Vercel Sandbox started from the approved Signatures snapshot (`SANDBOX_CLAMAV_SNAPSHOT_ID`), in the media consumer  |
| PDFs (Gotenberg)       | Dedicated local renderer optional, fake in tests                   | Deferred; certificates only: Gotenberg in an offline Vercel Sandbox started from `SANDBOX_CERTIFICATE_SNAPSHOT_ID`, in the media consumer |
| Image derivatives      | Optional local media worker (`WORKER_QUEUE=media pnpm worker:dev`) | Deferred; pictures only: the hosted image processor in the media consumer, with `FILE_PROCESSING=scan,images`                             |
| Passkeys               | Work on `http://localhost` (the relying party is `APP_URL`'s host) | Same code on the site's domain                                                                                                            |
| Error tracking         | Off                                                                | Hosted Sentry through the Sentry SDK                                                                                                      |
| Visitor statistics     | Off                                                                | Off                                                                                                                                       |
| Off-site copy of files | Off; synthetic copy/restore contracts preserved                    | Deferred; later bounded on-demand scheduling                                                                                              |

The full check is in [Testing and CI](#testing-and-ci).

## Testing and CI

Four test layers plus a read-only smoke check of the live site. Only Vitest runs with nothing but Node 26 and `pnpm install`.

| Layer                          | Files                                                                                          | Command                              | Needs                                            | When CI runs it      |
| ------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------ | -------------------- |
| Vitest (Seam 1 and unit tests) | `*.test.ts(x)` beside the code in `src/`, `scripts/`, `infra/`, `tests/e2e/` (about 600 files) | `pnpm test`                          | Nothing: in-process Postgres (PGlite)            | Every run, 10 shards |
| Real-Postgres races            | `src/**/*.pg.test.ts`                                                                          | `pnpm test:pg`                       | A migrated throwaway Postgres                    | Full runs only       |
| Live provider checks           | `src/**/*.live.test.ts` (4 files)                                                              | `pnpm test:live <file>`              | Real R2, B2, Resend or Razorpay test credentials | Never; by hand       |
| Video, PDF and stamp contracts | `src/**/*.media.test.ts` (3 files)                                                             | `pnpm test:media`                    | Local ffmpeg, ffprobe and Poppler                | Never; by hand       |
| Playwright journeys (Seam 2)   | `tests/e2e/*.spec.ts` (about 50)                                                               | `pnpm test:e2e`                      | A running app, its Postgres, Chromium            | Full runs only       |
| Production smoke               | `tests/e2e/prod-smoke.spec.ts`                                                                 | `pnpm test:e2e --project=prod-smoke` | The live site                                    | By hand (`e2e.yml`)  |

Before you push:

```sh
pnpm check                      # typecheck + lint (oxlint) + format:check (oxfmt) + Vitest
pnpm build && pnpm check:build  # if you changed pages, config or client code; needs no database or secrets
```

### Vitest on PGlite

PGlite is Postgres compiled to WebAssembly, running inside the test process. `vitest.config.ts`:

- Runs `src/**/*.test.{ts,tsx}`, `scripts/**/*.test.ts`, `tests/e2e/**/*.test.ts`, `infra/**/*.test.ts`; skips `*.pg.test.ts` and `*.live.test.ts`.
- Maps `@/` to `src/` and swaps `server-only` for an empty module.
- `src/test/global-setup.ts` applies the real migrations once per `vitest run` to one PGlite database and saves it as a template. `createTestDb()` (`src/test/db.ts`) loads a fresh copy per caller in about 0.3 s, so every test gets its own database without paying for migrations.
- In watch mode the template is built at start: restart Vitest after you change a migration.
- A test that must run something before migrations uses `createMigratedClient({ before })` (slower).

```sh
pnpm test                                                   # everything, once
pnpm test src/server/modules/payments/pay-again.test.ts     # one file
pnpm test -t "<part of a test name>"                        # matching tests
pnpm exec vitest run --shard=3/10                           # one CI shard
```

### Seam 1: use-case tests through the harness

Almost every test is a **Seam 1** test. It calls a use case the way a Server Action or route handler does, `as(actor).<useCase>(input)`, through `createHarness()` in `src/test/harness.ts`: a fresh PGlite with the real migrations, a fake clock, and in-memory fakes for every outside provider. **Never mock an internal module**: CI rejects `vi.mock("@/...")`.

```ts
import { describe, expect, it } from "vitest";
import { createHarness } from "@/test/harness";

describe("someUseCase", () => {
  it("does what the actor expects", async () => {
    const h = await createHarness();
    const member = await h.seed.member();

    const result = await h.as(h.visitor()).someUseCase({ email: member.email });

    expect(result).toEqual({ ok: true });
    expect(h.email.lastTo(member.email)?.subject).toBe(
      "Your Friends of Animals sign-in code"
    );
  });
});
```

| Field                                          | What it is                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `h.as(actor)`                                  | Every use case, acting as `actor` (`createApp(deps)`)                                                                                                                                                                                                                                                                                          |
| `h.visitor(meta?)`                             | A signed-out actor from IP `203.0.113.10`; pass `{ ip }` to vary it                                                                                                                                                                                                                                                                            |
| `h.signIn(user)`                               | Signs in through the real email-code flow from a fresh IP and returns the actor. Staff also pass their second factor; `signIn(user, meta, { secondFactor: false })` stops after the code                                                                                                                                                       |
| `h.passSecondFactor(actor)`, `h.totpCode(at?)` | Passes the second factor with the seed authenticator / that authenticator's code                                                                                                                                                                                                                                                               |
| `h.currentActor(meta?, cookie?)`               | Who the server sees on the browser's next request, from `h.cookies`                                                                                                                                                                                                                                                                            |
| `h.cookies`                                    | The browser's cookie store; `header()` saves one browser                                                                                                                                                                                                                                                                                       |
| `h.seed`                                       | Seed builders on this database and clock: `member()`, `pendingEmailAccount()`, `superAdmin()`, `grant()`, `authenticator()`, `competition()`, `institutionRegistration()`, `guardian({ children })`, `preview()` (all seed data), `previewThrough(seeder)` (the seed up to and including one module's seeder, for a test that needs only that) |
| `h.clock`                                      | `FakeClock`: `now()`, `advance({ minutes: 10 })`, `set(instant)`. Starts at 2027-01-15 04:30 UTC unless `createHarness({ now })`                                                                                                                                                                                                               |
| `h.email`, `h.sms`                             | `sent`, `lastTo(to)`, `codeFor(to)`, `failNext(n, error)`                                                                                                                                                                                                                                                                                      |
| `h.settings`                                   | Settings over this database; every setting starts at its default. `await h.settings.set("sms.enabled", true)`. To model an unavailable sender and hold email sign-in off: `createHarness({ emailReady: false })`; it refuses before sending or using limits.                                                                                   |
| `h.errors`                                     | `reported`, each scrubbed as Sentry would get it                                                                                                                                                                                                                                                                                               |
| `h.drain()`                                    | Delivers every due outbox event in process with the real relay, on every queue, until nothing is due                                                                                                                                                                                                                                           |
| `h.storage`                                    | `put(url, bytes, headers)` and `get(url)` on presigned URLs, as a browser; `plant()` puts an object directly                                                                                                                                                                                                                                   |
| `h.scanner`                                    | Flags only EICAR (`src/test/eicar.ts`); `scans`, `failNext(n)`                                                                                                                                                                                                                                                                                 |
| `h.media`                                      | Sizes derivatives from image headers; `processed`, `failNext(n, code)`                                                                                                                                                                                                                                                                         |
| `h.gateway`                                    | `orders`, `capture(orderId)`, `fail(orderId)`, `refuseNextOrder()`, `webhook(event, { signature })` (signed, badly signed, unsigned, replayed), refund helpers (`refunds`, `settleRefund`, `answerNextRefund`, `addDashboardRefund`, `failNextFetch`)                                                                                          |
| `h.db`                                         | This test's database; assert on rows (audit rows count as behaviour)                                                                                                                                                                                                                                                                           |
| `h.deps`                                       | The full `Deps`, with fakes and fresh keys. `createHarness({ appEnv })` changes `appEnv` (default `local`); `h.deps.emailReady` exposes general sender readiness                                                                                                                                                                               |

`createHarness()` fakes `Date`, and the database closes when the test ends. So call it inside a test or `beforeEach`, never `beforeAll`.

**Rules for code and tests:**

- Use cases read time only from `ctx.clock` and make ids with `uuidv7(ctx.clock.now())`. Never `new Date()`, `Date.now()` or `process.env` in a use case.
- Assert on what the actor sees: return values, what another use case can then read, what the fakes received, and the rows a compliance rule cares about.
- Every new use case needs an allowed-role test and a refused-role test. A staff use case needs a staff actor who passed the second factor (`h.signIn` does it); a step-up action needs it passed again after `h.clock.advance`.
- A new module adds one set to `composeUseCases(...)` in `src/server/app.ts`.
- A new provider port gets a port file in `src/server/ports/`, a production adapter, a fake in `src/test/fakes/`, and a shared `<port>.contract.ts` both pass. Add it to `Deps`, `productionDeps()`, `createHarness()` and `createPgWorld()` in `src/test/pg.ts`.
- A module with seed data adds one seeder to `seeders` in `src/server/seed/index.ts`, after those it depends on. Seeders must be safe to run again.

**Events.** A use case that triggers work elsewhere calls `emit(tx, ctx.clock, event)` in the same transaction as its change. A test then drains and checks what the handler did. Retries follow the fake clock: `h.email.failNext(1)`, drain, `h.clock.advance({ seconds: 30 })`, drain again. `listFailedDeliveries(h.db)` lists failures.

**Files.** `requestUpload` presigns, the test PUTs with `h.storage.put(uploadUrl, bytes, headers)`, then `completeUpload` checks it. `put` and `get` check signature, method, headers and expiry against `h.clock`, so `h.clock.advance({ seconds: 301 })` makes a download URL fail with `expired`. To skip the scan, set the file row's `status` to `clean` directly.

**Module helpers.** Many modules have a `testing.ts` that builds a ready world through the real use cases, for example `schoolWithStudents(h, { students: 2 })` in `src/server/modules/payments/testing.ts`. App code never imports them. Other helpers in `src/test/`: `render.ts` (Server Component tests), `next-intl-server.ts` and `next-image.ts` (package stand-ins, allowed in `vi.mock`), `human-check.ts`, `media-fixtures.ts`, `webp.ts`, `xss-corpus.ts`.

### Real Postgres: `pnpm test:pg`

PGlite has one connection, so it can't show two requests racing. `*.pg.test.ts` files use `createPgWorld()` from `src/test/pg.ts`: the same use cases and fakes over a real Postgres pool, a second client (`world.sql`) to hold locks, and `world.waitForLockWaiters(n)`. One file runs at a time. It reads `DIRECT_URL` (or `DATABASE_URL`) from the environment, not `.env`, and the URL must pass the local-seed guard. Tests leave rows behind, so use a throwaway database:

```sh
docker compose up -d db
docker compose exec db createdb -U foa foa_pg
export DIRECT_URL=postgres://foa:foa@localhost:5432/foa_pg
pnpm db:migrate && pnpm test:pg
```

### Live contracts: `pnpm test:live`

Each `*.live.test.ts` runs against a real service. Three are port contracts; the fourth runs a use-case path. The storage ones work in a folder they delete at the end, in non-production buckets only. The variables each needs are in the file headers:

- `src/server/ports/storage-r2.live.test.ts` (`R2_*`).
- `src/server/ports/copy-bucket-s3.live.test.ts` (`OFFSITE_CONTRACT=1` and `OFFSITE_CONTRACT_*`).
- `src/server/ports/email-resend.live.test.ts` (`RESEND_API_KEY`; sends only to Resend's test inbox).
- `src/server/modules/donations/test-mode-path.live.test.ts` (`RAZORPAY_KEY_ID`, an `rzp_test_` key only, and `RAZORPAY_KEY_SECRET`; `RAZORPAY_WEBHOOK_SECRET` is optional). It is not a port contract: it builds the Preview rehearsal's gateway (#504), opens a real test-mode order and lets the unpaid donation expire. Paying needs Checkout in a browser: the wizard's test mode.

Each file fails without its own variables, so run one at a time by path:

```sh
RESEND_API_KEY=… pnpm test:live src/server/ports/email-resend.live.test.ts
RAZORPAY_KEY_ID=rzp_test_… RAZORPAY_KEY_SECRET=… \
  pnpm test:live src/server/modules/donations/test-mode-path.live.test.ts
```

### Playwright journeys (Seam 2)

Playwright never starts a server. It tests whatever `PLAYWRIGHT_BASE_URL` points at and refuses to load without it.

- Projects: `desktop` and `mobile` (Pixel 7) run the regular journeys; `prod-smoke` runs only the read-only production smoke. `transparency-desktop` and `transparency-mobile` run just #110 against fresh, isolated databases because locking a period changes the whole ledger. All Chromium.
- `retries: 0`: a check that fails only sometimes is still a failure. Traces and screenshots are kept on failure in `test-results/` (`pnpm exec playwright show-trace <path>/trace.zip`).
- Browser errors fail local and CI journeys. Import `test` from `tests/e2e/support/test.ts` or a seeded fixture. The fixture checks uncaught page exceptions in every context, including popups and manually created sessions. Playwright traces retain the details.
- Server errors fail the job too. CI prints the `next start` log after the journeys, and `pnpm check:server-log <log>` (`scripts/server-log.ts`) fails on any error line in it except a use case's refusal (`DomainError`). A journey can pass while the server logs an error behind it, such as a failed background re-render of a cached page. A known Next.js bug that the installed version still has is shown as a warning, naming its issue and the fixing version, and counts as an error again once Next.js is upgraded past it.
- Accessibility: `tests/e2e/support/a11y.ts` gives `expectAccessible(page, label)` (a `<main>`, one `h1`, a title, zero axe violations), `expectRendersAccessibly` and `expectAccessibleInDark`. Specs call these on every page they visit.
- `tests/e2e/support/mailbox.ts` reads the capture mailbox (`readCode`, `readEmail`, `freshEmail`, `freshPhone`) and `drainOutbox()` calls `POST /api/preview/drain`, because CI runs no worker. Both need `CAPTURE_MAILBOX_TOKEN`.
- `seed-*.ts` fixtures write straight into the app's database. They refuse unless the base URL is loopback and `APP_ENV=local`, and they need the same `FOA_AUTH_SECRET` and field keys as the server (or none on both).
- Name new specs `tests/e2e/<issue>-<slug>.spec.ts`.

**How CI runs them.** Each E2E job starts Postgres 18, generates random `CAPTURE_MAILBOX_TOKEN`, `FOA_AUTH_SECRET`, `FIELD_ENCRYPTION_KEYS` and `FIELD_HMAC_KEY`, runs `pnpm db:migrate && pnpm db:seed && pnpm build && pnpm check:build`, then starts `pnpm start` on `:3000` with `APP_ENV=local`. The regular journeys run with `pnpm test:e2e --project=<desktop|mobile> --shard=<n>/3`. Shard 1 also runs `55-guardian-launch-pause.spec.ts` with `PLAYWRIGHT_CHILD_ROUTE_SETTINGS=paused` on the same isolated app and database. That suite restores the child-route Settings after the checks. Each dedicated transparency job runs `pnpm test:e2e --project=transparency-desktop --workers=1` (or `transparency-mobile`) on its own freshly migrated and seeded Postgres. For a local run, use a fresh disposable database and run only one of those projects: do not point it at a shared database because it locks the current month.

### Run one journey locally

```sh
docker compose up -d db
cp .env.example .env
pnpm install
export CAPTURE_MAILBOX_TOKEN="$(openssl rand -hex 32)"   # the server and Playwright share it
pnpm db:migrate && pnpm db:seed && pnpm build
pnpm start &                                             # http://localhost:3000
pnpm exec playwright install --with-deps chromium        # once
PLAYWRIGHT_BASE_URL=http://localhost:3000 pnpm test:e2e --project=desktop tests/e2e/57-email-otp.spec.ts
```

Add `--ui` to watch it. To mirror CI, export `FOA_AUTH_SECRET`, `FIELD_ENCRYPTION_KEYS` and `FIELD_HMAC_KEY` (generated as in `ci.yml`) **before** `pnpm db:seed`. Run the paused-child checks separately against the same isolated loopback server:

```sh
PLAYWRIGHT_BASE_URL=http://localhost:3000 PLAYWRIGHT_CHILD_ROUTE_SETTINGS=paused pnpm test:e2e --project=desktop --workers=1 tests/e2e/55-guardian-launch-pause.spec.ts
```

### Test integrity rules

The CI job "Test integrity" fails if any test file (`tests/`, `src/test/`, `*.test.ts(x)`, `*.spec.ts`) contains:

- `.skip(`, `.only(`, `.todo(`, `fixme`, `test.fail(`, `retry:`, `retries:`, or axe weakening (`disableRules`, `.exclude(`, `withTags`);
- `vi.mock("@/...")` (mocking an app module);
- a non-zero `retries` in `playwright.config.ts` or `retry` in `vitest*.config.ts`;
- and `vercel.json` must keep `"git": { "deploymentEnabled": false }`.

### The CI workflow

`.github/workflows/ci.yml` runs on every PR event (opened, pushed, reopened, labelled), every push to `main`, and by hand. A new push cancels that PR's older run.

| Job                              | What it does                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose the jobs to run (`scope`) | `full` is true for non-PR runs, PR branches starting `revert/`, and PRs labelled `full-ci`                                                     |
| Lint, Typecheck, Format check    | `pnpm lint`, `pnpm typecheck`, `pnpm format:check`                                                                                             |
| Vitest (shard n/10)              | 10 parallel jobs, one Vitest worker each                                                                                                       |
| Test integrity                   | The rules above                                                                                                                                |
| Build without a database         | `pnpm build && pnpm check:build` with empty database URLs: pages must prerender without a database; bundle-size, browser-syntax and CSP checks |
| Migrations                       | [What CI checks on migrations](#what-ci-checks-on-migrations)                                                                                  |
| E2E desktop/mobile (shard n/3)   | 6 jobs, only when `full`                                                                                                                       |
| E2E transparency desktop/mobile  | 2 dedicated jobs on separate databases, only when `full`                                                                                       |
| Real-Postgres concurrency        | `pnpm db:migrate && pnpm test:pg`, only when `full`                                                                                            |
| **CI gate**                      | The one required check. Passes only if every job succeeded, or E2E and Postgres were skipped on a non-`full` PR                                |

**Add the `full-ci` label before merging** (`gh pr edit <pr> --add-label full-ci`). A full run is 25 jobs and takes about 5 minutes (up to 8.5); E2E shards are the slowest at 3 to 5 minutes.

**Ruleset on `main`** (nobody may bypass): changes arrive only by PR (no approval needed); "CI gate" must pass on a branch that is **up to date** with `main`; merge commits only (squash and rebase are off); no force pushes or deletion. The head branch is deleted on merge; auto-merge and "Update branch" are on. There is no merge queue. The ruleset's pull-request rule also sets `require_extra_approval_for_unattributed_changes: true`.

**Three merges this session hit an E2E job failure on `main`** (#282, #268 and #264): twice "Installing Chromium failed (exit status: none after 5 minutes)", a runner timeout in E2E mobile, and once a flaky `tests/e2e/70-competitions-admin.spec.ts` in E2E desktop. None was a code failure, and CI was green again from #277. Several PR runs needed a second attempt. Fix such a run with `gh run rerun <id> --failed`.

### Other workflows

- **`e2e.yml` "Production smoke"**, manual: `gh workflow run e2e.yml -f url=https://friendsofanimals.dev`. Read-only: every public page answers 200 and passes axe in light and dark, `/api/health`, `robots.txt` and `sitemap.xml`, no `noindex`, a CSP header, the 404 page, `www` → apex with 308, no analytics cookie. The deploy workflow does not run it.
- **`uptime.yml`**, scheduled every 5 minutes: exact HTTP 200 on `/verify` (DB-free page behind the proxy, #291). GitHub may run it less often; the Sentry uptime monitor is primary.

## Deploy and infrastructure

The managed-services design (#315) uses **Vercel** for the Next.js app and its on-demand Worker in `sin1` (Singapore), **Neon** for Postgres in Singapore, and **Sentry** for errors. The **Log archive** has a separate owner-approved receiver and private object provider for 365-day retention (#453). GitHub Actions builds production deployments.

```mermaid
flowchart LR
  user["Browser"] --> app
  subgraph gh["GitHub Actions"]
    ci["CI (own Postgres, invented data)"]
    deploy["Deploy production (by hand)"]
    uptime["Uptime backup (cron)"]
  end
  subgraph vercel["Vercel, region sin1"]
    app["Next.js app<br/>friendsofanimals.dev"]
    worker["Worker: /api/queues/outbox, /api/queues/nightly"]
    queues["Vercel Queues + Schedules"]
  end
  subgraph neon["Neon, Singapore"]
    pooled["pooled endpoint"]
    direct["direct endpoint"]
    db[("foa (Postgres 18)")]
  end
  deploy -- "prebuilt upload, smoke, promote" --> app
  deploy -- "migrations only (PROD_DIRECT_URL, foa_migrator)" --> direct
  app -- "DATABASE_URL (foa_app)" --> pooled
  worker -- "WORKER_DATABASE_URL (foa_worker)" --> pooled
  pooled --> db
  direct --> db
  app -- "wake after commit" --> queues --> worker
  app -- "errors" --> sentry["Sentry (EU)"]
  worker -- "errors, cron check-ins" --> sentry
  app -- "signed log drain" --> logs["Private Log archive (#453)"]
  uptime -. "/verify, no database" .-> app
```

### Production deploys

`vercel.json` pins functions to `sin1`, declares the private Queue triggers and the nightly Schedule, and turns off Git deployments. Vercel never builds a push or a PR. CI runs on loopback. The [pilot rehearsal](docs/pilot-rehearsal.md) is an owner-run temporary Preview in a separate project (ADR 0001). `.github/workflows/deploy-production.yml` automatically deploys the current `main` commit after its full CI passes. Manual dispatch is available for retries and split deploys. The Vercel project lives in the ACME team (moved there on 2026-11-24).

```sh
gh workflow run "Deploy production" --ref main          # the tip of main
gh workflow run deploy-production.yml -f ref=<sha>      # an older commit main contains (split deploys)
gh run watch
```

Only one deploy runs at a time. Automatic runs skip commits that have been superseded on `main`. Check [rule F2](#rule-f2-a-new-enum-value-ships-before-anything-uses-it) before merging enum migrations. The deploy requires a successful full main-branch CI run for the exact commit before it builds or migrates. `scripts/deploy-production.test.ts` and `scripts/vercel-config.test.ts` pin the step order, the credential scoping and `vercel.json`.

For a gated feature, link the owner, prerequisites and expected public state in its GitHub rollout issue. After activation run [Production smoke](.github/workflows/e2e.yml) with the intended Google and donations states. Record the exact production SHA, smoke run and the result of the real user journey before marking activation complete.

| #   | Step                                            | What happens                                                                                                                                                                                                                                              | If it fails                                                                                 |
| --- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | The commit is on main                           | Refuses any commit `main` doesn't contain                                                                                                                                                                                                                 | Nothing changed                                                                             |
| 2   | Setup, Vercel CLI                               | Node, pnpm, `vercel@66.6.0`                                                                                                                                                                                                                               | Nothing changed                                                                             |
| 3   | `vercel pull --environment=production`          | Downloads the non-secret production variables (`APP_ENV`, `APP_URL`, `NEXT_PUBLIC_*`) that the build bakes in                                                                                                                                             | Nothing changed                                                                             |
| 4   | Vercel holds no migration credential            | `vercel env ls production` must not list `DIRECT_URL` or `PROD_DIRECT_URL`: the runtime never gets the migrator's address                                                                                                                                 | Nothing changed                                                                             |
| 5   | `vercel build --prod`                           | Runs `vercel-build`: `pnpm build`, `pnpm check:build`. No database address, no migration, no seed                                                                                                                                                         | Nothing changed                                                                             |
| 6   | `scripts/check-vercel-output.ts`                | Adds `.next/package.json` to the proxy's function, which the builder leaves out, and checks the proxy would load as CommonJS ([below](#the-proxy-function)). Refuses a function the build traced the whole repository into ([below](#the-proxy-function)) | Nothing changed                                                                             |
| 7   | Apply the migrations                            | `pnpm db:migrate` as `foa_migrator` over Neon's direct endpoint (`PROD_DIRECT_URL`, this step only), under the advisory lock, in one transaction                                                                                                          | Nothing applied (one transaction)                                                           |
| 8   | Every migration is applied                      | Row count in `drizzle.__drizzle_migrations` must equal the journal exactly (`PROD_DIRECT_URL`, this step only)                                                                                                                                            | Migrations applied, app not deployed                                                        |
| 9   | `vercel deploy --prebuilt --prod --skip-domain` | Uploads a production deployment that doesn't take the domain yet                                                                                                                                                                                          | Same                                                                                        |
| 10  | Smoke the unaliased deployment                  | `curl` of `/`, `/api/health` (database readiness) and `/verify` (a page behind the proxy) with the protection-bypass header; `/verify` must answer exactly 200                                                                                            | New deployment exists but is not live                                                       |
| 11  | `vercel promote`                                | The new deployment takes `friendsofanimals.dev`                                                                                                                                                                                                           | Same                                                                                        |
| 12  | Check the live site                             | `curl` of `https://friendsofanimals.dev/`, `/api/health` and `/verify`; homepage and verification must answer exactly 200                                                                                                                                 | **The new version is already live**; a red run here does not mean production was left alone |

Migrations only go forward; redeploying an older commit doesn't undo one. Deployment Protection stays on for the unaliased deployment URL; the smoke uses `VERCEL_AUTOMATION_BYPASS_SECRET`. The health and readiness checks run only here and by hand: routine uptime probes `/verify`, which never queries Postgres (#312).

#### The proxy function

Next compiles the server to CommonJS and writes `.next/package.json` (`{"type": "commonjs"}`) to say so. This repo needs that file, because its own `package.json` says `"type": "module"`. The Vercel builder ships it with every page's function but not with the proxy's (checked with `vercel` 66.6.0 and 68.0.0). Without it Node takes `.next/server/middleware.js` for an ES module and Vercel's launcher can't `require()` it, so every route `src/proxy.ts` matches answers 500 with `MIDDLEWARE_INVOCATION_FAILED` (`ERR_REQUIRE_ESM` in the function's log). Production was doing that when it was first noticed on 2026-11-26, and did until #291.

Step 6 also fails when a function carries the README, `docs/` or `drizzle/meta/`: the sign that server code read the file system at a path Turbopack couldn't scope, so the build traced the whole repository into every function (about 115 MB each instead of 13–24 MB; the build log warns "Dynamic filesystem access causes tracing of the whole project"). Scope that path or mark the call `/* turbopackIgnore: true */`, as `src/server/ports/storage-disk.ts` and `src/server/modules/offsite-copy/config.ts` do (#324).

Step 6 adds the file's entry to `.vercel/output/functions/_middleware.func/.vc-config.json`, the same entry each page's function has, and fails the deploy before the database is touched or anything is uploaded if the proxy still wouldn't load (`scripts/vercel-output.ts`). Steps 10 and 12 and the Uptime workflow request `/verify`, which the proxy matches and which needs no session or database; the earlier checks only requested routes the proxy doesn't match, so they stayed green. Drop step 6 once a builder ships the file itself: the script then reports that the function already has it.

A commit from before #291 can no longer be deployed: step 6 fails, because the script isn't in that checkout. That is deliberate, since such a commit's proxy answers 500. To go back to an earlier version, promote its existing deployment (`vercel promote <deployment URL>`, as step 11 does) instead of rebuilding it; a deployment made before #291 brings the 500s back with it. A deployment from before #322 still expects the VPS database, so after the Neon cutover roll back only to deployments made after it.

| Where                               | Name                                                                 | Used for                                                                                |
| ----------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Environment `production`, secrets   | `VERCEL_TOKEN`, `PROD_DIRECT_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET` | CLI login; migrator connection (steps 7-8 only); smoke bypass                           |
| Environment `production`, variables | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`                                 | Which team and project (these override the repo-level copies; update both)              |
| Repository secrets                  | `VERCEL_AUTOMATION_BYPASS_SECRET`, `CAPTURE_MAILBOX_TOKEN`           | Unused duplicates ([Old names and leftover accounts](#old-names-and-leftover-accounts)) |
| Repository variables                | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`                                 | Duplicates                                                                              |

The `production` environment accepts runs only from `main` (a branch could otherwise delete step 1 from its copy of the workflow). At cutover (#323) `PROD_DIRECT_URL` changes to the Neon `foa_migrator` direct address, and any stale Vercel/GitHub settings from the VPS era (Preview and staging variables, `DIRECT_URL` on Vercel, `UMAMI_*`, the old `DATABASE_URL`) are removed: an owner check.

### Live state

Checked 2026-11-24, before #315; production then still ran on the VPS database.

- **Historical production snapshot: `375eb35d`.** This implementation did not deploy or query production. The owner must check the actual live state and [Rule F2](#rule-f2-a-new-enum-value-ships-before-anything-uses-it) before deployment. The health endpoint reports no commit; the Vercel deployment's commit tag is the way to tell.
- `GET /api/health` answered `{"status":"ok","db":{"ok":true,...},"facts":"incomplete"}`.
- All six deploy runs on 2026-11-24 were red. The first failed at `vercel pull` (the Vercel project had just moved), one at build (the F2 failure), three at the smoke step (500 and 503), and the last promoted `375eb35d` and then got a 503 at "Check the live site". The site answers 200 since. The last green run was 2026-11-22 (`646cb692`).
- The dev clone's `.vercel/project.json` may still point at the old Vercel project, so `vercel` commands there fail with "Not authorized". Run `vercel link` first.

### Retiring the VPS

Do this only as [#323](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323) describes; this section is background.

The Hostinger VPS ran Postgres, PgBouncer, the worker, ClamAV, Gotenberg, Caddy, CrowdSec, Umami, GlitchTip, pgBackRest backups and journald logs. #322 removed all of their configuration, scripts and runbook (`docker/`) from the repo; read them in history with `git show 55f2a34c:docker/README.md` (or `git ls-tree -r 55f2a34c docker`). The machine itself keeps running until the owner's cutover (#323): first save what the [preservation checklist](docs/vps-exit/preservation-checklist.md) lists, cut over to Neon and verify, keep required logs, then delete obsolete snapshots and backups and cancel the VPS as a separate owner action. Nothing in this repo deletes DNS records or the VPS.

## Environment variables

The source of truth is `src/env.schema.ts`. The server validates its variables at start (`src/instrumentation.ts`) and refuses to start if one is wrong. `next build` needs none outside Vercel. An empty value counts as unset. In app code read config through `env()` from `@/env`, never `process.env`.

This is the one inventory. **Where** says where a value lives: **VP-s** = Vercel Production, sensitive; **VP** = Vercel Production, plain or public; **GH** = GitHub environment `production` (runs from `main` only); **local** = a laptop's `.env` or CI's generated values; **off** = not set until its own authorized activation. **P** = required in production, **C** = required with `APP_ENV=ci`. Names only, never values: the owner's password manager holds the recoverable copy of every secret, and Vercel and GitHub never show a sensitive value again.

| Variable                                                                                                                                         | Where                      | Read by                                             | Required                                    | Purpose; behaviour when unset                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | --------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                                                                                                                        | VP, local                  | app, Worker, scripts                                | on Vercel (`production`)                    | `local` (default), `ci`, `production` ([`APP_ENV`](#app_env))                                                                                                                                                                                                                                         |
| `APP_URL`                                                                                                                                        | VP, local                  | app (build and runtime), Worker                     | P, C                                        | Canonical base URL, baked into prerendered pages and checked before enabling production WorkOS sign-in. Default `http://localhost:3000`                                                                                                                                                               |
| `DATABASE_URL`                                                                                                                                   | VP-s, local                | app                                                 | always (runtime)                            | Production: Neon pooled endpoint as `foa_app`, `sslmode=verify-full`                                                                                                                                                                                                                                  |
| `WORKER_DATABASE_URL`                                                                                                                            | VP-s, local                | Worker                                              | Worker in production                        | Production: Neon pooled endpoint as `foa_worker`, `sslmode=verify-full` (checked by `validateWorkerDatabaseUrl`). Local default: `DIRECT_URL`                                                                                                                                                         |
| `DIRECT_URL`                                                                                                                                     | local; never VP            | `db:migrate`, `db:seed`, admin scripts, drizzle-kit | for migrations                              | Never falls back to `DATABASE_URL`. In production it exists only inside the deploy's migration steps, set from `PROD_DIRECT_URL`                                                                                                                                                                      |
| `PROD_DIRECT_URL`                                                                                                                                | GH (secret)                | deploy steps 7-8                                    | deploy                                      | Neon direct endpoint as `foa_migrator`. The deploy fails if Vercel holds it or `DIRECT_URL`                                                                                                                                                                                                           |
| `FOA_AUTH_SECRET`                                                                                                                                | VP-s, local                | app                                                 | P, C                                        | FOA HMAC and authenticator key, 32+ characters. Preserve its bytes for the existing database. The deprecated `BETTER_AUTH_SECRET` name is an alias and both names must agree.                                                                                                                         |
| `CAPTURE_MAILBOX_TOKEN`                                                                                                                          | local only                 | app                                                 | no                                          | Opens `/api/capture-mailbox` and (local) `/api/preview/drain`. 32+ characters. Never set in production                                                                                                                                                                                                |
| `FIELD_ENCRYPTION_KEYS`                                                                                                                          | VP-s, local                | app, Worker                                         | P, C                                        | Key ring `"<version>:<base64 32 bytes>,..."`; the highest version encrypts. Unset: public development keys                                                                                                                                                                                            |
| `FIELD_HMAC_KEY`                                                                                                                                 | VP-s, local                | app, Worker                                         | P, C                                        | Blind-index key (base64, 32 bytes)                                                                                                                                                                                                                                                                    |
| `NEXT_PUBLIC_SENTRY_DSN`                                                                                                                         | VP (public)                | app (build and runtime), browser                    | P                                           | The app's hosted Sentry DSN, EU region                                                                                                                                                                                                                                                                |
| `SENTRY_DSN`                                                                                                                                     | VP                         | Worker                                              | no                                          | The Worker's Sentry DSN (an ingestion address, not an account key)                                                                                                                                                                                                                                    |
| `WORKOS_API_KEY`                                                                                                                                 | off, VP-s                  | app, Worker                                         | for WorkOS sign-in and identity maintenance | Production uses a live key. Use a staging key for the protected Preview rehearsal.                                                                                                                                                                                                                    |
| `WORKOS_STAGING_RECIPIENTS`                                                                                                                      | Preview only, sensitive    | app                                                 | for rehearsal sign-in                       | Exact comma-separated test inboxes. Production rejects the list. [Pilot rehearsal](docs/pilot-rehearsal.md)                                                                                                                                                                                           |
| `WORKOS_PRODUCTION_CREDENTIALS_SHA256`                                                                                                           | Production only, sensitive | app, Worker                                         | verifies an opaque Production key           | Digest from the owner-verified key and Client ID. See [WorkOS configuration](docs/adr/0010-workos-identity-provider.md#separate-workos-environments).                                                                                                                                                 |
| `WORKOS_CLIENT_ID`, `WORKOS_COOKIE_PASSWORD`                                                                                                     | off, VP, VP-s respectively | app                                                 | for WorkOS sign-in                          | Client ID from the same WorkOS environment and a unique cookie password of at least 32 characters.                                                                                                                                                                                                    |
| `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, `MSG91_COORDINATOR_INVITATION_TEMPLATE_ID`                                                            | off                        | app, Worker                                         | no                                          | Production SMS; unset means production refuses                                                                                                                                                                                                                                                        |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`                                                                              | off                        | app, Worker (refunds)                               | all three or none                           | [Payment gateway](#payment-gateway)                                                                                                                                                                                                                                                                   |
| `RESEND_API_KEY`, `RESEND_REPLY_TO`                                                                                                              | off                        | app, Worker                                         | both or neither                             | Resend (ADR-0011): the key the Vercel Marketplace integration provisions, and FOA's contact address for replies. Production then sends the donation messages only; unset, production refuses all email. Local and CI never call Resend ([Email](#email))                                              |
| `R2_ACCOUNT_ID`, `R2_BUCKET`, `PUBLIC_ASSET_BASE_URL`                                                                                            | off                        | app, Worker, media consumer                         | together                                    | The shared private bucket. Production refuses website uploads and downloads while media is deferred ([docs/media-activation.md](docs/media-activation.md)). Unset locally: the disk store                                                                                                             |
| `R2_JURISDICTION`                                                                                                                                | off                        | Next build and runtime, Worker                      | optional                                    | Set to `eu`, `us` or `fedramp` for a jurisdiction-restricted bucket. Leave unset for default endpoints and location hints such as APAC.                                                                                                                                                               |
| `R2_WEB_ACCESS_KEY_ID`, `R2_WEB_SECRET_ACCESS_KEY`                                                                                               | off                        | app                                                 | both or neither                             | The website's R2 token: Object Read and Write on `R2_BUCKET` (signed upload and download URLs) and `<R2_BUCKET>-public`. Missing: the website has no storage                                                                                                                                          |
| `R2_WORKER_ACCESS_KEY_ID`, `R2_WORKER_SECRET_ACCESS_KEY`                                                                                         | off                        | Worker                                              | both or neither                             | The default Worker's R2 token: Object Read and Write on `R2_BUCKET` (file sweeps, erasure, exports). Missing: its file jobs refuse and retry                                                                                                                                                          |
| `R2_MEDIA_ACCESS_KEY_ID`, `R2_MEDIA_SECRET_ACCESS_KEY`                                                                                           | off                        | media consumer, `pnpm test:live`                    | both or neither                             | The media consumer's R2 token: Object Read and Write on `R2_BUCKET` and `<R2_BUCKET>-public` (Scan, Derivatives, certificates, ZIPs). Missing: no media work is claimed. Sandboxes never get a key                                                                                                    |
| `FILE_PROCESSING`                                                                                                                                | off                        | app, Worker, media consumer                         | no                                          | Comma-separated steps switched on in production: `scan`, then `scan,images`. Empty (the default) refuses uploads and signed downloads. Each step goes on only after its staging check ([docs/media-activation.md](docs/media-activation.md)); local and CI ignore it ([File capability](GLOSSARY.md)) |
| `SANDBOX_REGION`                                                                                                                                 | off                        | media consumer                                      | with a snapshot ID                          | `sin1` or `bom1`: the one region the media consumer's Sandboxes start in. No fallback region                                                                                                                                                                                                          |
| `SANDBOX_CLAMAV_SNAPSHOT_ID`                                                                                                                     | off                        | media consumer                                      | no                                          | The approved immutable Signatures snapshot (`snap_…`) every Scan starts from. Changed by hand after a proven refresh; nothing refreshes it on a schedule                                                                                                                                              |
| `SANDBOX_CERTIFICATE_SNAPSHOT_ID`                                                                                                                | off                        | media consumer                                      | no                                          | The approved immutable certificate renderer snapshot (`snap_…`), built from `infra/certificate-sandbox/Dockerfile`. Unset: certificate PDFs wait                                                                                                                                                      |
| `FOA_LATENCY_TRACE`                                                                                                                              | local, throwaway           | app                                                 | no                                          | `1` logs the app's database timing for the latency gate (#324, `src/server/db/latency-trace.ts`); ignored when `APP_ENV=production`                                                                                                                                                                   |
| `CLAMD_HOST`, `CLAMD_PORT` (3310), `GOTENBERG_URL`                                                                                               | local only                 | local worker, local seed                            | no                                          | Optional local scanner and PDF renderer. Never set on Vercel                                                                                                                                                                                                                                          |
| `WORKER_QUEUE`, `WORKER_POLL_SECONDS` (5), `WORKER_CONNECTIONS_PER_DATABASE` (1, max 2), `WORKER_VERSION`, `MEDIA_TIMEOUT_SECONDS` (60, max 240) | local only                 | `pnpm worker:dev` (`src/worker/config.ts`)          | no                                          | The optional local polling worker; `WORKER_QUEUE=media` drains the media queue                                                                                                                                                                                                                        |
| `OFFSITE_*`, `B2_*`, `OFFSITE_RESTORE_R2_*`                                                                                                      | off                        | Off-site copy, `pnpm offsite:restore`               | no                                          | Off-site copy stays disabled pending media activation; the restore command is kept                                                                                                                                                                                                                    |
| `VERCEL_TOKEN`, `VERCEL_AUTOMATION_BYPASS_SECRET`                                                                                                | GH (secret)                | deploy workflow                                     | deploy                                      | CLI login; the candidate smoke check's protection bypass                                                                                                                                                                                                                                              |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`                                                                                                             | GH (variables)             | deploy workflow                                     | deploy                                      | Which Vercel team and project                                                                                                                                                                                                                                                                         |
| `VERCEL`, `VERCEL_URL`, `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA`                                                                                    | set by Vercel              | app                                                 | automatic                                   | Platform values; don't set them. Branch on `APP_ENV`, never `VERCEL_ENV`                                                                                                                                                                                                                              |

Test-only: `PLAYWRIGHT_BASE_URL`, `PLAYWRIGHT_CHILD_ROUTE_SETTINGS`, `VERCEL_AUTOMATION_BYPASS_SECRET` in `tests/e2e/vercel-bypass.ts` (inert without it), `OFFSITE_CONTRACT*`. The standalone Log archive and Vercel log drain use separate settings from the app ([`infra/log-archive/README.md`](infra/log-archive/README.md)).

Never in Vercel: `DIRECT_URL`, `PROD_DIRECT_URL`, `CAPTURE_MAILBOX_TOKEN`. Removed in #319 and #322: `UMAMI_ORIGIN`, `NEXT_PUBLIC_UMAMI_WEBSITE_ID`, the preview database variables (`VERCEL_BRANCH_URL`, `VERCEL_GIT_PULL_REQUEST_ID`, `VERCEL_GIT_COMMIT_REF` as database names) and the VPS's `/etc/foa` files. At cutover (#323), compare these names, never values, in Vercel **Settings → Environment Variables** and GitHub **Settings → Environments → production**, and delete anything else.

### Production environment split after the move

Decided in #310 for the fresh Neon production (#315) and implemented by the table above. The app and Worker get **new** `FOA_AUTH_SECRET`, `FIELD_ENCRYPTION_KEYS` and `FIELD_HMAC_KEY` values at cutover. Live providers (`WORKOS_*`, `MSG91_*`, `RAZORPAY_*`, `RESEND_*`, `R2_*`) stay off during the move. Configure WorkOS separately for the isolated rehearsal (#415) and production activation (#418). Production email is limited to the donation messages through Resend (ADR-0011). Any cloud login on the laptop stays the owner's own, scoped account; agents get no unrestricted production values.

### Storage keys (#349)

Each part reads only its own R2 key pair, never another's, and a part whose pair is missing refuses its storage work with an error naming the variables to set. Every Function in one Vercel project can see every Production variable: the separation comes from the variable names and each R2 token's scope, not from isolation. Scope each token to the bucket(s) in the table above and nothing else. A Sandbox gets only the bytes or one short-lived Signed URL to one object, never a key. Rows for the three pairs in the production environment split: **not set until a separate, authorized activation** (docs/media-activation.md).

### The field-key rule

`FIELD_ENCRYPTION_KEYS` and `FIELD_HMAC_KEY` must be **identical** for the app and the Worker; both are Vercel Production variables of the same project. With different keys the Worker can't read what the app stored. **Keep an offline copy of both.** A lost encryption key loses every value encrypted under it. A changed HMAC key breaks every lookup until all blind indexes are recomputed. To rotate: add version 2 to the ring, re-encrypt, then drop version 1.

The fresh Neon production gets **new** field keys and a new `FOA_AUTH_SECRET` at cutover (#310), because no application data is copied. Store them in the password manager before setting them. Keep the old VPS pair in its own entry until the old database and rollback are no longer needed ([preservation checklist](docs/vps-exit/preservation-checklist.md)). Once real data exists, only the rotation above changes them.

## Owner-only blockers and the HR register

> **Historical since 2026-12-03 (#327).** For the launch, follow the [Launch plan](#launch-plan): the owner's steps are the sub-issues of [#330](https://github.com/SiddharthMuramkar/friends-of-animals/issues/330), and the VPS-to-Neon steps below are done only as [#323](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323) describes. SES-based sign-in, SMS, payments and the other parked items below are not part of the pilot. This section stays as the definition of the HR IDs that code comments cite.

Some work needs a person, not code: accounts, keys, KYC, DNS, legal text and FOA decisions. Agents gave each such item an ID from `HR-01` to `HR-67` ("human residue"). Code comments cite these IDs, and this section is now the only place that defines them.

Most go-live work waits on one chain:

```text
WorkOS ready ─► email sign-in works ─► bootstrap the first super admin ─► staff sign in, enrol a second factor, get roles
                                                                               ├─► enter FOA's real facts
                                                                               └─► publish the consent documents counsel approved
```

### Go-live

1. **Before the cutover** (#321, #323):
   - **STOP: #324 latency gate awaits the owner.** The [synthetic latency report](docs/vps-exit/latency.md) meets the warm median budget (one step went over on a loaded host) and, with the owner's option A of 2026-12-03, the cold budget as the first submit after a Visitor opens the page (within 1 s of warm for donation, sign-up and registration). Still open: a submit with no page open first pays the whole Neon wake (+1.2–3.1 s), the competition page opens 2.4–2.9 s slower on a sleeping database, and the competition compute sometimes sleeps a few minutes late (pooler connections, not the app). Do not deploy the cutover or retire the VPS until the owner accepts these or a retest on an isolated equivalent passes. Keep Neon’s five-minute suspend policy; the only wake is one `/api/wake` per opened donation or sign-up page; do not pre-warm or routinely ping the database. Real-provider timings and owner approval remain separate donation/sign-up launch gates.
   - **Preservation evidenced.** Fill in sections 1–4 of the [preservation checklist](docs/vps-exit/preservation-checklist.md) with references (entry titles, repository and SHA), and finish its laptop checks (a full local `pnpm check`). Until then keep the VPS and its recovery copies.
   - **Log archive deployed and checked** while the VPS's journald store still runs ([infra/log-archive/README.md](infra/log-archive/README.md), "Deploy" and "Retrieve and check").
   - **Sentry set up** ([docs/vps-exit/sentry-monitoring.md](docs/vps-exit/sentry-monitoring.md), "Setup"): EU organization, app and Worker projects, alerts, the one `/verify` uptime monitor and the `foa-nightly` cron monitor. `NEXT_PUBLIC_SENTRY_DSN` is required in production; set the Worker's `SENTRY_DSN` too.
2. **Cut over to Neon** (#323), in this order:
   1. Bootstrap the Neon project ([A new production database on Neon](#a-new-production-database-on-neon)). If it was bootstrapped before `transaction_timeout` was added (#324), rerun `pnpm db:bootstrap` as `neondb_owner` (safe to rerun; it rotates no password), then `pnpm db:verify` must pass: it fails until both logins have their per-transaction limit.
   2. Remove `DIRECT_URL` (and `PROD_DIRECT_URL`, if present) from the Vercel project's Production variables (#322): the deploy workflow refuses to run while Vercel holds the migrator's address. Remove `UMAMI_*` at the same time.
   3. Set the Vercel Production and GitHub `production` values in [Environment variables](#environment-variables) (`APP_URL` = `https://friendsofanimals.dev`), and `PROD_DIRECT_URL` to the Neon migrator's direct address.
   4. **Stop the old VPS Worker** (`foa-worker-prod`) and every old periodic database, TCP and heartbeat probe (VPS GlitchTip or other monitors of the worker heartbeat, `/api/health/worker`, Postgres or PgBouncer). Once the app writes to Neon the VPS Worker would keep running scheduled jobs against the old database, and the probes would page once it stops. Leave the containers and data in place until the final review.
   5. Deploy `main` ([Production deploys](#production-deploys); run the F2 check first) and confirm the run is green. Queues and Schedules need no switch: the candidate (`--prod --skip-domain`) receives no Schedule run and no other deployment's Queue messages, and the static `nightly-repair` schedule applies when the promoted deployment becomes current ([Worker jobs and schedules](#worker-jobs-and-schedules)). After promotion, `vercel schedules inspect nightly-repair` shows it active on production. Keep earlier production deployments for 7 days: Queue messages stay with the deployment that published them.
   6. Do not turn on visitor analytics (#308, #319).
3. **After the first deploy:** run the Sentry checks in [docs/vps-exit/sentry-monitoring.md](docs/vps-exit/sentry-monitoring.md) "Verification" (synthetic browser, server and Worker errors reach the EU projects; uptime alert and recovery; the first 03:30 IST nightly check-in). Then the hosted Worker checks #317 couldn't run on a throwaway project ([evidence](docs/vps-exit/worker-hosted.md)): the first real 03:30 IST run is handled and checks in to Sentry's `foa-nightly` monitor; one exhausted synthetic Delivery raises a scrubbed Worker alert; afterwards the Neon compute goes idle. Then remove leftovers on the same project: the custom environment `staging`, any Preview-scoped variables, and the domains `shipped-it.dev` and `www.shipped-it.dev` ([Old names and leftover accounts](#old-names-and-leftover-accounts)).
4. **Name FOA's staff** (HR-17): super admins, two finance approvers, the safeguarding lead and a deputy, a grievance officer, two results approvers. Each enrols a second factor.
5. **Bootstrap the first super admin** (HR-18) through [protected production operations](docs/production-operations.md). The owner verifies the target, runs a rollback rehearsal and then approves the first-admin transaction. Grant the other roles at `/admin/roles`.
6. **Enter FOA's real facts** (HR-21). A super admin sets the legal name, registration type and number and the PAN at `/admin/settings`. A content manager publishes the email, phone, address, grievance officer and social links in the `site_facts` document at `/admin/cms`. Then `/api/health` stops saying `"facts":"incomplete"`.
7. **Turn on donation email** (ADR-0011, #505): install Resend on the Vercel project from the Marketplace, verify `friendsofanimals.dev` in Resend and set `RESEND_REPLY_TO` ([Email](#email)); the [open-donations wizard](#open-online-donations-the-owners-wizard) stages 4-7 do it. Until then production refuses all application email, the donation messages included.

### Canonical domain smoke

Production sign-in and certificate rendering need a custom HTTPS origin in
`APP_URL`. An HTTP or Vercel address can still boot the transitional site.
After DNS and promotion, verify:

- The canonical link and the NGO structured data on the homepage point to
  `https://friendsofanimals.dev`. Check the sitemap link in `/robots.txt` and
  the page URLs in `/sitemap.xml` for the same origin.
- A request to the old Vercel alias responds with a 308 and preserves the path
  and query. For example, check
  `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' 'https://friends-of-animals.vercel.app/verify?smoke=canonical'`
  for `308 https://friendsofanimals.dev/verify?smoke=canonical`.
- The same request on the canonical host returns 200. Check the separate
  owner-configured `www` redirect. An authorized request to the unaliased
  candidate's `/verify` must stay on that candidate.

### Email

WorkOS sends Magic Auth codes and native account invitations, through the
same Resend account and verified domain as FOA's own email (ADR-0011): WorkOS
→ Emails → Providers → Resend, with its own Resend key, set up by stage 6 of
the [open-donations wizard](#open-online-donations-the-owners-wizard). Until
then WorkOS sends from its shared domain. Configure the
canonical HTTPS origin, WorkOS production API key and Client ID, and a unique
cookie password. For a Production key without the legacy `sk_live_` prefix,
set `WORKOS_PRODUCTION_CREDENTIALS_SHA256` from the owner-verified key and
Client ID. The Worker verifies the same credentials and uses the API key for
identity maintenance only.
Rehearse delivery with controlled inboxes in [the isolated Preview](docs/pilot-rehearsal.md) before production activation.
[WorkOS email delivery](https://workos.com/docs/email) · [WorkOS configuration](docs/adr/0010-workos-identity-provider.md) · [Resend for application email](docs/adr/0011-resend-for-application-email.md)

FOA application email in production goes through Resend (ADR-0011) and only
for the donation messages (`donation.thank_you`, `donation.receipt_link`,
`donation.refunded`, `donation.foreign_refunded`;
`PRODUCTION_EMAIL_TEMPLATES` in `src/server/ports/email-sender-for.ts`). The
owner installs Resend on the Vercel project through the Marketplace
(`vercel integration add resend/resend-email`, which provisions
`RESEND_API_KEY`), verifies `friendsofanimals.dev` there, and sets
`RESEND_REPLY_TO` to FOA's contact address, for the website and the Worker.
The [open-donations wizard](#open-online-donations-the-owners-wizard) walks
through it. Mail goes from `Friends of Animals <receipts@friendsofanimals.dev>`.
Every other email stays refused. Guardian verification and
email consent codes fail before reserving a code. Queued confirmations, receipts,
cancellations, certificates, and notices retain their delivery records, retry
limits, and redacted exhaustion alerts. An existing in-app copy does not
complete an email delivery. Keep workflows that require those emails closed
until the owner resolves the delivery requirement in #388 and #428.
Production never uses Capture. The [Preview rehearsal](docs/pilot-rehearsal.md)
runs `APP_ENV=production` too, so with its own Resend key it sends the same
donation messages through Resend (#504).
Retire the old mail credentials during the
owner's deployment cutover (#323).

### SMS

FOA registers on DLT (India's SMS sender registry) through MSG91: the principal entity, a sender header (`FOAIND` was proposed) and every SMS template with its `dlt_template_id`. Then set `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID` and `MSG91_COORDINATOR_INVITATION_TEMPLATE_ID` in Vercel Production, redeploy, and have a super admin turn on `sms.enabled` (HR-14; #58, #74).

### Payments and accounting

1. **Razorpay live** (HR-15): NGO KYC and the signatory's video KYC. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` (all three, `rzp_live_` only) in Vercel Production. Point a webhook at `https://friendsofanimals.dev/api/webhooks/razorpay` for `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed` and `refund.failed`. The Worker reads the same three from Vercel Production to send refunds. The [open-donations wizard](#open-online-donations-the-owners-wizard) does this with checks.
2. **Tax and accounting:** 12A/80G registration (HR-16; `org.has80G` stays off until then); the accountant's rulings on the chart of accounts, receipts and export (HR-47); fee and refund defaults (HR-34).

### Open online donations: the owner's wizard

`scripts/open-donations-wizard.sh` (#505) walks the owner through every step of opening one-time online Donations (#501) that only the owner can do, and checks each before moving on. Run it from the repo root after `pnpm install`, with the Vercel CLI linked to the right project:

```sh
pnpm owner:open-donations test   # Razorpay test mode on the protected rehearsal Preview (#504)
pnpm owner:open-donations live   # live keys on friendsofanimals.dev, after #323, #418 and KYC (#506)
```

| Stage | What the owner does                                                                                                                                                                                           | Checked by                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1     | Confirms the linked Vercel project and the deployment (test: the rehearsal origin and its bypass secret)                                                                                                      | owner                                                                              |
| 2     | Razorpay API keys for the mode (live: after KYC, HR-15)                                                                                                                                                       | key id prefix; Razorpay's API accepts the pair                                     |
| 3     | Razorpay webhook: URL, secret, the six events                                                                                                                                                                 | stage 8's signed probe                                                             |
| 4     | Live: installs Resend from the Vercel Marketplace (or connects the existing one), picks region and plan. Test: installs it connected to no project if needed, then sets a rehearsal-only "Sending access" key | `vercel env ls` lists `RESEND_API_KEY`                                             |
| 5     | Verifies `friendsofanimals.dev` in Resend                                                                                                                                                                     | public DNS has the DKIM, MX and SPF records; owner sees Verified                   |
| 6     | WorkOS → Emails → Providers → Resend with a separate full-access key; sends a test                                                                                                                            | owner                                                                              |
| 7     | Sets `RAZORPAY_*` (sensitive) and `RESEND_REPLY_TO` on Vercel                                                                                                                                                 | `vercel env ls` lists all five                                                     |
| 8     | Redeploys (live: `Deploy production`; test: the rehearsal build)                                                                                                                                              | `/api/health`; a signed webhook probe answers 200 (live: only if the owner agrees) |
| 9     | Confirms receipt and policy approvals, FOA facts, the Reply-To inbox and finance staff                                                                                                                        | Health facts, rendered policy versions, inbox receipt and owner sign-off           |
| 10    | Turns on `donations.enabled` at `/admin/settings` as super admin (test: also `donations.pendingExpiryHours` → 1)                                                                                              | owner sees the form on `/donate`                                                   |
| 11    | Gives ₹100 as a guest (test: first starts one more and leaves it unpaid)                                                                                                                                      | owner: thank-you page, email from `receipts@`, Receipt opens, webhook 200s         |
| 12    | Refunds it (one finance user requests, another approves)                                                                                                                                                      | owner: refund `refunded`, refund email, Receipt cancelled                          |
| 13    | Test only: after an hour, runs `nightly-repair` once on the rehearsal; sets the expiry back to 24                                                                                                             | owner: the unpaid gift shows expired                                               |

Live mode requires recorded #504 and #505 rehearsal results, confirmed facts (HR-21), accountant approval (HR-47), and the exact public policy text approved under #503. Verify that the published FOA contact email matches `RESEND_REPLY_TO` and can receive mail.

Secrets are typed hidden and go to Vercel through stdin and to the checks (`scripts/open-donations-check-cli.ts`) through the environment; they are never printed or saved. In test mode the rehearsal never gets the team's Marketplace Resend resource, whose `RESEND_API_KEY` is production's: the owner creates a key with Resend's "Sending access" permission limited to `friendsofanimals.dev`, and the wizard sets it on the Preview (ADR 0001's rehearsal-only provider credentials). Whether the rehearsal should send from a separate domain is the owner's call. A wrong-amount payment can't be made through Razorpay Checkout, so it is proven against the fakes only (`src/server/modules/donations/test-mode-path.test.ts`); the expired donation is proven both there and on the rehearsal (stage 13). Non-secret answers (the origin, `RAZORPAY_KEY_ID`, `RESEND_REPLY_TO`, `RESEND_REGION` or `RESEND_RESOURCE`) are kept in `.env.open-donations-<mode>` (git-ignored) for re-runs. The webhook probe is the fixed body `{"event":"foa.setup_probe","payload":{}}`, stored once as an ignored `gateway_webhook_event` and a duplicate after that. In live mode that row lands in the production database, so the wizard asks first; if the owner declines, it skips the probe and stage 11's check that Razorpay's webhook deliveries answered 200 covers the secret instead. Stage 5 also offers the live Resend adapter check, run by its path: `RESEND_API_KEY=… pnpm test:live src/server/ports/email-resend.live.test.ts`. The six webhook events are `RAZORPAY_WEBHOOK_EVENTS` (`src/server/ports/razorpay/webhook.ts`); `open-donations-wizard.test.ts` pins the wizard and Payments step 1 to it. Tests: `scripts/open-donations-checks.test.ts`, `open-donations-check-cli.test.ts`, `open-donations-wizard.test.ts` (the wizard's names match the code, and test mode's Resend stage, run against a fake `vercel`, sets its own key and connects nothing).

### Uploads and media

**Deferred (#309, #318).** Production refuses uploads, scans, derivatives, certificate PDFs/ZIPs and signed file delivery. Setting R2 or legacy worker credentials cannot activate them. No essay PDF backfill or Off-site copy timer runs. Logical Certificate issuance stays distinct from successful PDF generation.

- HR-13/HR-35: implement and validate managed on-demand media processing before adding R2 credentials: sharp/HEIC in Node Functions, ClamAV/ffmpeg/Poppler/Gotenberg/stamping in bounded Sandboxes, with current private signature mirror, job-scoped private storage, no polling or personal-data logs.
- HR-13/25/30/31/32/33/42/43/44: validate the synthetic file boundaries, failure/privacy/cleanup/lease behavior and actual timings/costs, then obtain owner sign-offs. Preserve private delivery, scan and consent rules. See [full activation checklist, local test commands and Off-site copy/restore runbook](docs/media-activation.md). No production activation as part of VPS exit.

### Minors

Guardian setup, new minor participation and consent links run only when `APP_ENV` is `local` (PR #279; `ci` checks the paused state). Paper consent forms (`consent_form` file purpose) are refused only in production. To turn them on in production:

1. The safeguarding lead signs off the guardian, teen (13-17) and under-13 flows (HR-32).
2. Counsel and FOA approve the consent documents and competition terms (HR-33); staff publish them at `/admin/consent-documents`.
3. An agent changes `guardianFlowsActive` (`src/server/modules/guardians/availability.ts`), `consentLinksActive` (`src/server/modules/consent-links/repository.ts`) and the `consent_form` file purpose to allow production.

### Legal and privacy

1. Counsel approves the M0 legal copy (HR-20): privacy notice, terms, messages consent, sign-up notice. The text in `src/content/legal/` is agent-written draft. Production has no consent versions; staff publish version 1 after approval.
2. Counsel rules on DPDP (India's Digital Personal Data Protection Act) questions (HR-30): parental consent method, own login from 13, the school as joint fiduciary, minors' public credits, data residency (B2 has no India region), audit retention versus erasure, 365-day IP logs, the withdrawal SLA.
3. Counsel and the accountant confirm retention periods (HR-31): every period in `src/server/modules/privacy/inventory.ts` says `toConfirm: true`. Then a super admin turns on `retention.enforce`.
4. Breach readiness (HR-49): the DPB and CERT-In channel (then set `breach.authorityEmail`), pre-approved notices, police and SJPU contacts, a 24x7 on-call.

### Operations

1. **Before the VPS goes:** work through the [preservation checklist](docs/vps-exit/preservation-checklist.md) (old field keys and anything else worth keeping), then cut over (#323). Keep offline copies of the new Neon-era secrets in the password manager (HR-05).
2. **Recovery:** rehearse a Neon restore on a disposable project before cutover and every three months ([Recovery on Neon](#recovery-on-neon)). Neon's 7-day history is the only database recovery (HR-25 is obsolete for the database; it still covers the B2 file copy).
3. **Alerting:** set up the Sentry error, uptime and cron alerts to the owner's email ([docs/vps-exit/sentry-monitoring.md](docs/vps-exit/sentry-monitoring.md), HR-23). Approve and verify the new archive and signed Vercel log drain before retiring the VPS log store ([`infra/log-archive/README.md`](infra/log-archive/README.md), #453).
4. **Watch the database sleep:** in Neon, **Branches → Compute** should go idle on a quiet night. If it stays awake, something is visiting ([docs/database-guide.md](docs/database-guide.md)).
5. **Accounts:** after cutover, retire GlitchTip, Umami and their `errors.`/`stats.` DNS with the VPS. HR-29: run `vercel logout` on the VPS (still signed in), and rotate any credential agent sessions handled.
6. **Later:** real-device checks before big UI releases (HR-28); the pilot prerequisites (HR-54).

### Defaults and decisions

- **Defaults FOA should confirm** (they ship; nothing waits on them): HR-19, 34, 37, 40, 46, 51, 57, 62, 66.
- **Design sign-offs:** HR-42, 43, 67.
- **Decisions before feature activation:** HR-58, 59, 60, 63, 64 ([Tickets blocked on owner items](#tickets-blocked-on-owner-items)).
- **Pending copy approvals:** HR-36, 39, 45, 50, 56, 61, 65.

### HR register: open items

This historical register records 51 unresolved owner items. "Later" entries are owner approvals or rollout work, not evidence that the corresponding code is missing.

| ID    | Item                                                                                                                                                                                                                                                                                                                     | Evidence today                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| HR-05 | Field-encryption and HMAC keys, offline backup                                                                                                                                                                                                                                                                           | New Neon-era keys made at cutover (#310); old VPS pair saved by the preservation checklist         |
| HR-12 | WorkOS native authentication emails and controlled delivery rehearsal                                                                                                                                                                                                                                                    | Production activation pending (#418)                                                               |
| HR-13 | FOA R2 production account, buckets, tokens, approved public post-image CDN; [activation gate](docs/media-activation.md)                                                                                                                                                                                                  | Deferred; production refuses R2 even if configured                                                 |
| HR-14 | DLT via MSG91, templates, MSG91 keys                                                                                                                                                                                                                                                                                     | No `MSG91_*`; `sms.enabled` off                                                                    |
| HR-15 | Razorpay live KYC and keys                                                                                                                                                                                                                                                                                               | No `RAZORPAY_*` in Vercel                                                                          |
| HR-16 | 12A/80G registration                                                                                                                                                                                                                                                                                                     | `org.has80G` off                                                                                   |
| HR-17 | Named staff with second factor                                                                                                                                                                                                                                                                                           | Nobody can sign in to production yet                                                               |
| HR-18 | Bootstrap the production super admin                                                                                                                                                                                                                                                                                     | Needs HR-12                                                                                        |
| HR-19 | M0 defaults: codes, sessions, step-up, CSP rollout                                                                                                                                                                                                                                                                       | Defaults live; CSP Report-Only; not confirmed                                                      |
| HR-20 | M0 legal copy                                                                                                                                                                                                                                                                                                            | Drafts await counsel                                                                               |
| HR-21 | Real FOA facts                                                                                                                                                                                                                                                                                                           | `/api/health`: `"facts":"incomplete"`                                                              |
| HR-23 | Uptime checks and alert receipt                                                                                                                                                                                                                                                                                          | Sentry uptime on `/verify` plus `uptime.yml` backup (#319); alert receipt unconfirmed              |
| HR-24 | 365-day logs, Vercel drain                                                                                                                                                                                                                                                                                               | Non-AWS archive provider approval and isolated verification (#453)                                 |
| HR-25 | Deferred Off-site B2 copy of files and restore test ([runbook](docs/media-activation.md))                                                                                                                                                                                                                                | Deferred; no B2 files or copy timer                                                                |
| HR-28 | Real-device checks                                                                                                                                                                                                                                                                                                       | Non-blocking                                                                                       |
| HR-29 | Hygiene: rotate credentials agent sessions handled, `vercel logout` on the VPS                                                                                                                                                                                                                                           | Vercel CLI still signed in on the VPS; disk encryption and Static IPs obsolete with the VPS (#322) |
| HR-30 | Counsel's DPDP rulings                                                                                                                                                                                                                                                                                                   | None recorded                                                                                      |
| HR-31 | Retention periods                                                                                                                                                                                                                                                                                                        | All `toConfirm: true`                                                                              |
| HR-32 | M1 safeguarding sign-off                                                                                                                                                                                                                                                                                                 | Guardian flows off in production                                                                   |
| HR-33 | M1 legal copy: consents, competition terms, printable signed form, and the "required by law" message list (refund notices to the payer; competition-cancelled notices to coordinators, adults and guardians, #80)                                                                                                        | Drafts in `src/content/legal/`; message routes ship with `required_by_law = true`                  |
| HR-34 | M1 defaults: fees, refunds (no refund after confirmation except cancellation or duplicates; finance approves discretionary refunds behind step-up), offline payments, and cancelling a competition (super admin behind step-up, reason 1-500 characters, every paid fee refunded without approval, offline fees by hand) | Defaults ship; confirm                                                                             |
| HR-35 | Implement and validate on-demand media ([checklist](docs/media-activation.md))                                                                                                                                                                                                                                           | Deferred; managed implementation and validation required                                           |
| HR-36 | M2 copy                                                                                                                                                                                                                                                                                                                  | Announcements and entries landed                                                                   |
| HR-37 | M2 defaults: file sizes, reminders, rubric scale                                                                                                                                                                                                                                                                         | Defaults ship; confirm                                                                             |
| HR-38 | Police checks of judges and volunteers                                                                                                                                                                                                                                                                                   | Later (#95, #123)                                                                                  |
| HR-39 | M3 legal copy: judge conduct, confidentiality                                                                                                                                                                                                                                                                            | Later (#95)                                                                                        |
| HR-40 | M3 defaults: artwork logistics, tie-break                                                                                                                                                                                                                                                                                | Later (#93, #96)                                                                                   |
| HR-42 | Certificate design sign-off                                                                                                                                                                                                                                                                                              | Later (#100, #124)                                                                                 |
| HR-43 | Logo stamping sign-off                                                                                                                                                                                                                                                                                                   | Later (#102)                                                                                       |
| HR-44 | M4 safeguarding: credits, gallery, takedown                                                                                                                                                                                                                                                                              | Later (#99-#104)                                                                                   |
| HR-45 | M4 copy                                                                                                                                                                                                                                                                                                                  | Later                                                                                              |
| HR-46 | M4 defaults                                                                                                                                                                                                                                                                                                              | Later                                                                                              |
| HR-47 | Accountant: receipts, chart of accounts, export                                                                                                                                                                                                                                                                          | Ledger landed with a provisional chart                                                             |
| HR-48 | M5 safeguarding: report form, breach process, quick exit                                                                                                                                                                                                                                                                 | Code landed; sign-off pending                                                                      |
| HR-49 | Breach channel, notices, on-call                                                                                                                                                                                                                                                                                         | Breach log landed; `breach.authorityEmail` empty                                                   |
| HR-50 | M5 copy: legal pages, contact acknowledgement, donation messages                                                                                                                                                                                                                                                         | Partly later (#106-#110, #115)                                                                     |
| HR-51 | M5 defaults: donations, approvals, SLAs, proof-of-work difficulty                                                                                                                                                                                                                                                        | Partly later                                                                                       |
| HR-54 | Pilot prerequisites                                                                                                                                                                                                                                                                                                      | Not recorded                                                                                       |
| HR-55 | M6 safeguarding: volunteers, clubs                                                                                                                                                                                                                                                                                       | Later (#121, #123)                                                                                 |
| HR-56 | M6 copy                                                                                                                                                                                                                                                                                                                  | Later                                                                                              |
| HR-57 | M6 defaults                                                                                                                                                                                                                                                                                                              | Later                                                                                              |
| HR-58 | Invitations go or no-go, backfill                                                                                                                                                                                                                                                                                        | Later (#120)                                                                                       |
| HR-59 | Pin-code data licence and import                                                                                                                                                                                                                                                                                         | Later (#128)                                                                                       |
| HR-60 | `earthdistance` extension if needed                                                                                                                                                                                                                                                                                      | Later, conditional (#128)                                                                          |
| HR-61 | M7 copy                                                                                                                                                                                                                                                                                                                  | Later (#127-#130)                                                                                  |
| HR-62 | M7 defaults                                                                                                                                                                                                                                                                                                              | Later                                                                                              |
| HR-63 | Auctions of minors' work, creator share                                                                                                                                                                                                                                                                                  | Later (#131)                                                                                       |
| HR-64 | Accountant: auction GST, payouts                                                                                                                                                                                                                                                                                         | Later (#133)                                                                                       |
| HR-65 | M8 copy                                                                                                                                                                                                                                                                                                                  | Later                                                                                              |
| HR-66 | M8 defaults                                                                                                                                                                                                                                                                                                              | Later                                                                                              |
| HR-67 | Favicon: paw tile alone?                                                                                                                                                                                                                                                                                                 | Cosmetic; blocks nothing                                                                           |

### HR register: done and obsolete

- **Done (8):** HR-01 `FOA_AUTH_SECRET` per environment; HR-07 worker database roles and `workers.yml`; HR-08 ClamAV sidecar (its R2 part moved to HR-13); HR-11 production domain on Vercel; HR-22 error-tracking DSNs (GlitchTip); HR-26 restore-drill timer; HR-41 Gotenberg 9; HR-53 captcha choice (self-hosted proof of work).
- **Obsolete (7)**, tied to PR previews, the old staging site or milestone branches, none of which exist: HR-02 capture token in `e2e.yml`; HR-03 GitHub token for the preview sweeper; HR-04 Vercel "one build per branch"; HR-06 non-production R2 buckets; HR-09 Razorpay test mode for previews; HR-10 rebuild worker-preview per milestone; HR-27 per-milestone staging checks.
- **Obsolete with the VPS (#315, #322):** HR-52 Umami (no visitor analytics, #308); the VPS parts of HR-07 (`workers.yml`), HR-08 (ClamAV sidecar), HR-22 (GlitchTip DSNs, replaced by Sentry), HR-26 (restore-drill timer, replaced by the Neon restore rehearsal) and HR-41 (Gotenberg on the VPS; media is deferred).

## How to work a ticket

The only git remote is `foa`, not `origin`. Worktrees live inside the repo at `.claude/worktrees/<branch-with-slashes-as-hyphens>` (see [`AGENTS.md`](AGENTS.md)). Issue-tracker rules are also in [`CLAUDE.md`](CLAUDE.md).

### The loop

1. **Pick a ticket** from [Next tickets you can pick up](#next-tickets-you-can-pick-up) and confirm it is startable:
   ```sh
   gh api repos/SiddharthMuramkar/friends-of-animals/issues/<n> --jq .issue_dependencies_summary.blocked_by   # 0
   ```
2. **Fetch and branch** in a fresh worktree from the latest `main`. Branch names are `ticket/<n>-<slug>`, so the worktree path is `.claude/worktrees/ticket-<n>-<slug>` (run from the repository root):
   ```sh
   git fetch foa
   git worktree add -b ticket/<n>-<slug> .claude/worktrees/ticket-<n>-<slug> foa/main
   cd .claude/worktrees/ticket-<n>-<slug>
   ```
3. **Read the issue and its context:** `gh issue view <n> --json number,title,body,labels,comments`. Read the matching module in [Domain modules](#domain-modules), the unit scope on the board,. Use `GLOSSARY.md` words; call out anything that contradicts an ADR. Read the Next.js docs in `node_modules/next/dist/docs/` before writing Next code (`AGENTS.md`).
4. **Install.** Each worktree needs its own `node_modules`:
   ```sh
   pnpm install
   cp .env.example .env    # only for pnpm dev, db:* or test:pg; .env* is git-ignored
   ```
5. **Write the tests first** ([Seam 1](#seam-1-use-case-tests-through-the-harness)): an allowed-role and a refused-role test per use case, a `*.pg.test.ts` for any race, and a Playwright journey `tests/e2e/<n>-<slug>.spec.ts` with axe checks for new pages. Then write the code until they pass. Schema changes follow [Adding a migration](#adding-a-migration) and [Rule F2](#rule-f2-a-new-enum-value-ships-before-anything-uses-it). New UI strings go in `messages/en-IN/`.
6. **Run the full check:** `pnpm check`, and `pnpm build && pnpm check:build` if you changed pages, config or client code.
7. **Commit and push.** Subjects follow `M<milestone> #<n>: <what changed, as a sentence>`, for example `M5 #105: Add staff ledger journeys`.
   ```sh
   git push -u foa ticket/<n>-<slug>
   ```
8. **Open the PR** with the body below:
   ```sh
   gh pr create --base main --title "M<k> #<n>: <title>" --body-file /tmp/pr-<n>.md
   gh pr edit <pr> --add-label full-ci
   ```
   Write `Closes #<n>` **only if this PR finishes the ticket**. Otherwise write `Refs #<n>` and name the unit, for example "Unit 84b".
9. **Merge** when "CI gate" is green on a branch up to date with `main`. If `main` moved, update and wait again. If someone else's migration took your number, [regenerate](#when-another-branch-landed-migrations-first).
   ```sh
   gh pr update-branch <pr>
   gh pr merge <pr> --merge          # or --merge --auto
   ```
10. **Clean up** from the repository root:
    ```sh
    git worktree remove .claude/worktrees/ticket-<n>-<slug>
    git branch -D ticket/<n>-<slug>
    git fetch foa --prune
    ```
11. **Close the issue** if the PR said `Refs` and the ticket is now finished: comment with the evidence, then `gh issue close <n>`. Update this README's board in the same or a follow-up PR.
12. **Production** is a separate, manual owner step ([Production deploys](#production-deploys)). Merging does not deploy.

### PR body

Use this template. Skip preambles, keep prose short, use `GLOSSARY.md` words.

```markdown
## Summary

<the smallest view that makes the point: a call tree, file tree, diff sketch, pseudocode or Mermaid diagram>

## Evidence

- **Before:** <screenshot, output or failing test run>
  **After:** <screenshot, output or passing test run>

## Merge Danger

**Door:** <one-way or two-way> (a migration or data change is one-way)

**Blast Radius:** <one word>

<optional: what could go wrong after merge>

## Residue

<HR items or follow-ups this PR leaves, by ID>

## Not run

<checks you could not run, and why>

Refs #<n> (Unit <id>) or Closes #<n>
```

## Known gaps and cleanup candidates

### Production issues found

| Issue                                                               | Effect                                                             | Fix                                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Vercel `APP_URL` is the old `vercel.app` host                       | Wrong canonical links, sitemap and `robots.txt`                    | [Go-live](#go-live) step 1                                                                         |
| Platform completion rollout                                         | Historical production snapshot predates the new milestones         | Owner confirms live state, applied migration count, F2 and provider prerequisites before deploying |
| Production media is deferred                                        | No image derivatives, so entries never become `live` in production | HR-13, HR-35                                                                                       |
| Deploys go red at the smoke steps (500 or 503 right after a deploy) | A red run may still have promoted                                  | Check the deployment tag; consider a retry before failing step 12                                  |
| `uptime.yml` runs rarely                                            | A backup only                                                      | The Sentry uptime monitor is primary; HR-23                                                        |
| No copy outside Neon; no file copy                                  | Neon's 7-day history is the only database recovery                 | Accepted (#306); file copy is HR-25                                                                |

### Code gaps

- **Production email is limited to the donation messages** (Resend, ADR-0011). Other outbox email keeps its retries and failure reporting. Legacy SMS still requires DLT approval and runtime enablement.
- **No idempotency key on the SMS port, and only Resend honours the email port's.** If the worker dies after a send but before marking the row, the retry sends again, except through Resend (the contact delivery's row id is its idempotency key, 24 hours; `notifications/contact-delivery.ts` header). A Resend retry whose body changed (a new receipt link) gets 409 `invalid_idempotent_request`, which stays uncertain and ends in the exhaustion alert, because Resend's docs don't say a refused first attempt frees the key (ADR-0011). #262 added an optional `deliveryId` to `EmailSender.send` and a `competition_cancellation_email` send record for the cancellation email only; other sends are unchanged.
- **No payment reconciliation sweep.** Nothing re-checks open batches against the gateway; comments say "later a sweep" (`payments/domain/capture-decision.ts`, `sync-batch.ts`). The nightly ledger job only posts missed captures and refunds.
- **Contact-only breach recipients.** #267 noted them as a follow-up. (The breach log's retention is registered with the sweep as `BREACH_RECORDS`.)
- **Cancelled competitions while refunds are pending.** Entry upload (#85) and announcement sends (#84) don't check whether the competition was cancelled while its refunds are still pending (#262).
- **Guardian link with a different email** (open product question from #264). A verified guardian link whose email differs from the roster email gets its own copy of an announcement on retry, under main's #273 identity rules.
- **Retention is a dry run everywhere.** `retention.enforce` defaults to false. Capture mailboxes no longer prune on send and verification cleanup is off, so on long-lived local databases captured messages and expired verifications pile up. Production waits on HR-31.
- **Flaky E2E on `main`.** Three of this session's merge runs failed in E2E (two Chromium-install runner timeouts, one flaky `70-competitions-admin.spec.ts`); rerun with `gh run rerun <id> --failed` ([Testing and CI](#testing-and-ci)).
- **Every server function carries the whole project.** `next build` warns that the `readFileSync` of a `*_FILE` path in `src/server/modules/offsite-copy/config.ts` makes Turbopack trace the whole project, so each function ships thousands of repo files it doesn't need (sources, tests, migrations, docs). That is also how the root `package.json` reaches the proxy's function (#291). Before scoping or ignoring that read, check that no page reads a repo file at runtime by a path the tracer can't see.
- **Rule F2 is not enforced** by any check ([Rule F2](#rule-f2-a-new-enum-value-ships-before-anything-uses-it)). A CI step that runs the helper against production's applied count would catch it.
- **No page** calls `resetSecondFactors`, `listCompetitionEntries`, `getFileDerivativeUrl` or `myGuardians`; message routes have no admin page; an adult can't withdraw their own unpaid registration.

### Old names and leftover accounts

- **`shipped-it.dev`**, the old domain: still in `src/lib/seo.test.ts` (as a host that must not appear) and on the VPS PgBouncer certificate. On Vercel, `shipped-it.dev` and `www.shipped-it.dev` are still attached and serve an old build whose `/api/health` reports a database error.
- **GitHub environments** left from Vercel's GitHub integration: `Preview`, `Preview – friends-of-animals`, `Production – friends-of-animals`. They hold no secrets and nothing uses them. Delete them.
- **Repository secrets and variables:** `CAPTURE_MAILBOX_TOKEN` (no workflow reads it), and repo-level copies of `VERCEL_AUTOMATION_BYPASS_SECRET`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` that the `production` environment overrides.
- **Vercel custom environment `staging`** on the production project (ADR 0001 says there is no staging), with its own variables (including `APP_URL=https://shipped-it.dev`).
- **Vercel Preview-target variables:** `APP_ENV`, `DATABASE_URL`, `DIRECT_URL`, `FOA_AUTH_SECRET` and `CAPTURE_MAILBOX_TOKEN` (pointing at the VPS's non-production Postgres). Nothing builds previews, and the code no longer has a preview mode; delete them.
- **On the VPS until its retirement:** 21 `foa_br_*` preview databases, `foa_staging` and the unused `staging_*`/`nonprod_*` roles on its non-production Postgres. They go with the VPS (#323).
- **The abandoned repo `siddhartxts/friends-of-animals`**: the project's first home, public, last pushed 2026-11-21, with 85 open issues that duplicate this repo's. Archive it (or make it private) so nobody works there by mistake.
- **shadcn leftovers:** `components.json` still names `@/components/ui`, and `.oxlintrc.json` still exempts `src/components/ui/**` from the literal-string rule. Both can go. The `shadcn` devDependency stays for now: `src/app/globals.css` imports `shadcn/tailwind.css`, so removing the package breaks the CSS unless that import goes too.
- `src/server/db/schema/index.ts` exports `./contact` and `./public-forms` twice (harmless union-merge leftovers).
