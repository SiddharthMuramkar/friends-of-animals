# Log archive

The planned non-AWS archive (#453) keeps production’s technical logs for 365 days, as the privacy policy promises. The standalone receiver runs outside the drained Vercel project. It verifies signed HTTPS deliveries, sanitizes each entry, compresses and encrypts the batch, then waits for a private object write before responding. Sentry remains separate. The receiver never connects to Postgres.

## Owner approval and isolated verification

1. Confirm the managed receiver host, private object provider, actual processing and storage locations, and costs. Evaluate Mumbai/India first. Counsel must review residency, cross-border processing, required log sources, privileged access, retention, and legal holds (#299, #392). Use synthetic data only until approved.
2. Put the receiver behind the approved host’s HTTPS ingress. Keep the plain Node listener unavailable outside that ingress. Deploy it separately from the Vercel project being drained so receiver logs cannot feed the drain.
3. Create a private bucket with encrypted storage, expiry after exactly 365 days and a verified procedure to preserve held objects without weakening expiry for ordinary logs. Restrict the writer to conditional create under the archive prefix. Give the authorized reader a separate credential with only the necessary read/list permissions. Verify anonymous access, writer reads and deletes, and writes outside the prefix are denied. Confirm the provider supports path-style S3-compatible conditional writes. These storage policies are provider settings and must be verified before activation.
4. Configure the standalone bundle with secrets from the host’s secret manager. Build with `pnpm log-archive:build`, then run `node infra/log-archive/dist/receiver.cjs` on Node 24 or newer. The bundle includes the route templates derived from `src/app`. Rebuild it when those routes change.

| Variable                                                 | Purpose                                                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `DRAIN_SECRET`                                           | A distinct signed-drain secret, at least 32 bytes                                  |
| `VERCEL_PROJECT_ID`                                      | Exact project allowed to send logs                                                 |
| `ARCHIVE_OBJECT_ENDPOINT`                                | Approved non-Amazon HTTPS storage origin                                           |
| `ARCHIVE_OBJECT_REGION`                                  | Provider’s signing region (may be `auto`; verify actual residency separately)      |
| `ARCHIVE_OBJECT_ACCESS_KEY`, `ARCHIVE_OBJECT_SECRET_KEY` | Scoped writer credential                                                           |
| `ARCHIVE_BUCKET`, `ARCHIVE_PREFIX`                       | Private destination bucket and write prefix ending in `/`, for example `vercel/`   |
| `ARCHIVE_ENCRYPTION_KEY`                                 | Random 32-byte hex AES-GCM key from the secret manager                             |
| `ARCHIVE_RETAIN_CLIENT_IP`                               | Defaults to false; set to true only after counsel approves retention of client IPs |
| `PORT`                                                   | Listener port, default 8080                                                        |

Use distinct secrets and data stores for isolated verification. Keep old encryption keys recoverable for the lifetime of their objects and holds, and record rotation dates privately. The receiver encrypts the sanitized gzip itself. It authenticates the object key with each batch.

5. Supply the isolated receiver’s `LOG_ARCHIVE_DRAIN_SECRET` and synthetic `VERCEL_PROJECT_ID` through the local secret manager. Run `pnpm log-archive:check https://<isolated-receiver>/`. Check all four results and retrieve the single encrypted test object through the reader credential. Verify the marker is present after decryption, while the synthetic token, query and referrer are absent. Confirm storage rejects reuse of the same object key. Inspect actual region, retention/hold behavior, private access and independent alerts.
6. Only after owner and legal approvals, separately configure a Vercel **Logs** drain for the exact project and **Production** only. Select the approved sources, HTTPS custom endpoint, log JSON or NDJSON, and the dedicated signature secret. The receiver rejects explicit non-production entries. Vercel’s environment field can be absent, so the production-only filter and a dedicated project-scoped secret are required. Keep the old log store until cutover verification and preservation are complete (#323).

## Restricted retrieval

Download a ciphertext object with the reader credential. On an access-controlled workstation, supply the matching encryption key through the secret manager and run:

```sh
pnpm log-archive:decrypt '<exact object key>' './batch.ndjson.gz.enc' './batch.ndjson.gz'
```

The decrypt command authenticates the full object key, then creates a new owner-only output file without overwriting an existing file. Review the output privately and remove temporary copies when finished. Record only synthetic results and redacted evidence in GitHub.

## Data and failure signals

- Allowlisted timestamps, identifiers, status and operational summaries are retained. Paths resolve to known route templates. The receiver drops raw free text, query strings, tokens, unknown routes, referrers, bodies and unapproved client IPs. Do not emit them at the source, where they might reach the provider before sanitization.
- Configure independent alerts for failed writes, repeated HTTP refusals, crashes and absence of successful `log-archive: stored` events. Receiver logs carry only fixed outcomes. Check coverage and costs against the actual monitoring, receiver and object providers.
- Vercel transport is best effort. Refused or failed writes get non-2xx responses. Validate retry and loss behavior without assuming a replay window. Scope review must consider log sources outside the drain, including database and provider operations.
- Keep the VPS’s existing logs and any legal holds independent until preservation has been confirmed. The historical AWS implementation and its estimates are recorded in #320 and Git history.
