# Friends of Animals — Production Launch Runbook

This runbook is the step-by-step guide for bringing the Friends of Animals (FoA) platform live for animal-art contests. Every file path, line number, environment variable, and runtime setting cited below exists in this codebase. **Never paste real secrets, keys, passwords, or personal data into this repository, pull requests, or logs.**

Before activating any launch switch, run the read-only preflight check against the target database (or verify its checks manually):

```sh
pnpm owner:launch-check
```

---

## 1. What is already safe in production (and why nothing opens by itself)

Production ships **fail-closed**. Deploying the code with minimal secrets does not expose open sign-ups, general email, SMS, media uploads, `/contact`, off-site backups, donations, or auctions:

- **Sign-up is invite-only (`auth.signupMode = "listed"`):** `src/server/modules/settings/catalogue.ts:90` defaults `auth.signupMode` to `"listed"` (allowlist only). WorkOS auth itself stays closed unless `APP_ENV=production`, `VERCEL=1`, `VERCEL_ENV=production`, and valid production WorkOS credentials are configured (`src/server/ports/workos-environment.ts:18-45`).
- **Minor participation routes are off:** `children.individualEnabled` and `children.schoolConsentEnabled` default to `false` (`src/server/modules/settings/catalogue.ts:93-94`).
- **Application email defaults to the 4 donation templates (`RESEND_EMAIL_SCOPE=donations`):** When `RESEND_EMAIL_SCOPE` is unset, production defaults to `"donations"` (`src/server/ports/email-sender-for.ts:24-29`), allowing only `PRODUCTION_EMAIL_TEMPLATES` (`donation.thank_you`, `donation.receipt_link`, `donation.refunded`, `donation.foreign_refunded`; `src/server/ports/email-sender-for.ts:70-75`) from `RESEND_FROM` or `PRODUCTION_EMAIL_FROM` (`:20-21`). `emailSenderReady("production", ...)` returns `false` until both Resend credentials (`RESEND_API_KEY` + `RESEND_REPLY_TO`) are set and `RESEND_EMAIL_SCOPE` covers `"contests"` (`:227-238`). Any disallowed or empty `templateKey` throws `EmailTemplateNotAllowedError` (`:205-219,268-270`), which the outbox records as suppressed (`email_disabled`) so in-app notifications still deliver without retrying. Without `RESEND_API_KEY` + `RESEND_REPLY_TO`, `emailSenderFor` falls back to `unconfiguredEmailSender` (`:255-265`).
- **SMS is double-gated off:** `sms.enabled` defaults to `false` (`src/server/modules/settings/catalogue.ts:97`), and `smsSenderFor` returns `unconfiguredSmsSender` in production unless both `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID` are set (`src/server/ports/sms-sender-for.ts:25-32`).
- **File uploads and processing are closed by default:** `FILE_PROCESSING` defaults to `[]` (`src/env.schema.ts:381-390`). In production, `fileCapabilities()` (`src/server/modules/files/domain/capabilities.ts:54-65`) grants zero capabilities until both storage (`R2_WEB_*` / `R2_MEDIA_*`) and `FILE_PROCESSING` steps (`scan`, `images`) are enabled. Even with `FILE_PROCESSING=scan,images`, `video`, `essay_pdf`, `consent_uploads`, and `stamping` stay code-gated off in production (`src/server/modules/files/domain/capabilities.ts:58-65`), and `disciplineOffered()` blocks videography contests while `video` is off (`src/server/modules/files/domain/capabilities.ts:111-116`). The media queue consumer (`src/server/outbox/vercel-worker.ts:149-172`, `src/server/outbox/queues.ts:100-123`) claims only handlers whose required capabilities are active, leaving others pending rather than failing in a loop.
- **`/contact` is closed in production:** The UI renders the closed notice (`src/app/(public)/contact/page.tsx:259-264`) and the use case immediately returns `{ ok: false, error: "form_closed" }` (`src/server/modules/contact/submit.ts:86`).
- **Payments fail closed without live Razorpay keys:** `selectPaymentGateway()` (`src/server/ports/payment-gateway-select.ts:68-96`) returns `unconfigured` in production unless `RAZORPAY_KEY_ID` (`rzp_live_*`), `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are all set. Test keys (`rzp_test_*`) are refused in production.
- **Off-site backups and ClamAV auto-refresh are off:** `OFFSITE_COPY_ENABLED` defaults to `false` (`src/env.schema.ts:394-400`, `src/server/modules/offsite-copy/config.ts:223-236`, `src/server/outbox/nightly.ts:54-56`). `SANDBOX_CLAMAV_AUTO_REFRESH` defaults to `false` (`src/env.schema.ts:428-433`, `src/server/modules/files/clamav-refresh.ts:83-85`, `src/server/outbox/nightly.ts:57-59`).
- **CSP defaults to Report-Only:** `CSP_MODE` defaults to `"report-only"` in `production` (`src/env.schema.ts:411-416`, `src/lib/csp.ts:169-178`).
- **Deferred features default off in `src/server/modules/settings/catalogue.ts`:**
  - `donations.enabled = false` (`:131`), `donations.recurringEnabled = false` (`:132`)
  - `org.has80G = false` (`:117`), `org.fcraEnabled = false` (`:118`)
  - `safeguarding.reportFormApproved = false` (`:162`)
  - `ledger.accountantExport = false` (`:192`)
  - `privacy.erasureEnabled = false` (`:220`)
  - `clubs.enabled = false` (`:228`)
  - `surveys.enabled = false` (`:235`), `invitations.enabled = false` (`:236`)
  - `volunteers.applicationsOpen = false` (`:241`)
  - `auctions.enabled = false` (`:288`)
  - `retention.enforce = false` (`:342`)

---

## 2. Environment variables by service

All variables below come from `.env.example`, `src/env.schema.ts`, `src/worker/config.ts`, `src/server/modules/offsite-copy/config.ts`, `scripts/production-operations-config.ts`, and `infra/log-archive/README.md`.

### Core app & runtime

| Variable                                        | Required in prod?                | Where defined / read                                                     | Where the value comes from                                                       |
| ----------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `APP_ENV`                                       | **Yes** (`production`)           | `.env.example:28`, `src/env.schema.ts:45,461-476`                        | Set `production` on Vercel (build + runtime)                                     |
| `APP_URL`                                       | **Yes**                          | `.env.example:34`, `src/env.schema.ts:59-61,482-504`                     | Canonical `https://` site origin (build + runtime; baked into prerendered pages) |
| `CSP_MODE`                                      | Optional (default `report-only`) | `.env.example:40`, `src/env.schema.ts:411-416`, `src/lib/csp.ts:169-178` | `report-only` or `enforce` (build + runtime)                                     |
| `VERCEL`, `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA` | Auto-injected by Vercel          | `src/env.schema.ts:39,359,682`                                           | Automatically provided by Vercel                                                 |
| `NODE_ENV`                                      | Auto-set (`production`)          | `src/env.schema.ts:49-51`                                                | Runtime / Next.js                                                                |

