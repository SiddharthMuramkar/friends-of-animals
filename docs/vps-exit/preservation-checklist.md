# VPS exit: preservation checklist (#297, #310, #311)

The owner fills this in before the Hostinger VPS is switched off (#321, then #323). It lists **what** to save and **where the copy now lives**. It never holds a value.

Rules for filling it in:

- Write only references: a password-manager entry **title**, a repository name and commit SHA, a branch name, or "let go". Never a key, password, connection address or file contents.
- Don't paste secret values into an issue, PR, chat, commit, terminal log or agent session. Copy them by hand from the VPS straight into the password manager.
- The FOA repository is public. Review a file before pushing it there; private setup goes in a private repository.
- Nothing on the VPS is deleted by this checklist. Keep old VPS access (SSH and the Hostinger browser console) until the #323 cutover's final review.
- "Verified" means: opened from the **laptop**, the entry or file is readable, and its name matches. Don't display the value to check it.

Source: the full inventory on branch `research/vps-only-inventory` (`docs/research/vps-only-inventory.md`) and the resolution of #297.

## 1. Secrets for the password manager

| #   | Item                                                    | On the VPS                                   | Password-manager entry title | Saved (date) | Verified from laptop | Notes                                                                                                                                    |
| --- | ------------------------------------------------------- | -------------------------------------------- | ---------------------------- | ------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Old field encryption key ring (`FIELD_ENCRYPTION_KEYS`) | `/etc/foa/secrets/app/field_encryption_keys` |                              |              |                      | Label it "old (VPS database)". Keep separate from the new keys. Keep until the old database and rollback are no longer needed            |
| S2  | Old field HMAC key (`FIELD_HMAC_KEY`)                   | `/etc/foa/secrets/app/field_hmac_key`        |                              |              |                      | Same entry or a sibling of S1                                                                                                            |
| S3  | Amazon SES key pair                                     | `/etc/foa/secrets/owner/ses.env`             |                              |              |                      | Retired mail credentials. Record their disposition without copying them into the new deployment.                                         |
| S4  | Real provider keys in the old local settings            | `/root/friends-of-animals/.env.local`        |                              |              |                      | Look at it on the VPS first. `localhost` addresses and test keys can go; keep only real outside-service keys. Write "nothing real" if so |

## 2. FOA work for GitHub

| #   | Item                          | On the VPS                                                                    | Saved to (repo, branch, commit SHA or PR) | Verified from laptop | Notes                                            |
| --- | ----------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------- | -------------------- | ------------------------------------------------ |
| G1  | Login bypass helper fix       | `tests/e2e/vercel-bypass.ts`, `tests/e2e/vercel-bypass.test.ts` (uncommitted) |                                           |                      | Through a reviewed PR                            |
| G2  | Newest handover video script  | `SCRIPT.md` (untracked)                                                       |                                           |                      | Public repo: review first, or use a private repo |
| G3  | Seed test speed-up (optional) | local branch `fix/55-post-auction-reseed-cost`                                |                                           |                      | Push the branch, or write "let go"               |

## 3. Owner's own setup for a private repository

Never the public FOA repo. Review each file for secrets and private data before pushing.

| #   | Item                                            | On the VPS                                                                         | Private repo and commit SHA | Verified from laptop | Notes                              |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------- | -------------------- | ---------------------------------- |
| P1  | `claude-limit-resume` and its two systemd units | `~/.local/bin/claude-limit-resume`, `/etc/systemd/system/claude-limit-resume.*`    |                             |                      |                                    |
| P2  | `herdr-pane-sizer` and its user unit            | `~/.local/bin/herdr-pane-sizer`, `~/.config/systemd/user/herdr-pane-sizer.service` |                             |                      |                                    |
| P3  | Claude memory notes worth keeping               | `~/.claude/projects/*/memory/`                                                     |                             |                      | Names in the full inventory        |
| P4  | Global Claude instructions                      | `~/.claude/CLAUDE.md`                                                              |                             |                      | Merge into the private config repo |
| P5  | Status line script                              | `~/.claude/statusline.sh`                                                          |                             |                      |                                    |
| P6  | Herdr memory notes, if Herdr is kept            | `hc-agents-trust-dialog.md`, `herdr-thin-panes.md`                                 |                             |                      |                                    |
| P7  | Skill lockfile (optional)                       | `~/.agents/.skill-lock.json`                                                       |                             |                      |                                    |

## 4. Deliberately let go

Confirm each, or move it to a table above.

| Item                                                                                               | Why it can go                                              | Owner confirms |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------- |
| GlitchTip errors, Umami stats                                                                      | GlitchTip received no reports; Umami was never switched on |                |
| Production database rows, pgBackRest backups, restore-drill logs                                   | Test rows only; production starts fresh, no data copied    |                |
| journald logs                                                                                      | Check #323 for any legal hold before deletion              |                |
| Other `/etc/foa` secrets (database passwords, worker Sentry, backup passphrase, `vercel-urls.env`) | Replaced by fresh Neon roles and new settings at cutover   |                |
| Hand-typed production content (CMS pages, settings)                                                | Only if the owner typed none worth keeping                 |                |
| Other sessions, stashes and archived draft branches                                                | Account for each; push or let go                           |                |

## 5. Laptop readiness (#311)

| Check                                                                                                              | Evidence (a reference, never a value)                                                                                                                 | Done                                          |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Laptop clones and pulls `SiddharthMuramkar/friends-of-animals`                                                     | Fresh shallow clone and fast-forward-only pull, main `b2585893cd83`, 2026-12-02                                                                       | Yes                                           |
| Node 26, pnpm 12.21.0, Docker installed                                                                            | Node v26.13.1 (fnm), pnpm 12.21.0, Docker Engine 29.9.2 and Compose v5.6.1                                                                            | Yes                                           |
| `docker compose up -d db`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev` work; sign-in through the capture mailbox | Isolated Compose DB and running dev site, 2026-12-02; see run-through below                                                                           | Yes                                           |
| `pnpm check` passes locally (serialized, see README "Developing on a laptop")                                      | Full local run still outstanding                                                                                                                      | No                                            |
| A PR from the laptop passes CI with the `full-ci` label                                                            | [PR #326, initial full CI](https://github.com/SiddharthMuramkar/friends-of-animals/actions/runs/46864639476)                                          | Yes (initial integration)                     |
| The laptop needs no VPS connection, production database or production credential for the above                     | Local run-through and focused browser journeys, 2026-12-02; full CI still pending                                                                     | Local only                                    |
| Laptop has owner access to GitHub, Vercel and Neon                                                                 | GitHub repo admin confirmed; Vercel authenticated CLI lists FOA project; Neon authenticated CLI lists Launch organization (all read-only), 2026-12-02 | Access verified; owner recovery pending       |
| Herdr runs on the laptop's own core                                                                                | Local Herdr Core process observed running, 2026-12-02                                                                                                 | Core running; confirm preferred FOA workspace |
| Password manager recovery (account recovery kit or emergency access) is known                                      | where it is kept, by name only                                                                                                                        | Owner pending                                 |

### Laptop run-through (2026-12-02)

- Fresh temporary clone and pull of main `b2585893cd83`; development ticket tip before this evidence was `2f1dd28c`.
- `pnpm install --frozen-lockfile` succeeded under Node 26.13.1 and pnpm 12.21.0.
- Started the root Compose `db` service with a standalone project, named volume and override port on loopback to avoid using or replacing an existing developer database. PostgreSQL 18.7 became healthy; `pnpm db:migrate` completed with 170 migrations applied, then `pnpm db:seed` completed with 44 synthetic user rows.
- `pnpm dev` started on a separate loopback port; home and sign-in returned HTTP 200. The seeded member signed in with an email captured by `/api/capture-mailbox`, then reached the dashboard. No R2, SES, MSG91 or Razorpay credentials were available to these processes (clean environment plus synthetic local database and mailbox settings).
- Under `lockf -k /tmp/heavy.lock`, three existing desktop Playwright journeys passed: `106-donate.spec.ts` guest donation/test checkout/emailed receipt, `58-sign-in-by-phone-one.spec.ts` SMS capture/sign-in, and `63-files.spec.ts` local upload/scan/download. Dev emitted Next.js prerender diagnostics on dashboard, checkout and file routes, despite the passing journeys; full CI/build remains needed.
- GitHub admin permission and fresh clone/pull, Vercel account and FOA project listing, and Neon org listing (including Launch) succeeded read-only. No environment values, database connections to Neon, or VPS access were used.
- The owner reported preservation verified on 2026-12-02, but could not supply the copy references or recovery location. Sections 1–4 are therefore not independently evidenced. Main already contains the bypass helper and its test (last changed in `4f4e7206`); this alone does not prove the VPS-only fix is preserved. `SCRIPT.md` and `fix/55-post-auction-reseed-cost` were not found on GitHub main or as a remote head, respectively. Keep the VPS and its recovery copies available until the checklist is evidenced.

## 6. New production secrets (at cutover, #323, not now)

Generated fresh for the new empty Neon database, stored in the password manager **before** use, then set in Vercel or GitHub. No live secret changes during #321.

| Secret                                            | Where it is set                                                | Password-manager entry title | Stored (date) |
| ------------------------------------------------- | -------------------------------------------------------------- | ---------------------------- | ------------- |
| `FIELD_ENCRYPTION_KEYS` (new, version 1)          | Vercel Production (app and Worker share one value)             |                              |               |
| `FIELD_HMAC_KEY` (new)                            | Vercel Production (app and Worker share one value)             |                              |               |
| `BETTER_AUTH_SECRET` (new)                        | Vercel Production                                              |                              |               |
| `foa_app` role password                           | inside `DATABASE_URL`, Vercel Production                       |                              |               |
| `foa_worker` role password                        | inside `WORKER_DATABASE_URL`, Vercel Production                |                              |               |
| `foa_migrator` role password                      | inside `PROD_DIRECT_URL`, GitHub `production` environment only |                              |               |
| `VERCEL_TOKEN`, `VERCEL_AUTOMATION_BYPASS_SECRET` | GitHub `production` environment                                |                              |               |

Generate keys on the laptop with `openssl rand -base64 32` (field keys, write the ring as `1:<key>`) and `openssl rand -hex 32` (auth secret), piped straight into the password manager or the Vercel prompt, not echoed into a shared terminal or agent session.
