# Log archive (#320)

The privacy policy promises that the servers' technical logs (such as the time of a request and an IP address) are kept for 365 days and then deleted (`src/content/legal/privacy.ts`). Vercel keeps logs for one day on Pro, so a **Log drain** sends production logs to FOA's **Log archive**: a small AWS Lambda receiver in Mumbai that writes sanitized batches to a private, encrypted S3 bucket in Mumbai, which deletes each batch 365 days after it was written. Nothing here touches Neon. The archive is not the error tracker (Sentry) and holds no application data.

**This design alone does not establish legal compliance.** [#299](https://github.com/SiddharthMuramkar/friends-of-animals/issues/299) leaves FOA's legal form and the exact CERT-In and cross-border requirements unconfirmed. Before real user data goes live, counsel decides whether the rules apply, which log sources are required (see [Gaps](#gaps)), and how long, where and for whom logs are kept.

```mermaid
flowchart LR
  vercel["Vercel project friends-of-animals<br/>production logs"] -- "Log drain: HTTPS POST,<br/>x-vercel-signature" --> url
  subgraph aws["AWS ap-south-1 (Mumbai)"]
    url["Lambda Function URL"] --> fn["foa-log-archive-receiver<br/>checks signature + project + environment,<br/>sanitizes, writes"]
    fn -- "PutObject vercel/*" --> s3[("S3 foa-log-archive-&lt;account&gt;<br/>private, SSE-S3, expires 365 d")]
    fn -. "own logs, 30 d" .-> cw["CloudWatch Logs"]
    alarms["4 CloudWatch alarms"] --> sns["SNS email to the owner"]
  end
  owner["Owner (ReaderPrincipalArn)"] -- "GetObject" --> s3
```

## Files

| File                 | What it is                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receiver.ts`        | The receiver: method, size, HMAC-SHA1 signature over the raw body (constant-time compare), project and environment check, then one gzipped NDJSON object per batch. Answers 200 only after the write. |
| `sanitize.ts`        | Strictly allowlisted technical fields and recognized error/event summaries.                                                                                                                           |
| `handler.ts`         | The Lambda entry point: Function URL event in, `PutObject` (SSE-S3, `If-None-Match: *`) out.                                                                                                          |
| `route-templates.ts` | Derives the App Router template inventory at build time.                                                                                                                                              |
| `template.json`      | CloudFormation: bucket, bucket policy, receiver role, function, Function URL, log group, SNS topic, alarms. Refuses any region but `ap-south-1`.                                                      |
| `build.ts`           | `pnpm log-archive:build`: esbuild bundle into `dist/index.mjs` and `dist/log-archive.zip` (gitignored).                                                                                               |
| `check.ts`           | `pnpm log-archive:check <url>`: sends synthetic signed, forged and foreign batches to a receiver.                                                                                                     |
| `*.test.ts`          | Vitest (in `pnpm test`): receiver, sanitizer, the handler against a local S3 stand-in, the template's security properties, the package and the check.                                                 |

## What is kept, and what never is

Each archived line is one Vercel log entry ([schema](https://vercel.com/docs/drains/reference/logs)) reduced to:

- **Kept:** `id`, `timestamp`, `deploymentId`, `projectId`, `source`, `level`, `type`, `statusCode`, `requestId`, `invocationId`, `traceId`, `spanId`, `executionRegion`, `environment`, `host` (FOA hosts only), `buildId`, `edgeType`; `path` as a route template; `message` as a recognized operational summary; from `proxy`: `timestamp`, `method`, `host`, `path` (route template), `statusCode`, `clientIp`, `region`, `scheme`, `responseByteSize`, `pathType`, `pathTypeVariant`, `vercelCache`, `vercelId`, `cacheId`, `lambdaRegion`, `wafAction`, `wafRuleId`. String fields are accepted only if their value fits the known platform format or enumeration.
- **The client IP is kept** as a security field, pending counsel's review (#299). Only syntactically valid IPv4/IPv6 addresses are accepted. To drop it everywhere, turn off **IP Address Visibility** in the Vercel team's Security & Privacy settings, or remove `clientIp` from `sanitize.ts`.
- **Never kept:** query strings and fragments, unknown hosts, referrers, user agents, TLS fingerprints, branch and project names, destinations and entrypoints, arbitrary text or structured bodies, and any field Vercel adds later until it is listed in `sanitize.ts`.
- **Paths** become the actual Next.js route templates derived from `src/app` at build time, including `/receipts/<token>` → `/receipts/[token]`, and all other dynamic identifiers. Unknown URLs become `[unknown route]`; static Next.js assets become `/_next/static/[asset]`. Redeploy the receiver when app routes change.
- **Messages** retain only recognized error classes (optionally a Postgres SQLSTATE), known event names from structured logs, and fixed Better Auth signals. Arbitrary text is replaced by `[redacted]`, rather than guessing which words are names, secrets or form data. Sentry is the separate mechanism for investigating errors.
- **At the source:** application error logs should contain only a class and Postgres code (`errorSummaryForLogs`), never a message. #320 changes the raw health, proxy and Sentry startup errors, suppresses Better Auth free-form logs, and emits only known CSP report categories, never the report's URL or body. Application code also templates known token paths in Sentry events.

## Deploy (owner, on the laptop)

Needs `jq`, the AWS CLI signed in to FOA's AWS account as an administrator, and the Vercel dashboard. Do this, and check it, **before** the VPS's journald store is shut down (#323).

1. Build the package:

   ```sh
   pnpm install && pnpm log-archive:build      # infra/log-archive/dist/log-archive.zip
   ```

2. Generate a random 64-character hex secret in your password manager, saved as "FOA log drain secret". Paste it into the hidden terminal prompt (not into a shell command, issue or chat):

   ```sh
   read -rs DRAIN_SECRET; export DRAIN_SECRET
   ```

3. Find the two identities. `VERCEL_PROJECT_ID` is the production project's id (Vercel → friends-of-animals → Settings → General, `prj_...`). `READER_ARN` is the IAM user or role that may read the logs: run `aws sts get-caller-identity` as that identity. For an assumed role, use the **role** ARN (`arn:aws:iam::<account>:role/<path/>name`), not the `assumed-role/...` session ARN. Nobody else can read archived logs, not even the account's other administrators (the root user can still change the bucket policy).

4. Create the stack in Mumbai:

   ```sh
   # No raw secret appears in the command or its arguments.
   export VERCEL_PROJECT_ID READER_ARN
   read -r ALERT_EMAIL; export ALERT_EMAIL
   PARAMS=$(mktemp); chmod 600 "$PARAMS"
   trap 'rm -f "$PARAMS"' EXIT
   jq -n '[
     {ParameterKey: "VercelProjectId", ParameterValue: env.VERCEL_PROJECT_ID},
     {ParameterKey: "DrainSecret", ParameterValue: env.DRAIN_SECRET},
     {ParameterKey: "ReaderPrincipalArn", ParameterValue: env.READER_ARN},
     {ParameterKey: "AlertEmail", ParameterValue: env.ALERT_EMAIL}
   ]' > "$PARAMS"
   aws cloudformation deploy --region ap-south-1 --stack-name foa-log-archive \
     --template-file infra/log-archive/template.json --capabilities CAPABILITY_IAM \
     --parameter-overrides "file://$PARAMS"
   rm -f "$PARAMS"
   ```

   The function starts with a stand-in that answers 503, so nothing is accepted before the next step.

5. Upload the receiver, and confirm the SNS subscription email AWS sends:

   ```sh
   aws lambda update-function-code --region ap-south-1 --function-name foa-log-archive-receiver \
     --zip-file fileb://infra/log-archive/dist/log-archive.zip --query LastUpdateStatus
   aws lambda wait function-updated --region ap-south-1 --function-name foa-log-archive-receiver
   RECEIVER_URL=$(aws cloudformation describe-stacks --region ap-south-1 --stack-name foa-log-archive \
     --query "Stacks[0].Outputs[?OutputKey=='ReceiverUrl'].OutputValue" --output text)
   ```

6. Check the receiver with synthetic data (no real logs, no Neon):

   ```sh
   LOG_ARCHIVE_DRAIN_SECRET="$DRAIN_SECRET" VERCEL_PROJECT_ID="$VERCEL_PROJECT_ID" \
     pnpm log-archive:check "$RECEIVER_URL"
   ```

   It prints three `ok` lines and the synthetic `requestId`; find it with [Retrieve](#retrieve-and-check) and confirm the stored line shows `/receipts/[token]`, `message: "[redacted]"`, and no token, `example.test`, `?t=` or `referer`.

7. Add the drain: Vercel → Team Settings → **Drains** → **Add Drain** → **Logs**.
   - Projects: **only** `friends-of-animals` (the receiver refuses every other project anyway).
   - Environments: **Production** (explicit non-production entries rejected; Vercel marks this field optional, so the drain filter is still required). Sources: `lambda`, `edge`, `static`, `external`, `firewall`, `redirect` (not `build`). Sampling: 100%.
   - Destination: **Custom endpoint**, URL `$RECEIVER_URL`, format **JSON**, signature verification secret `$DRAIN_SECRET`, no custom headers.
   - Vercel tests the endpoint when the drain is created. If that test is refused, look in CloudWatch (`/aws/lambda/foa-log-archive-receiver`) for `refused 403 {"code":"wrong_project"}` (Vercel's test entry may carry another or no project id) or `invalid_signature` (the secrets differ), and report it on #320.

8. Within a few minutes of real traffic (the uptime probe of `/verify` is enough), objects appear under `vercel/<yyyy>/<mm>/<dd>/`. Then run the [checks below](#retrieve-and-check), verify the custom metric and SNS alarms, and record the results on #323. Nothing has been provisioned or tested live by #320.

Redeploy the receiver after a change here with steps 1 and 5. Change a stack setting with step 4, then check the function stays deployed (repeat steps 5 and 6 if needed).

**Rotate the secret:** make a new one, run step 4 with it, then paste it into the drain's settings. Deliveries in between are refused with 403; minimize the interval and check the drain and `RefusalsAlarm`. Do not assume all failed deliveries can be replayed.

## Retrieve and check

```sh
BUCKET=$(aws cloudformation describe-stacks --region ap-south-1 --stack-name foa-log-archive \
  --query "Stacks[0].Outputs[?OutputKey=='ArchiveBucketName'].OutputValue" --output text)