### Database (Neon Postgres)

| Variable                                                                                                                                                                                                                 | Required in prod?                           | Where defined / read                                                                                    | Where the value comes from                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                                                                                                                                           | **Yes** (Vercel app runtime)                | `.env.example:56`, `src/env.schema.ts:687-690`                                                          | Neon pooled endpoint (`-pooler`) as `foa_app`, ending in `?sslmode=verify-full`                               |
| `WORKER_DATABASE_URL`                                                                                                                                                                                                    | **Yes** (Vercel queue/worker runtime)       | `.env.example:46`, `src/worker/config.ts:183,218-228`                                                   | Neon pooled endpoint (`-pooler`) as `foa_worker`, ending in `?sslmode=verify-full`                            |
| `DIRECT_URL`                                                                                                                                                                                                             | **No on Vercel** (CI/migration steps only)  | `.env.example:64`, `src/env.schema.ts:733-766`                                                          | Neon direct (non-`-pooler`) endpoint as `foa_migrator`; supplied from GitHub `PROD_DIRECT_URL` during deploys |
| `PROD_DIRECT_URL`, `PROD_OPS_DATABASE_URL`, `FOA_PRODUCTION_TARGET`, `FOA_PRODUCTION_OPERATION`, `FOA_PRODUCTION_DRY_RUN`, `PROD_FIRST_ADMIN_EMAIL`, `PROD_RECOVERY_ADMIN_EMAIL`, `NEON_OWNER_URL`, `BOOTSTRAP_DATABASE` | Ops / GitHub Actions only (never on Vercel) | `.env.example:16-19,47-49`, `scripts/production-operations-config.ts:70-113`, `scripts/db-bootstrap.ts` | GitHub `production` environment secrets / workflow dispatch inputs                                            |

### Authentication & Cryptography (WorkOS + Field Encryption)

| Variable                               | Required in prod?                                      | Where defined / read                                                                       | Where the value comes from                                                                                            |
| -------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `FOA_AUTH_SECRET`                      | **Yes** (app + worker)                                 | `.env.example:72`, `src/env.schema.ts:116,538-558`                                         | 32+ char random secret (`openssl rand -hex 32`); `BETTER_AUTH_SECRET` is a deprecated alias (`src/env.schema.ts:118`) |
| `FIELD_ENCRYPTION_KEYS`                | **Yes** (app + worker)                                 | `.env.example:102`, `src/env.schema.ts:140,585-619`                                        | Key ring `"1:<base64 32 bytes>"` (`1:$(openssl rand -base64 32)`); keep an offline recovery copy                      |
| `FIELD_HMAC_KEY`                       | **Yes** (app + worker)                                 | `.env.example:103`, `src/env.schema.ts:141,585-619`                                        | Blind-index key (`openssl rand -base64 32`); keep an offline recovery copy                                            |
| `WORKOS_API_KEY`                       | **Yes** for sign-in                                    | `.env.example:78`, `src/env.schema.ts:124`, `src/server/ports/workos-environment.ts:18-45` | WorkOS Production dashboard API key                                                                                   |
| `WORKOS_CLIENT_ID`                     | **Yes** for sign-in                                    | `.env.example:79`, `src/env.schema.ts:125`, `src/server/ports/workos-environment.ts:34-44` | WorkOS Production Client ID (`client_...`)                                                                            |
| `WORKOS_COOKIE_PASSWORD`               | **Yes** for sign-in                                    | `.env.example:80`, `src/env.schema.ts:127`                                                 | Unique 32+ char secret for WorkOS session cookies                                                                     |
| `WORKOS_PRODUCTION_CREDENTIALS_SHA256` | Required for opaque (`sk_` non-`sk_live_`) WorkOS keys | `src/env.schema.ts:126`, `src/server/ports/workos-environment.ts:27-44`                    | Lowercase hex SHA-256 of `"${WORKOS_CLIENT_ID}\n${WORKOS_API_KEY}"`                                                   |
| `WORKOS_UNUSED_IDENTITY_CLEANUP`       | Optional (`exclusive`)                                 | `src/worker/config.ts:52-53,215`                                                           | Set `exclusive` only when one worker owns unused WorkOS identity cleanup                                              |
| `WORKOS_STAGING_RECIPIENTS`            | **Never in prod** (rehearsal preview only)             | `.env.example:82`, `src/env.schema.ts:128,712-721`                                         | Rejected outside Vercel Preview rehearsal                                                                             |
| `CAPTURE_MAILBOX_TOKEN`                | **Never in prod**                                      | `.env.example:89`, `src/env.schema.ts:134`                                                 | Local/CI E2E only                                                                                                     |

### Email (Resend)

