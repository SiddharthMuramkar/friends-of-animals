# Media: deferred production, local testing and future activation (#309, #318)

The hosting cutover is **not** approval to turn on uploads or certificate rendering.
Production has no active R2 storage, Scan, media processor or PDF renderer. The
app refuses uploads and signed downloads while `FILE_PROCESSING` is empty, even
with R2 credentials. Public asset URLs stay unset. The default Worker never claims Scan or
media Deliveries. The media worker (#349) uses `/api/queues/scan` and
`/api/queues/media` to claim only work whose processing is set up. Its own
storage key allows Institution certificate ZIP work. Scan needs the explicit `scan` switch and image
Derivatives also need the `images` switch and the bundled image processor.
HEIC decoding and all resizes share one 30-second subprocess deadline. The
consumer stops the subprocess before retrying a timeout, without publishing
partial images. The managed Scan requires an approved signatures snapshot and
verified region, in addition to the media key. PDF generation requires a separate
approved certificate snapshot. When processing is disabled, a commit or nightly repair can publish one wake for deferred work. The consumer acknowledges it without opening the
database or scheduling a retry. Logical Certificate issuance, audit and validity
are separate from PDF generation: pending Certificates are not downloadable or
shareable, and their archive is not ready. Do not set `R2_*` (`R2_WEB_*`, `R2_WORKER_*`, `R2_MEDIA_*`),
`FILE_PROCESSING`, `PUBLIC_ASSET_BASE_URL`, `SANDBOX_REGION`, `SANDBOX_CLAMAV_SNAPSHOT_ID`,
`SANDBOX_CERTIFICATE_SNAPSHOT_ID`, `CLAMD_HOST`, `GOTENBERG_URL`, `OFFSITE_*` or `B2_*` in
production. Neither the essay PDF backfill nor the Off-site copy is scheduled.

For the pilot, use the [owner rehearsal and activation runbook](pilot-rehearsal.md).
The broader media checklist below covers retained capabilities beyond the pilot.

## Local testing (synthetic data only)

No VPS, live R2, paid service, or production database is needed. Node 26 and
`pnpm install` are enough for sharp/HEIC, the image process, our ports' fake
contracts and the Seam 1 use cases. The `pnpm test:media` suite also needs
`ffmpeg`, `ffprobe` and Poppler (`pdftoppm`, `pdfinfo`, `pdftotext`, `pdfimages`)
on PATH. On macOS `brew install ffmpeg poppler`; on Debian/Ubuntu install
`ffmpeg poppler-utils`. `FFMPEG` and `FFPROBE` may override those binary names;
`FOA_MEDIA_TMPDIR` selects scratch space for video tests. No old worker image is
needed. On the owner's laptop serialize heavy commands:

```sh
lockf -k /tmp/heavy.lock pnpm test src/server/modules/files src/server/modules/certificates src/server/modules/stamping src/server/modules/offsite-copy src/server/ports src/worker
lockf -k /tmp/heavy.lock pnpm test:media
```

Use the local development database and the disk store (`APP_ENV=local`, no
`R2_*`), never a child's or a real production file. A local drain calls the
EICAR-only **test** scanner when no `CLAMD_HOST` or R2 is configured; that is
not a security scanner and must never pass real uploads. A local-only media
worker with `CLAMD_HOST` can use a separately installed ClamAV instead. The
Scan and media queues may run on the disk store via `WORKER_QUEUE=media pnpm worker:dev`
(with the same local DB, local app URL and local OS user as the app), using
sharp/HEIC and the binaries listed above. Use `/api/preview/drain` for the
ordinary local drain (default and Scan queues), or a local clamd for the local
media worker.
To exercise actual Certificate rendering locally, supply an isolated local
Gotenberg with the required fonts via `GOTENBERG_URL` and no external access;
this is optional for tests and is not a deployment instruction. Certificate
and archive workflows remain covered by in-memory fake ports and synthetic
fixtures. None of these local tools enables production media.

## Private R2 rehearsal (#415, #431)

1. In the approved Cloudflare account, use a private Standard bucket dedicated
   to the rehearsal. Keep R2's public development URL and public custom
   domains disabled. Upload invented data only. Set the bucket's CORS policy
   to the exact isolated rehearsal origin, allowing `PUT`, `GET` and the
   `Content-Type` header. For a local check use the exact loopback origin.
   For the hosted rehearsal use its verified HTTPS origin. Leave wildcard
   origins out. Use distinct, expiring **Object Read & Write** tokens scoped
   to the rehearsal bucket for the website, Worker and media consumer.
2. Share `R2_ACCOUNT_ID` and `R2_BUCKET` in the isolated setup. Keep each
   token in its own runtime pair: `R2_WEB_ACCESS_KEY_ID` and
   `R2_WEB_SECRET_ACCESS_KEY`, `R2_WORKER_ACCESS_KEY_ID` and
   `R2_WORKER_SECRET_ACCESS_KEY`, or `R2_MEDIA_ACCESS_KEY_ID` and
   `R2_MEDIA_SECRET_ACCESS_KEY`. Attach the scoped pairs to the protected
   hosted rehearsal only after its media wiring and approval are ready. The Next build and runtime both
   need the same non-secret `R2_ACCOUNT_ID` and optional `R2_JURISDICTION` for
   CSP. Region hints such as APAC leave `R2_JURISDICTION` unset. For a bucket
   restricted to a Cloudflare jurisdiction, set it to `eu`, `us` or `fedramp`
   to use the corresponding S3 hostname. Cloudflare location hints are
   best effort. Obtain legal approval for production residency before choosing
   its bucket location. A bucket's jurisdiction is fixed at creation.
3. With the rehearsal variables loaded privately on the owner's machine, run
   the real object storage contract with the `R2_MEDIA_*` pair. It uses a fresh prefix per run and removes
   its objects on completion.

   ```sh
   lockf -k /tmp/heavy.lock pnpm test:live src/server/ports/storage-r2.live.test.ts
   ```

4. Upload and download one synthetic image from the isolated local app.
   Confirm the `PUT` preflight and subsequent signed download succeed.
   Repeat the preflight with a deliberately unlisted `Origin` and confirm
   no allow-origin response for it. Request the same object without its
   signature and confirm R2 denies access. Repeat these checks from the actual
   protected deployment origin after hosted media is wired. Local results
   alone do not verify hosted CORS or readiness. Keep signed URLs out of logs
   and issue comments. Record pass/fail, date and deployment only.
5. Keep the bucket for the #433 rehearsal. Afterwards, remove the rehearsal
   secrets, revoke its tokens and remove the isolated bucket and synthetic
   deployment. Verify production storage and access settings separately.

[Cloudflare bucket locations](https://developers.cloudflare.com/r2/reference/data-location/),
[R2 authentication](https://developers.cloudflare.com/r2/api/tokens/) and
[R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/).

## Managed ClamAV rehearsal (#354)

Use `refreshClamavSignatures` with `vercelSignaturesBuilder` in an approved
isolated environment to prepare a candidate. Each refresh creates a separate
Sandbox, optionally from the last approved immutable snapshot. Only the ClamAV
and Ubuntu mirrors are reachable. The refresh uses no uploads, service
credentials or database. It runs `freshclam`, checks the daily signature age,
and proves EICAR detection and a clean self-test before saving a snapshot.
Execution and cleanup are bounded. A failed refresh never changes the runtime
snapshot ID.

Pass the verified ID in `SANDBOX_CLAMAV_SNAPSHOT_ID` with the approved
`SANDBOX_REGION` (`sin1` or `bom1`) only to the isolated media worker.
Scans use a new offline Sandbox in that exact region and receive only input
bytes under a fixed scratch name, up to 25 MiB. The scanner checks daily
freshness and loads official signatures. Stale, missing or invalid signatures,
unreadable output, scan limits, Sandbox failures and unsuccessful cleanup fail
closed.

Test a clean image and harmless EICAR through the real isolated private queue.
Record timing and cost, clean progression to derivatives, the quarantine audit
and stale/missing snapshot refusal with a redacted alert. Verify cleanup,
including any candidate snapshots. Keep hosted uploads and production
credentials off until these checks, the R2 rehearsal and owner approval pass.
Refresh and approved snapshot selection are explicit. No scheduled refresh is
activated by this change.

## Certificate PDF rehearsal (#358)

1. Build the reviewed `infra/certificate-sandbox/Dockerfile` for `linux/amd64`
   in the approved build environment. It pins Gotenberg Chromium and verifies
   the bundled Noto Sans and Noto Sans Devanagari fonts. Create an immutable
   binaries-only Vercel Sandbox snapshot from that image in the approved
   `SANDBOX_REGION`. The build and snapshot contain no keys or fixture data.
2. On the isolated media consumer, set `SANDBOX_CERTIFICATE_SNAPSHOT_ID` to
   the reviewed snapshot ID. Use the dedicated rehearsal R2 token. The runner
   passes self-contained HTML to Gotenberg offline. The worker writes the
   bounded PDF to private R2. The media consumer builds ZIPs directly from
   ready PDFs.
3. Publish a synthetic certificate signatory name and title in Site Facts.
   Confirm the QR resolves to the configured HTTPS verification origin and
   that the typed Devanagari name is legible. Repeat with the signatory
   unpublished and with a temporary verification URL. The delivery stays
   pending without spending render attempts. Configured processing rechecks
   readiness within six hours. When processing is unset, a normal queue wake
   or the nightly repair resumes it after configuration. Staff can retry
   failed renders. The delivery records the readiness reason, and
   `/admin/certificates` shows staff missing address, signatory, storage or
   renderer configuration and whether the last render found its snapshot missing.
   Repeat with an expired or deleted snapshot ID: Vercel answers
   `snapshot_not_found`, the render waits without spending attempts and
   Sentry gets a `certificates.snapshot` alert for each render.
4. Record cold/hot render time and cost. Verify offline rendering, scoped PDF
   and school ZIP downloads, retries, correction, revocation and orphan cleanup
   before any production activation. Readiness notices retain one intent per
   release and recipient. Transactional application email remains paused
   under #388.

[Vercel Sandbox](https://vercel.com/docs/sandbox),
[Gotenberg security](https://gotenberg.dev/docs/operate/secure).

## Future media activation checklist

The current pilot plans picture uploads and typed essays only. Video, uploaded
PDF essays and certificate processing are wider media capabilities. Complete
only the applicable checks before enabling each separately approved capability.

- [ ] HR-13: FOA-owned private production R2 bucket and a distinct public
      bucket for approved public post-image derivatives only. Configure scoped
      tokens, expiry, CORS, and delivery authorisation. Preserve immutable final
      object keys, incoming/quarantine separation, purpose/type/size restrictions,
      scan-before-processing, and the existing storage/scan/media/PDF port contracts.
      No unscanned File is marked clean; unavailable scanning/processing fails closed,
      never delivering an unverified derivative or a claimed-but-missing PDF.
- [ ] HR-35/HR-42/HR-43: implement event-triggered media Delivery handling,
      independent of ordinary Worker and visitor work. Use bounded Vercel Node.js
      Functions for sharp/HEIC images, and on-demand Vercel Sandbox for ClamAV
      (start at 4 GiB) and Gotenberg/Chromium + Poppler certificates with
      approved fonts including Noto Sans Devanagari. Build school certificate
      ZIPs in the media consumer per #309. Video, essay PDFs and stamping stay
      deferred for this pilot. Use the approved region.
      No always-on daemon, external file scanner or GitHub Actions app
      worker. No Neon polling. Long sandbox work uses bounded asynchronous runs,
      not a Function waiting indefinitely.
- [ ] Introduce a binaries-only snapshot, with no uploads or personal data
      persisted in it. A sandbox has only the object access required for its one
      job, no general database credentials. Persist only intended results in
      private R2; stop the sandbox on completion or expiry, and clean scratch.
      Never log files, personal data, signed URLs, credentials, or object keys.
- [ ] Rehearse the private ClamAV signature refresh above. Refresh at least
      daily without accessing Neon. Add a private daily mirror only if the
      official mirror rate-limits the refresh. Stale, unavailable or invalid
      signatures fail closed and alert.
- [ ] Keep durable Deliveries and event-triggered Queue wake-ups, including
      scan work now excluded from the on-demand Worker. Use measured per-file
      deadlines, lease durations, bounded retries, deadline handling and idempotent
      writes/claims. Verify duplicate, expired, lost and retried work; prove idle
      media causes no database polling. Do not re-register old timers by default.
- [ ] Synthetic validation matrix: fresh benign and EICAR antivirus verdicts
      (EICAR quarantined, scanner unavailable/stale/invalid never passes); max
      200 MiB, three-minute videos, over-limit rejection; 40-page raster-only
      PDFs and over-limit rejection; upright portrait images, HEIC and EXIF/GPS
      stripping; certificate layout/QR/fonts including Devanagari, ZIP and stamping,
      role/consent/private delivery restrictions. Prove timeout/retry, cleanup,
      object boundaries, repeated delivery and no sensitive logging. Record actual
      cold startup, signature-load, per-handler run time and cost against platform
      limits and configured leases. Check DB returns to idle after work.
- [ ] HR-25: separately agree retention and restore verification for Off-site
      copies (below). HR-30/31/32/33/44: legal, safeguarding, retention, guardian and
      public-credit sign-offs before real data. HR-13/35/42/43, the synthetic
      validation evidence and every required owner approval must pass before
      altering production's fail-closed wiring or setting production credentials.

Decision: [#309](https://github.com/SiddharthMuramkar/friends-of-animals/issues/309).
Provider references: [Vercel Sandbox](https://vercel.com/docs/sandbox),
[Vercel Functions limits](https://vercel.com/docs/functions/limitations),
[ClamAV private mirrors](https://docs.clamav.net/appendix/CvdPrivateMirror.html).

## Off-site copy and restore (retained capability, not activated)

R2 objects are independent from the database recovery history. The existing
Off-site copy module, manifest, S3 adapters and restore CLI remain available
for later rollout. There is no timer today. Agree legal region/retention and
implement an appropriately bounded on-demand scheduled copy before activation;
do not put its old multi-hour execution inside an ordinary Worker Function.

The retained behavior: each changed object is copied to
`<B2_BUCKET>/<source bucket>/<key>` with content type, metadata and source etag;
non-production prefixes are excluded. Single-part copies check Content-MD5;
every write asks for SSE-B2. A removed object remains for the retention window
(default 30 days from first observed absence); an absent source listing while
live copies exist is refused, and unusual bulk deletion warns. Losing the
manifest does not delete unknown copies. The historical run budget is two hours,
with retries resuming missing work. The code remains testable without actual
provider calls. Do not copy personal data until HR-25/30/31/13 are approved.

Future owner config: private B2 bucket, SSE-B2 default encryption, 1–7 day
hidden-version lifecycle, B2 key limited to this bucket with `listFiles`,
`readFiles`, `writeFiles`, `deleteFiles`, and R2 Object Read token limited to the
approved production buckets. Restore gets a separate write-scoped R2 token
held by the operator, never installed as a runtime credential. Required values:

| Variable                                                                   | Purpose                                                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                                                  | `production` for an approved copy; anything else never copies                                      |
| `OFFSITE_SOURCE_BUCKETS`                                                   | Comma-separated source production bucket names                                                     |
| `OFFSITE_RETENTION_DAYS`                                                   | 1–3650 days, default 30                                                                            |
| `R2_ACCOUNT_ID`                                                            | R2 account ID                                                                                      |
| `R2_JURISDICTION`                                                          | Optional jurisdiction shared by the R2 source and restore buckets that use this account's endpoint |
| `OFFSITE_R2_ACCESS_KEY_ID`, `OFFSITE_R2_SECRET_ACCESS_KEY`                 | Read-only source token                                                                             |
| `B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET`                                 | Private B2 destination                                                                             |
| `B2_KEY_ID`, `B2_APPLICATION_KEY`                                          | Destination key                                                                                    |
| `OFFSITE_RESTORE_R2_ACCESS_KEY_ID`, `OFFSITE_RESTORE_R2_SECRET_ACCESS_KEY` | Operator's temporary restore token                                                                 |

`<NAME>_FILE` is supported for these settings. Use a secure CLI environment or
protected secret files, never commit credentials or paste them into issues.

After specific restore approval, use the CLI from a checked-out trusted revision
on the operator's machine (no VPS/container or database needed). Supply the
same B2 and R2 account settings plus the temporary scoped restore token. First
restore to an isolated authorized bucket and compare, not to the live object:

```sh
pnpm offsite:restore --bucket <source-bucket> --key <object-key> --to <isolated-target-bucket>
```

The command verifies the copied etag where applicable and preserves content
type/metadata; it refuses an existing target unless explicitly given
`--overwrite`. Exit 0 restored, 1 refused/failed, 2 bad arguments. Object keys
are sensitive operational locators; keep CLI output private, not in shared logs.
No restored file becomes publicly deliverable without its usual application
state/authorisation checks. The hosting cutover does not run this command.