aws s3 ls "s3://$BUCKET/vercel/2027/01/15/"                         # one day's batches
aws s3 cp "s3://$BUCKET/vercel/2027/01/15/" ./logs-2027-01-15 --recursive
gzip -dc ./logs-2027-01-15/*.ndjson.gz | jq -c 'select(.requestId == "<id>")'
gzip -dc ./logs-2027-01-15/*.ndjson.gz | jq -c 'select(.proxy.statusCode >= 500)'
```

Times are UTC. Delete local copies when done.

Checks for the cutover record (#323), as the reader identity:

| Check                  | Command                                                                       | Expect                                |
| ---------------------- | ----------------------------------------------------------------------------- | ------------------------------------- |
| Region                 | `aws s3api get-bucket-location --bucket "$BUCKET"`                            | `ap-south-1`                          |
| Private                | `aws s3api get-public-access-block --bucket "$BUCKET"`                        | all four `true`                       |
| Encrypted              | `aws s3api get-bucket-encryption --bucket "$BUCKET"`                          | `AES256`                              |
| Expiry                 | `aws s3api get-bucket-lifecycle-configuration --bucket "$BUCKET"`             | `Expiration.Days: 365`, enabled       |
| No anonymous read      | `curl -sI "https://$BUCKET.s3.ap-south-1.amazonaws.com/<a key>"`              | `403`                                 |
| Other principals can't | `aws s3 cp "s3://$BUCKET/<a key>" -` as any identity but `ReaderPrincipalArn` | `AccessDenied`                        |
| Writer can't read      | Lambda role has only `s3:PutObject` on `vercel/*` (`template.json`)           | —                                     |
| Alarms armed           | `aws cloudwatch describe-alarms --alarm-name-prefix foa-log-archive`          | 4 alarms, `OK` after a day of traffic |

## Failure signals

No new always-on service: AWS's own metrics and email.

- **`WriteFailuresAlarm`** (`Url5xxCount` ≥ 1 in an hour): The receiver failed a request; look in CloudWatch Logs for `archive_unavailable <ErrorClass>`.
- **`RefusalsAlarm`** (`Url4xxCount` ≥ 20 in an hour): forged, foreign or broken deliveries. Usually the secret was changed on one side only.
- **`CrashesAlarm`** (`Errors` ≥ 1): the function crashed or timed out.
- **`SilenceAlarm`** (no successfully stored batch for 24 hours; a fixed success log becomes the `ArchivedBatchCount` custom metric): the drain is off, disabled or points elsewhere.
- **Vercel** emails the team and marks the drain as errored when more than 80% of deliveries fail, or more than 50 fail, in an hour.

The receiver's own CloudWatch logs hold only fixed success/refusal codes and error classes, never a payload, and are kept 30 days. They are not drained to Vercel, so the drain cannot feed itself.

## Cost (assumptions, December 2026 list prices)

Assume 50,000 log entries a day at about 600 bytes each: about 30 MB a day drained, about 6 MB a day stored after gzip.

| Item                                          | Price                                          | Estimate per month                                          |
| --------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| Vercel Drains (Pro)                           | $0.50 per GB drained                           | about $0.45                                                 |
| S3 Standard, ap-south-1                       | about $0.025 per GB-month; PUT $0.005/1k       | under $0.10 at a full year (about 2.2 GB), PUTs under $0.25 |
| Lambda + Function URL                         | free tier 1M requests, 400,000 GB-s            | $0                                                          |
| CloudWatch alarms (4), custom metric and logs | about $0.10 per alarm, $0.30 per custom metric | about $0.70                                                 |
| SNS email                                     | first 1,000 free                               | $0                                                          |

Roughly **$1–2 a month**. Check against the Vercel usage page and AWS Cost Explorer after the first month. A traffic spike or an attack can raise the Vercel and AWS costs. Keep sampling at 100% unless counsel and the owner explicitly approve a change to retention coverage.

## Gaps

- **Legal scope is open (#299).** Counsel decides applicability of CERT-In's 2022 directions (180 days "within the Indian jurisdiction") and the DPDP Rules (at least one year from May 2027), whether the IP field is needed, who may read the logs, and what evidence must be produced.
- **Not every log source is here.** Captured: Vercel production request, function, edge, firewall and redirect logs. Not captured: Neon's own connection and query logs (Neon keeps them briefly; counsel decides if they are needed), Vercel build logs, Vercel Queues and Schedules delivery history beyond what functions log, GitHub Actions logs, Sentry (30 days), AWS CloudTrail (not set up here), SES/Razorpay/MSG91 provider logs.
- **Upstream logs:** sanitization happens at the archive receiver. Next.js and provider-generated logs may still reach Vercel before it; confirm upstream retention, access and required sources with counsel. The application avoids raw error/report messages at its own logging calls.
- **Delivery is best effort.** Vercel does not document a guaranteed retry/replay window for custom Log Drain endpoints. A failed delivery receives a non-2xx response and triggers alarms; some entries may be lost or duplicated. Verify actual delivery and retrieval at cutover.
- **No legal hold.** The lifecycle rule deletes every object at 365 days. To hold logs for a dispute, suspend the rule (or copy the objects elsewhere) first. S3 runs expiry asynchronously, usually within a day or two after the 365th day.
- **The VPS's journald logs** (one year, set by `journald-foa.conf` from the removed `docker/` tree; see `git show 55f2a34c:docker/systemd/journald-foa.conf`) are not copied here. Before the VPS is deleted (#323), keep any of them counsel says the law or a hold requires; otherwise they go with the VPS.