| Variable             | Required in prod?                                           | Where defined / read                                                                                | Where the value comes from                                                                                          |
| -------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`     | Required once sending email (paired with `RESEND_REPLY_TO`) | `.env.example:129`, `src/env.schema.ts:326,351-369`                                                 | Vercel Marketplace Resend integration / Resend dashboard                                                            |
| `RESEND_REPLY_TO`    | Required with `RESEND_API_KEY`                              | `.env.example:130`, `src/env.schema.ts:327-329,351-369`                                             | FoA's monitored reply-to email address                                                                              |
| `RESEND_FROM`        | Optional (defaults to `PRODUCTION_EMAIL_FROM`)              | `.env.example:134`, `src/env.schema.ts:330-336`, `src/server/ports/email-sender-for.ts:20-21,254`   | Verified sender address or `"Display Name <email@domain>"` on FoA's Resend domain (e.g. switching `.dev` → `.tech`) |
| `RESEND_EMAIL_SCOPE` | Optional (default `donations`; set for build + runtime)     | `.env.example:138`, `src/env.schema.ts:73-77,337-341`, `src/server/ports/email-sender-for.ts:24-29` | `donations` (default), `contests` (contest launch), or `all` (opens contact, breach & post-pilot templates)         |

### SMS (MSG91 — DLT-gated)

| Variable                                   | Required in prod?                      | Where defined / read                                                                    | Where the value comes from                            |
| ------------------------------------------ | -------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `MSG91_AUTH_KEY`                           | Optional until `sms.enabled`           | `.env.example:112`, `src/env.schema.ts:104`, `src/server/ports/sms-sender-for.ts:32`    | MSG91 dashboard Auth Key                              |
| `MSG91_OTP_TEMPLATE_ID`                    | Optional until `sms.enabled`           | `.env.example:113`, `src/env.schema.ts:105`, `src/server/ports/sms-sender-for.ts:32,37` | MSG91 DLT-approved OTP template ID                    |
| `MSG91_COORDINATOR_INVITATION_TEMPLATE_ID` | Optional until coordinator SMS invites | `.env.example:115`, `src/env.schema.ts:111`, `src/server/ports/sms-sender-for.ts:38`    | MSG91 DLT-approved coordinator invitation template ID |

### Payments (Razorpay — keep donations off; needed only for paid contests)

| Variable                  | Required in prod?                                  | Where defined / read                                                                                | Where the value comes from                           |
| ------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `RAZORPAY_KEY_ID`         | Only for paid contests / donations (all 3 or none) | `.env.example:141`, `src/env.schema.ts:255-297`, `src/server/ports/payment-gateway-select.ts:68-96` | Razorpay Live API Key ID (`rzp_live_*`)              |
| `RAZORPAY_KEY_SECRET`     | Paired with `RAZORPAY_KEY_ID`                      | `.env.example:142`, `src/env.schema.ts:261,276-297`                                                 | Razorpay Live API Key Secret                         |
| `RAZORPAY_WEBHOOK_SECRET` | Paired with `RAZORPAY_KEY_ID`                      | `.env.example:143`, `src/env.schema.ts:262,276-297`                                                 | Razorpay webhook secret for `/api/webhooks/razorpay` |

### File Storage (Cloudflare R2) & Media Processing (Vercel Sandbox)

| Variable                                                 | Required in prod?                                    | Where defined / read                                                                                | Where the value comes from                                                             |
| -------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `R2_ACCOUNT_ID`                                          | Required for uploads/certificates                    | `.env.example:166`, `src/env.schema.ts:160-163,217-244`                                             | Cloudflare Account ID (32 lowercase hex chars)                                         |
| `R2_BUCKET`                                              | Required for uploads/certificates                    | `.env.example:176`, `src/env.schema.ts:166-171`                                                     | Private R2 bucket name (CORS allowing `PUT`/`GET` from `APP_URL`)                      |
| `R2_JURISDICTION`                                        | Optional                                             | `.env.example:169`, `src/env.schema.ts:165`                                                         | `eu`, `us`, or `fedramp` only if jurisdiction-restricted; leave blank for APAC/default |
| `R2_WEB_ACCESS_KEY_ID`, `R2_WEB_SECRET_ACCESS_KEY`       | Required for browser uploads/downloads               | `.env.example:170-171`, `src/env.schema.ts:184`                                                     | Scoped Cloudflare R2 API token for website presigned URLs                              |
| `R2_WORKER_ACCESS_KEY_ID`, `R2_WORKER_SECRET_ACCESS_KEY` | Required for worker sweeps/erasure                   | `.env.example:172-173`, `src/env.schema.ts:185`, `src/worker/config.ts:236`                         | Scoped Cloudflare R2 API token for default worker                                      |
| `R2_MEDIA_ACCESS_KEY_ID`, `R2_MEDIA_SECRET_ACCESS_KEY`   | Required for scan/media/certificates                 | `.env.example:174-175`, `src/env.schema.ts:186`, `src/worker/config.ts:236`                         | Scoped Cloudflare R2 API token for media queue consumer                                |
| `PUBLIC_ASSET_BASE_URL`                                  | Optional (public blog images)                        | `.env.example:180`, `src/env.schema.ts:177-179`                                                     | HTTPS custom domain for `<R2_BUCKET>-public`                                           |
| `FILE_PROCESSING`                                        | Required to open uploads (`scan` then `scan,images`) | `.env.example:185`, `src/env.schema.ts:381-390`                                                     | Comma-separated subset of `scan,images`; keep identical on website and media consumer  |
| `SANDBOX_REGION`                                         | Required for ClamAV / certificate sandboxes          | `.env.example:189`, `src/env.schema.ts:423`                                                         | `sin1` or `bom1`                                                                       |
| `SANDBOX_CLAMAV_SNAPSHOT_ID`                             | Required for virus scanning (`FILE_PROCESSING=scan`) | `.env.example:190`, `src/env.schema.ts:424-427`, `src/worker/config.ts:276-283`                     | Approved Vercel Sandbox ClamAV snapshot ID (`snap_...`)                                |
| `SANDBOX_CLAMAV_AUTO_REFRESH`                            | Optional (default `false`)                           | `.env.example:193`, `src/env.schema.ts:428-433`, `src/server/modules/files/clamav-refresh.ts:83-85` | Set `"true"` to enable nightly ClamAV snapshot refresh before 48h expiry               |
| `SANDBOX_CERTIFICATE_SNAPSHOT_ID`                        | Required for certificate PDF rendering               | `.env.example:195`, `src/env.schema.ts:434-437`, `src/worker/config.ts:284-291`                     | Approved Vercel Sandbox Gotenberg snapshot ID (`snap_...`)                             |

### Error Tracking (Sentry)

| Variable                 | Required in prod?         | Where defined / read                                    | Where the value comes from                                          |
| ------------------------ | ------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------- |
| `NEXT_PUBLIC_SENTRY_DSN` | **Yes** (build + runtime) | `.env.example:204`, `src/env.schema.ts:350-357,561-579` | Sentry web app project Client Keys (routed via `/monitoring`)       |
| `SENTRY_DSN`             | Recommended for worker    | `.env.example:209`, `src/worker/config.ts:197-204`      | Sentry worker project Client Keys (errors & nightly check-ins only) |

### Off-site Backup (R2 → Backblaze B2)

| Variable                                                                      | Required in prod?                          | Where defined / read                                                                                 | Where the value comes from                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `OFFSITE_COPY_ENABLED`                                                        | Optional (default `false`)                 | `.env.example:225`, `src/env.schema.ts:394-400`, `src/server/modules/offsite-copy/config.ts:223-236` | `"true"` to schedule nightly R2 → B2 copy                                    |
| `OFFSITE_SOURCE_BUCKETS`                                                      | Required when `OFFSITE_COPY_ENABLED=true`  | `.env.example:226`, `src/server/modules/offsite-copy/config.ts:246-249`                              | Comma-separated R2 source bucket names                                       |
| `OFFSITE_RETENTION_DAYS`                                                      | Optional when enabled (default `30`)       | `.env.example:227`, `src/server/modules/offsite-copy/config.ts:250-254`                              | Positive integer days                                                        |
| `OFFSITE_R2_ACCESS_KEY_ID`, `OFFSITE_R2_SECRET_ACCESS_KEY`                    | Required when enabled                      | `.env.example:228-229`, `src/server/modules/offsite-copy/config.ts:255-259`                          | Read-only R2 token for backup source buckets (also supports `<NAME>_FILE`)   |
| `B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APPLICATION_KEY` | Required when enabled                      | `.env.example:230-234`, `src/server/modules/offsite-copy/config.ts:260`                              | Backblaze B2 S3-compatible bucket + application key (supports `<NAME>_FILE`) |
| `OFFSITE_RESTORE_R2_ACCESS_KEY_ID`, `OFFSITE_RESTORE_R2_SECRET_ACCESS_KEY`    | Restore runs only (`pnpm offsite:restore`) | `.env.example:236-237`, `src/server/modules/offsite-copy/config.ts:290-300`                          | Operator-supplied temporary R2 write credentials                             |

### Standalone Log Archive (`infra/log-archive/`, deployed separately from Vercel)

| Variable                                                                                                                                                                                                                                            | Required?                                   | Where defined / read                                              | Where the value comes from                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `DRAIN_SECRET`, `VERCEL_PROJECT_ID`, `ARCHIVE_OBJECT_ENDPOINT`, `ARCHIVE_OBJECT_REGION`, `ARCHIVE_OBJECT_ACCESS_KEY`, `ARCHIVE_OBJECT_SECRET_KEY`, `ARCHIVE_BUCKET`, `ARCHIVE_PREFIX`, `ARCHIVE_ENCRYPTION_KEY`, `ARCHIVE_RETAIN_CLIENT_IP`, `PORT` | Required on the standalone log-archive host | `infra/log-archive/README.md:12-22`, `infra/log-archive/start.ts` | Log-archive host secret manager (`LOG_ARCHIVE_DRAIN_SECRET` used locally by `pnpm log-archive:check`) |

### Local-only / Diagnostics (never required in Vercel production)

- `CLAMD_HOST`, `CLAMD_PORT`, `GOTENBERG_URL` (`.env.example:216-219`, `src/worker/config.ts:244-246,272-275,292` — ignored in production).
- `WORKER_POLL_SECONDS`, `WORKER_CONNECTIONS_PER_DATABASE`, `WORKER_VERSION`, `WORKER_PASSWORD_FILE`, `WORKER_QUEUE`, `MEDIA_TIMEOUT_SECONDS` (`src/worker/config.ts:185-196` — local polling worker / worker tuning).
- `FOA_LATENCY_TRACE` (`src/env.schema.ts:670-673` — ignored in production), `FFMPEG`, `FFPROBE`, `FOA_MEDIA_TMPDIR` (local media tests), `VERCEL_AUTOMATION_BYPASS_SECRET` (preview rehearsal checks).

---

## 3. Infrastructure setup

### Certificate PDF Sandbox snapshot (`SANDBOX_CERTIFICATE_SNAPSHOT_ID`)

- Source image and render helper live in `infra/certificate-sandbox/Dockerfile` (Chromium-only Gotenberg 9.0.0 pinned by digest, with `Noto Sans` and `Noto Sans Devanagari` verified) and `infra/certificate-sandbox/render-certificate`.
- Build and snapshot the image in Vercel Sandbox in `SANDBOX_REGION` (`sin1` or `bom1`), verify a test certificate PDF render, and set `SANDBOX_CERTIFICATE_SNAPSHOT_ID=snap_...` on Vercel (`src/env.schema.ts:434-437`, `src/worker/config.ts:284-291`). The media consumer exposes the `certificates` capability only when `SANDBOX_REGION` + `SANDBOX_CERTIFICATE_SNAPSHOT_ID` + `R2_MEDIA_*` are present (`src/server/outbox/vercel-worker.ts:168`).

### ClamAV Sandbox snapshot & automatic refresh (B3)

- Production malware scanning (`src/server/ports/malware-scanner-sandbox.ts:31,52-65`) enforces `SIGNATURE_MAX_AGE_DAYS = 2` (48 hours). If daily signatures expire, every upload fails closed as a scan error and alerts Sentry under `where: "scan.signatures"` (`src/server/ports/malware-scanner-sandbox.ts:83-86,165-166`).
- Initial snapshot creation and signature validation live in `src/server/ports/clamav-signatures.ts:65-182` (`refreshClamavSignatures`), which installs/updates `freshclam`, checks `currentDailySignatures`, validates against EICAR + a clean file, and saves an immutable snapshot with `SNAPSHOT_EXPIRATION_MS = 7 days` (`:42`).
- At scan time, `vercel-worker.ts:210-215` calls `resolveClamavSnapshot` (`src/server/modules/files/clamav-refresh.ts:157-189`), which reads the active row for `SANDBOX_REGION` from `clamav_snapshot` (`src/server/db/schema/clamav-snapshot.ts`) when fresh (`< 48h` and `< expiresAt`), falling back to `SANDBOX_CLAMAV_SNAPSHOT_ID`.
- To enable automatic nightly refresh before expiry, set `SANDBOX_CLAMAV_AUTO_REFRESH=true` (`src/env.schema.ts:428-433`). The nightly schedule (`src/server/outbox/nightly.ts:57-59`) enqueues `nightly.clamav_refresh` (`src/server/modules/files/clamav-refresh.ts:208-313`), which refreshes every 24h (`CLAMAV_REFRESH_INTERVAL_MS`, `:34`), automatically rebuilds from the base image once if the prior snapshot expired (`:268-282`), and reports any failure to Sentry on final attempt (`:284-291`).

### Log archive (`infra/log-archive/`)

- Production technical logs are retained for 365 days via an independent non-AWS HTTPS drain receiver built from `infra/log-archive/` (never deployed inside the drained Vercel project).
- Follow `infra/log-archive/README.md`: build (`pnpm log-archive:build`), deploy behind HTTPS ingress with the 11 variables in Section 2, verify with `pnpm log-archive:check https://<receiver>/`, then attach a Vercel **Logs** drain scoped to **Production** only. Decrypt retrieved batches offline with `pnpm log-archive:decrypt`.

### Queues and schedules (`vercel.json`)

- `vercel.json:11-52` binds four `queue/v2beta` topics in region `sin1` (`vercel.json:4`):
  - `foa-outbox` → `src/app/api/queues/outbox/route.ts` (default outbox, `maxConcurrency: 4`)
  - `foa-scan` → `src/app/api/queues/scan/route.ts` (`files.scan_file`, `maxConcurrency: 2`)
  - `foa-media` → `src/app/api/queues/media/route.ts` (`files.process_image`, `files.process_video`, `files.process_pdf`, `certificate.render`, `certificates.build_archive`, `certificates.sweep_output`, `stamping.render`; `maxConcurrency: 2` — see `src/server/outbox/queues.ts:19-30`)
  - `foa-nightly` → `src/app/api/queues/nightly/route.ts` (`maxConcurrency: 1`)
- `vercel.json:53-60` schedules `nightly-repair` daily at `30 3 * * *` (`03:30 Asia/Kolkata`) onto `foa-nightly`, which calls `runNightly()` (`src/server/outbox/nightly.ts:45-108`) to enqueue maintenance steps and wake all queues.

### Off-site backup (R2 → B2, B2)

- Controlled by `OFFSITE_COPY_ENABLED` (default `false`; `src/server/modules/offsite-copy/config.ts:223-236`, `src/server/outbox/nightly.ts:54-56`).
- When set to `"true"` in production, `runNightly` schedules `nightly.offsite_copy`. If any required R2/B2 variable (`OFFSITE_SOURCE_BUCKETS`, `R2_ACCOUNT_ID`, `OFFSITE_R2_*`, `B2_*`) is missing or invalid, the handler fails loudly with `OffsiteCopyNotConfiguredError` and reports to Sentry (`src/server/modules/offsite-copy/schedule.ts`).
- Restore drill command: `pnpm offsite:restore` (`scripts/offsite-restore.ts`, using operator-entered `OFFSITE_RESTORE_R2_*`).

### Content-Security-Policy (B5) and violation reports

- Configured in `src/lib/csp.ts:159-224` and `src/env.schema.ts:411-416`.
- Production defaults to `CSP_MODE=report-only`, sending `Content-Security-Policy-Report-Only` with `frame-ancestors 'none'` (`src/lib/csp.ts:218`).
- Setting `CSP_MODE=enforce` at **both build time and runtime** switches to `Content-Security-Policy` and adds `upgrade-insecure-requests` (`src/lib/csp.ts:219-220`).
- **Where CSP violation reports go:** Browsers POST `report-uri` / `report-to` reports to `POST /api/csp-report` (`src/app/api/csp-report/route.ts:86-114`). Each violation is rate-budgeted (100/min per instance, `:55-59`), scrubbed to allowlisted directive/kind categories only (no URLs, IPs, or personal data), and emitted as a JSON `console.warn` line with `{"event":"csp.violation",...}` (`:98-111`) into Vercel Runtime Logs (and forwarded into the `infra/log-archive/` drain). Nothing is written to Postgres.

### Database backups and restore drill (Neon)

- Production runs on one Neon Postgres project in Singapore with isolated roles (`foa_app`, `foa_worker`, `foa_migrator`; `src/server/db/bootstrap/roles.sql`, `scripts/db-bootstrap.ts`).
- Verify Neon Point-in-Time Restore (PITR) retention covers FoA's recovery target (at least 7–30 days on the Neon plan).
- **Pre-launch restore drill:** Create a temporary Neon branch from a recent point in time, run `DIRECT_URL=<temp-branch-migrator-url> pnpm db:check-migration-ledger` (`scripts/check-migration-ledger.ts`) and `pnpm db:verify` (`scripts/db-verify.ts`), confirm expected row counts and role grants, then delete the temporary branch.

---

## 4. What the client must provide (and where each item goes)

| Deliverable from FoA / Counsel                                                                       | Exact destination in the app / DB / DNS                                                                                                                                                                                                                                                                                                                                                                                                                    | Code reference                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Legal sign-off** on all 5 pages (`privacy`, `terms`, `safeguarding`, `childProtection`, `refunds`) | Edit & publish CMS documents `legal_privacy`, `legal_terms`, `legal_safeguarding`, `legal_child_protection` at `/admin/cms`, then record counsel's written approval reference for each of the 5 pages via `/admin/cms` (`recordLegalReview` → `legal_review` table).                                                                                                                                                                                       | `src/server/modules/cms/domain/legal-review.ts:8-14`, `src/server/modules/cms/legal-review.ts:238-276`, `src/app/(staff)/admin/cms/page.tsx`                  |
| **Pinned consent documents** for contests (`competition_terms`, `privacy_notice`, `participation`)   | Create/publish versions at `/admin/consent-documents` and attach them to every competition before publishing. Publishing refuses if any of the 3 is missing.                                                                                                                                                                                                                                                                                               | `src/server/modules/competitions/domain/publish-rules.ts:20-24`, `src/app/(staff)/admin/consent-documents/page.tsx`                                           |
| **Organisation details & certificate signatory**                                                     | 1. Publish `site_facts` at `/admin/cms/site_facts` with `email`, `phone`, `address`, `socials`, `grievanceOfficer` (`name`, `email`), and `certificateSignatory` (`name`, `title`).<br>2. Set tax/registration settings at `/admin/settings` (super admin + step-up): `org.legalName`, `org.registrationType`, `org.registrationNumber`, `org.pan`.                                                                                                        | `src/server/modules/cms/kinds/facts.ts:37-55`, `src/server/modules/cms/domain/org-facts.ts:52-57,118-132`, `src/server/modules/settings/catalogue.ts:122-125` |
| **Originals receiving address** (for contests requiring physical artwork)                            | Set `org.foaFacilityAddress` at `/admin/settings` (`setting` table).                                                                                                                                                                                                                                                                                                                                                                                       | `src/server/modules/settings/catalogue.ts:328`                                                                                                                |
| **Entry fee per contest** (`0` = free)                                                               | Set a `competition_fee` row (`amount_minor` in paise, `INR`) for every offered route (`individual` / `institution`) on each competition edit screen before publishing.                                                                                                                                                                                                                                                                                     | `src/server/db/schema/competition-terms.ts:59-83`, `src/server/modules/competitions/domain/fees.ts:26-39`                                                     |
| **SMS DLT template IDs** (required before enabling SMS)                                              | 1. Register and store `dlt_template_id` at `/admin/templates` on all 8 SMS rows in `message_template`: `announcements.announcement`, `artwork.received`, `artwork.requested`, `consent.withdrawal_receipt`, `identity.welcome`, `reminders.artwork_dispatch_due`, `reminders.entry_submission_due`, `reminders.school_round_shortlist_due`.<br>2. Set `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, and `MSG91_COORDINATOR_INVITATION_TEMPLATE_ID` in Vercel. | `src/server/db/schema/notifications.ts:75`, `src/env.schema.ts:104-111`, `src/app/(staff)/admin/templates/page.tsx`                                           |
| **Resend email domain DNS records**                                                                  | Add and verify on FoA's sending domain: `TXT resend._domainkey.<domain>` (DKIM `p=...`), `MX send.<domain>` (`*.amazonses.com`), `TXT send.<domain>` (`v=spf1 ... include:amazonses.com ...`), and `TXT _dmarc.<domain>` (`v=DMARC1...`). Verify with `tsx scripts/open-donations-check-cli.ts resend-dns <domain>`.                                                                                                                                       | `scripts/open-donations-checks.ts:216-247`, `src/server/ports/email-sender-for.ts:18-19`                                                                      |

---

## 5. Launch switches in activation order

Activate in the exact sequence below. **Do not skip prerequisites.**

| Step                                            | Switch / File / Setting                                                                                                                                                                         | What it opens                                                                                                                                     | Prerequisites (must be true first)                                                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Email scope & Resend**                     | `RESEND_API_KEY`, `RESEND_REPLY_TO`, optional `RESEND_FROM`, and `RESEND_EMAIL_SCOPE=contests` on Vercel (build + runtime; `src/server/ports/email-sender-for.ts:99-172`)                       | Contest-flow, guardian, judging, consent, withdrawal, results, certificate, and ops emails via Resend (see scopes below)                          | Resend domain DNS verified (DKIM/SPF/MX/DMARC); `RESEND_API_KEY` + `RESEND_REPLY_TO` set (plus `RESEND_FROM` if switching domains); WorkOS pointed at same verified domain                                     |
| **2. Core upload scanning & image derivatives** | `FILE_PROCESSING=scan`, then `FILE_PROCESSING=scan,images` on Vercel (`.env.example:185`, `src/env.schema.ts:381-390`)                                                                          | Private R2 uploads + ClamAV scanning (`uploads`), then Sharp image derivatives (`pictures`)                                                       | R2 bucket + CORS + `R2_WEB_*`/`R2_WORKER_*`/`R2_MEDIA_*` set; `SANDBOX_REGION` + `SANDBOX_CLAMAV_SNAPSHOT_ID` verified; `SANDBOX_CLAMAV_AUTO_REFRESH=true` enabled; `SANDBOX_CERTIFICATE_SNAPSHOT_ID` verified |
| **3. Extended file capabilities (staged)**      | `fileCapabilities()` in `src/server/modules/files/domain/capabilities.ts:54-65` (code deploy, one step at a time):<br>3a. `stamping`<br>3b. `video` & `essay_pdf`<br>3c. `consent_uploads`      | 3a. Certificate share images & gallery stamps (`stamping.render`)<br>3b. Videography contests + PDF essay uploads<br>3c. Paper consent-form scans | Step 2 healthy in production; media worker tested for each capability; `stamping` handler verified on `foa-media` (`src/server/outbox/vercel-worker.ts:169-170`)                                               |
| **4. School minor route**                       | `children.schoolConsentEnabled = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:94`)                                                                                       | Schools enrolling students under school-verified consent                                                                                          | Legal sign-off recorded (`legal_review`), `site_facts` complete, contest created with pinned consent docs & fees, Step 1–2 live                                                                                |
| **5. Individual minor route**                   | `children.individualEnabled = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:93`)                                                                                          | Guardians registering minors / 13–17 teen solo entrants                                                                                           | Same as Step 4 + Step 1 live (`RESEND_EMAIL_SCOPE=contests` or `all` with valid Resend credentials, so `emailSenderReady` is `true`)                                                                           |
| **6. Public sign-up**                           | `auth.signupMode = "open"` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:90`)                                                                                                   | Self-service account creation (instead of `"listed"` allowlist)                                                                                   | WorkOS production credentials verified; smoke test (Section 6) passed while still `"listed"`                                                                                                                   |
| **7. SMS (optional, after DLT)**                | `sms.enabled = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:97`)                                                                                                         | SMS notifications & phone OTP / coordinator SMS invites                                                                                           | MSG91 DLT registration approved; `MSG91_*` env vars set; all 8 SMS templates have `dlt_template_id` in `/admin/templates`                                                                                      |
| **8. `/contact` form**                          | Remove production closure in `src/app/(public)/contact/page.tsx:259-264` and `src/server/modules/contact/submit.ts:86` (code deploy) + set `RESEND_EMAIL_SCOPE=all` on Vercel (build + runtime) | Public contact form submissions                                                                                                                   | Staff inbox monitoring active; `RESEND_EMAIL_SCOPE=all` active so `contact.acknowledgement` and `contact.new_message` deliver                                                                                  |
| **9. Post-contest invitations**                 | `invitations.enabled = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:236`)                                                                                                | Post-contest community & future-contest invitation emails                                                                                         | First contest results published; `competition_invitations.invitation` email active                                                                                                                             |
| **10. Volunteer applications**                  | `volunteers.applicationsOpen = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:241`)                                                                                        | Public volunteer application flow                                                                                                                 | Safeguarding lead + counsel sign-off; police-check SOP in place; `volunteer.*` email templates active                                                                                                          |
| **11. Post-contest surveys**                    | `surveys.enabled = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:235`)                                                                                                    | Post-contest feedback surveys                                                                                                                     | `surveys.invitation` email active                                                                                                                                                                              |
| **12. Privacy erasure execution**               | `privacy.erasureEnabled = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:220`)                                                                                             | Executing (not just previewing) DPDP erasure requests                                                                                             | Counsel sign-off on erasure retention rules (`privacy.erasureKeepsPayerAccount`, `privacy.erasureDueDays`)                                                                                                     |
| **13. Automated retention sweeps**              | `retention.enforce = true` (`/admin/settings`, `src/server/modules/settings/catalogue.ts:342`)                                                                                                  | Nightly deletion/anonymisation of expired records (instead of dry-run counts)                                                                     | Counsel sign-off on all `retention.*` periods (`src/server/modules/privacy/domain/periods.ts`) and 7+ days of clean dry-run audit logs                                                                         |
| **14. CSP enforcement**                         | `CSP_MODE=enforce` on Vercel build + runtime (`.env.example:40`, `src/lib/csp.ts:169-178`)                                                                                                      | Enforced `Content-Security-Policy` with `frame-ancestors 'none'` and `upgrade-insecure-requests`                                                  | 7+ days of clean `csp.violation` logs from `/api/csp-report` across all public and signed-in flows                                                                                                             |

**Keep OFF for the contest pilot (do NOT flip during contest launch):**

- `auctions.enabled = false` (`src/server/modules/settings/catalogue.ts:288`)
- `donations.enabled = false` and `donations.recurringEnabled = false` (`src/server/modules/settings/catalogue.ts:131-132`) — when FoA later opens donations separately, follow `pnpm owner:open-donations`.
- `clubs.enabled = false` (`:228`), `safeguarding.reportFormApproved = false` (`:162`), `ledger.accountantExport = false` (`:192`).

### Production email scopes (`RESEND_EMAIL_SCOPE`)

Every application email caller passes an explicit non-empty `templateKey` (verified by `src/server/ports/email-template-key-audit.test.ts`), and `emailSenderFor()` (`src/server/ports/email-sender-for.ts:246-274`) gates production delivery by `RESEND_EMAIL_SCOPE` (always refusing missing/empty `templateKey` even under `all`). Set `RESEND_EMAIL_SCOPE` for **both build and runtime** on Vercel so prerendered static shells (such as `/guardian-withdrawal`) stay in sync with runtime.

- **`donations` (default when unset):** `PRODUCTION_EMAIL_TEMPLATES` (`src/server/ports/email-sender-for.ts:70-75`) — `donation.thank_you`, `donation.receipt_link`, `donation.refunded`, `donation.foreign_refunded`. `emailSenderReady` stays `false` for contest/guardian flows.
- **`contests` (Step 1 — contest launch):** `CONTEST_EMAIL_TEMPLATES` (`src/server/ports/email-sender-for.ts:99-172`) — all `donations` templates plus:
  - **Accounts & schools:** `identity.welcome`, `institution.verified`, `institution.rejected`, `institution.suspended`, `institution.reinstated`
  - **Registrations & cancellations:** `registration.confirmed`, `registration.confirmed_self`, `registration.confirmed_guardian`, `registration.competition_cancelled`, `registration.competition_cancelled_self`, `institution_registration.competition_cancelled`
  - **Payments & refunds (paid contests):** `payment.receipt`, `payment.receipt_individual`, `refund.processed`, `refund.failed`
  - **Announcements & reminders:** `announcements.announcement`, `reminders.entry_submission_due`, `reminders.school_round_shortlist_due`, `reminders.artwork_dispatch_due`
  - **Entries, school round & verification:** `entry.received`, `entry.received.guardian`, `entry.received.family`, `entry.file_rejected`, `entry.file_rejected.guardian`, `entry.processing_failed`, `entry.processing_failed.guardian`, `entry.foa_verified`, `entry.sent_back`, `entry.school_shortlisted.family`, `entry.not_shortlisted.family`, `registration.not_shortlisted.family`, `school_round.overdue`
  - **Judging & originals:** `judging.entry_advanced_self`, `judging.entry_advanced_guardian`, `judging.entry_advanced_family`, `judging.school_entries_advanced`, `artwork.requested`, `artwork.received`
  - **Results & certificates:** `results.prize`, `results.published_self`, `results.published_guardian`, `results.published_family`, `results.published_institution`, `certificates.ready`, `certificates.school_ready`, `certificates.family_ready`, `certificate.reissued`
  - **Consent, safeguarding, privacy & ops:** `guardian_consent_link`, `consent.withdrawal_receipt`, `consent_form_reviewed`, `competition.transition_blocked`, `gallery.report_alert`, `gallery.purge_failed`, `gallery.purge_overdue`, `safeguarding.report_alert`, `privacy_request.new`, `privacy_request.received`, `privacy_request.completed`, `privacy_request.rejected`, `privacy_request.erased`, `privacy_request.overdue_digest`
  - **Direct (non-DB / i18n) contest, guardian, judging & consent callers (`DIRECT_CONTEST_EMAIL_TEMPLATES`, `:81-91`):** `registration.principal_notice`, `registration.coordinator_notice`, `institution.coordinator_invitation`, `judging.invitation`, `guardian.verification_code`, `guardian.guardian_request`, `guardian.teen_invitation`, `guardian_withdrawal.verification_code`, `consent_link.verification_code`
- **`all` (Steps 8–11 & breach notices):** permits every caller with a non-empty `templateKey`, opening `contact.acknowledgement`, `contact.new_message`, `breach.authority_notice`, `breach.principal_notice`, `competition_invitations.invitation`, `surveys.invitation`, `volunteer.application_received`, `volunteer.application_to_review`, `volunteer.application_approved`, `volunteer.application_declined`, `volunteer.guardian_approval_request`, `volunteer.hours_approved`, `volunteer.hours_rejected`, and `volunteer.task_assigned`.

---

## 6. Manual production smoke test (and cleanup)

Run this **while `auth.signupMode` is still `"listed"`** using controlled `@example.com` / internal test email addresses (never real children's data). This mirrors the automated C1 school-route journey (`src/server/journeys/c1-school-route.test.ts`):

1. **Allowlist test accounts:** Add a test school coordinator email and a second staff approver email to the signup allowlist (`/admin/settings` / allowlist).
2. **Create & publish a free smoke-test contest:** As Competition Manager at `/admin/competitions`, create a school contest named `"Internal Smoke Test — Do Not Enter"` (fee `₹0`, originals `none`, short key-date windows, pinned `competition_terms`, `privacy_notice`, and `participation` documents, published rubric), and publish it. Confirm it appears on `/` and `/competitions`.
3. **Register & verify a test school:** Sign in as the test coordinator, submit school sign-up for `"Test Academy (Smoke)"`, and verify the school as Staff Admin at `/admin/institutions`.
4. **Register school & enrol 2 fake students:** As coordinator, register the school for the smoke-test contest, confirm the free registration, and enrol 2 fake students (with `children.schoolConsentEnabled = true`).
5. **Upload & scan entries:** Upload 2 benign test images (e.g., solid PNGs). Verify `foa-scan` marks both `clean` and `foa-media` produces WebP derivatives without errors.
6. **School round:** As coordinator, rank both entries, shortlist 1, certify conduct and judging, and finalise the school round.
7. **FoA verification & judging:** As FoA verifier, verify the shortlisted entry. Create a FoA judging round, assign a judge, score, lock the round, and set a winner outcome.
8. **Two-person results release & certificates:** Have Staff Member A prepare the results release and Staff Member B approve and publish it. Verify `/competitions/<slug>/results` renders display name only (no DOB, phone, address, or full legal name), certificate PDF renders on `foa-media`, `/verify/<number>` validates the certificate QR link, and `/institution/certificates` downloads the PDF.
9. **Gallery & consent withdrawal check:** Curate the consented entry into `/gallery`, confirm display name only, then withdraw `participation` consent and verify it disappears from `/gallery` within the purge window.
10. **Clean up test data afterwards:**
    - Unpublish/remove any curated smoke-test gallery item.
    - Cancel or archive the smoke-test competition so it no longer shows on `/` or `/competitions` (note: once `results_published`, a competition cannot be cancelled through the status machine — either hide/archive the test school and revoke test certificates or run the smoke test on a dedicated pre-launch staging/rehearsal cycle, or remove smoke-test rows via a documented one-off `foa_migrator` cleanup SQL script if run in production before real users exist, keeping audit integrity intact).
    - Suspend the test institution at `/admin/institutions` and remove the temporary test emails from the signup allowlist and staff roles.
    - Confirm `/`, `/competitions`, and `/gallery` show zero smoke-test entries before flipping `auth.signupMode = "open"`.

---

## 7. Rollback

Every launch switch can be reversed independently without data loss:

| Control                                                                                                                                                                                                                                        | How to roll back immediately                                                                                                             | Effect                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Runtime settings** (`auth.signupMode`, `children.schoolConsentEnabled`, `children.individualEnabled`, `sms.enabled`, `invitations.enabled`, `volunteers.applicationsOpen`, `surveys.enabled`, `privacy.erasureEnabled`, `retention.enforce`) | Flip back to default (`"listed"` / `false`) in `/admin/settings` (super admin + 2FA step-up). Takes effect immediately with no redeploy. | Immediately closes the gated flow; existing records remain intact.                              |
| **Upload processing (`FILE_PROCESSING`)**                                                                                                                                                                                                      | Set `FILE_PROCESSING=""` (or `scan` only) in Vercel Production env vars and redeploy.                                                    | Stops new uploads (or image processing) cleanly; pending jobs remain safely queued.             |
| **CSP (`CSP_MODE`)**                                                                                                                                                                                                                           | Set `CSP_MODE=report-only` in Vercel Production env vars (build + runtime) and redeploy.                                                 | Restores `Content-Security-Policy-Report-Only` without blocking scripts/assets.                 |
| **Off-site backup (`OFFSITE_COPY_ENABLED`)**                                                                                                                                                                                                   | Set `OFFSITE_COPY_ENABLED=false` in Vercel Production env vars and redeploy.                                                             | Stops scheduling `nightly.offsite_copy`.                                                        |
| **ClamAV auto-refresh (`SANDBOX_CLAMAV_AUTO_REFRESH`)**                                                                                                                                                                                        | Set `SANDBOX_CLAMAV_AUTO_REFRESH=false` in Vercel Production env vars and redeploy (keep a valid `SANDBOX_CLAMAV_SNAPSHOT_ID` fallback). | Stops scheduling `nightly.clamav_refresh`.                                                      |
| **Email scope & sender (`RESEND_EMAIL_SCOPE`, `RESEND_FROM`)**                                                                                                                                                                                 | Set `RESEND_EMAIL_SCOPE=donations` (or unset) and/or revert `RESEND_FROM` in Vercel Production env vars (build + runtime) and redeploy.  | Restores fail-closed donation-only email gate (`emailSenderReady=false`) without a code deploy. |
| **Code-gated switches** (`fileCapabilities()`, `/contact`)                                                                                                                                                                                     | Revert the activating PR on `main` and let Vercel redeploy (or roll back to the previous Vercel Production deployment).                  | Restores previous closed state immediately.                                                     |

---

## 8. Decisions the client still has to make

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

---

## 9. Left for later

Not completed in this launch-readiness run (deferred for post-pilot phases or client decisions):

- Auctions, donations (separate activation via `pnpm owner:open-donations`), adoption, clubs, events, ambassadors, CMS-editable marketing pages, social posting
- The auction-income label on `/transparency`
- Blog images in production (`<R2_BUCKET>-public` + `PUBLIC_ASSET_BASE_URL`)
- Per-winner prize tracking
- A judges' "suitable for auction" flag
- Separate national and global certificates
- Video and essays in the public gallery
- Stripping location data (EXIF/GPS) from private uploads (derivatives strip metadata; raw originals stay private)
- A guardian phone number for 13–17-year-olds
- Participant IDs for school students
- Per-entry declarations
- A minimum scan resolution check
- A separate submissions-open date
- Blocked tasks in `docs/specs/launch-readiness.md`: none (`0` blocked tasks)
