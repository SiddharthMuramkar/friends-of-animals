// Environment schemas and the one function that parses them. This module stays
// free of `server-only` and Next.js imports so that code running under plain
// Node (scripts/migrate.ts, drizzle.config.ts) can use it. App code reads its
// config through `env()` from "@/env" instead.

import { z } from "zod";

import { parseBlindIndexKey } from "./server/crypto/blind-index";
import { parseKeyRing } from "./server/crypto/field-cipher";
import { isUmamiOrigin } from "./lib/analytics/umami";
import { parseDsn } from "./lib/observability/config";
import { isNeonPooledHost, previewDatabase } from "./server/db/database-url";

/** A postgres:// URL; `whenUnset` is the error shown when it is missing. */
function postgresUrl(whenUnset: string) {
  return z.url({
    protocol: /^postgres(ql)?$/,
    error: (issue) =>
      issue.input === undefined
        ? whenUnset
        : "must be a postgres:// or postgresql:// URL",
  });
}

const DEPLOYED_APP_ENVS = ["preview", "staging", "production"] as const;
const APP_ENVS = ["local", ...DEPLOYED_APP_ENVS] as const;

/** What APP_URL is when it is unset on a local run. */
export const LOCAL_APP_URL = "http://localhost:3000";

/** Set to "1" by Vercel, at build time and at runtime. */
const vercel = z.string().optional();

/**
 * Which deployment this is. Use it for behaviour switches instead of
 * VERCEL_ENV, which can't tell the staging custom environment from preview.
 */
const appEnv = z.enum(APP_ENVS).optional();

/** The variables pages may read while `next build` prerenders them. */
const buildVariables = {
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  VERCEL: vercel,
  APP_ENV: appEnv,
  /**
   * Canonical base URL, e.g. https://friendsofanimals.dev. Only the server reads
   * it, so it needs no NEXT_PUBLIC_ prefix, but prerendered pages bake it
   * in at build time.
   */
  APP_URL: z
    .url({ protocol: /^https?$/, error: "must be an http(s) URL" })
    .optional(),
  /**
   * Set by Vercel: the host name (no https://) of the branch's latest
   * deployment, and of this deployment. A preview without APP_URL uses the
   * first, else the second.
   */
  VERCEL_BRANCH_URL: z.string().optional(),
  VERCEL_URL: z.string().optional(),
  /**
   * Cookieless page views (src/lib/analytics/umami.ts): this deployment's
   * Umami website (staging and production each have one) and the Umami
   * server's origin, e.g. https://stats.shipped-it.dev. Pages send nothing
   * outside staging and production, or while either is unset.
   */
  NEXT_PUBLIC_UMAMI_WEBSITE_ID: z
    .uuid({ error: "must be an Umami website id (a UUID)" })
    .optional(),
  UMAMI_ORIGIN: z
    .url({ protocol: /^https$/, error: "must be an https URL" })
    .refine(isUmamiOrigin, {
      error:
        "must be an origin with no path, e.g. https://stats.shipped-it.dev",
    })
    .optional(),
};

/**
 * Set by Vercel at build time and at runtime. They name a preview's own
 * database (src/server/db/database-url.ts).
 */
const previewDatabaseVariables = {
  /** The PR number; empty while the branch has no PR. */
  VERCEL_GIT_PULL_REQUEST_ID: z.string().optional(),
  /** The branch the deployment was built from. */
  VERCEL_GIT_COMMIT_REF: z.string().optional(),
};

/** A random secret: 32 characters or more. */
function secret() {
  return z
    .string()
    .min(32, {
      error: "must be at least 32 characters (use openssl rand -hex 32)",
    })
    .optional();
}

/**
 * A field-encryption key variable, checked with its own parser. The parser's
 * message names the problem, never the key.
 */
export function fieldKey(parse: (value: string) => unknown) {
  return z
    .string()
    .superRefine((value, ctx) => {
      try {
        parse(value);
      } catch (error) {
        ctx.issues.push({
          code: "custom",
          // Never the key itself: errors are logged.
          input: undefined,
          message: error instanceof Error ? error.message : "is malformed",
        });
      }
    })
    .optional();
}

/** Secrets the app server reads. */
const msg91Variables = {
  /**
   * MSG91, production's SMS provider: the account's auth key and the id of
   * the DLT-approved sign-in code template. Optional: without them
   * production refuses to send SMS (sign-in by phone stays switched off
   * until DLT approval), and other environments never call MSG91.
   */
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  /**
   * The MSG91 id of the DLT-approved coordinator invitation template (#74,
   * HR-14). Optional: without it, phone invitations fail to send in
   * production; they stay refused there anyway while `sms.enabled` is off.
   */
  MSG91_COORDINATOR_INVITATION_TEMPLATE_ID: z.string().optional(),
};

const secretVariables = {
  /**
   * Signs session cookies and keys the sign-in rate limits (Better Auth).
   * Required on staging and production; a local run or a preview without
   * it uses a fixed development secret (src/server/deps.ts).
   */
  BETTER_AUTH_SECRET: secret(),
  /**
   * Lets the Seam 2 journeys read the capture mailbox outside production
   * (sent as the x-capture-mailbox-token header). Without it the mailbox
   * route answers 404.
   */
  CAPTURE_MAILBOX_TOKEN: secret(),
  /**
   * The field cipher's key ring, "<version>:<base64 32 bytes>,..." (the
   * highest version encrypts), and the blind index key (base64 32 bytes).
   * Required on staging and production; a local run or a preview without
   * them uses public development keys (src/server/crypto/keys.ts).
   */
  FIELD_ENCRYPTION_KEYS: fieldKey(parseKeyRing),
  FIELD_HMAC_KEY: fieldKey(parseBlindIndexKey),
  ...msg91Variables,
};

/**
 * Private file storage (#63): Cloudflare R2 through its S3 API. All four,
 * or none: without them storage refuses every call (src/server/deps.ts),
 * which is where production stays until FOA's buckets exist. Staging and
 * previews share the non-production bucket, each under its own prefix.
 */
const storageVariables = {
  /** 32 hex characters; it names the endpoint's host. */
  R2_ACCOUNT_ID: z
    .string()
    .regex(/^[0-9a-f]{32}$/, { error: "must be 32 lower-case hex characters" })
    .optional(),
  /** An R2 API token's key pair, scoped to R2_BUCKET. */
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, {
      error: "must be an R2 bucket name: 3-63 of a-z, 0-9 and -",
    })
    .optional(),
  /**
   * Where browsers load the public bucket's objects (`<R2_BUCKET>-public`,
   * #112): its custom domain, e.g. https://assets.friendsofanimals.dev/.
   * Unset, the public site shows no uploaded post image (HR-13).
   */
  PUBLIC_ASSET_BASE_URL: z
    .url({ protocol: /^https$/, error: "must be an https:// URL" })
    .optional(),
};

const STORAGE_VARIABLES = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
] as const;

type StorageVariables = Partial<
  Record<(typeof STORAGE_VARIABLES)[number], string>
>;

/** Storage is configured whole or not at all. */
function requireWholeStorageConfig(
  values: StorageVariables,
  ctx: z.RefinementCtx<StorageVariables>
) {
  const missing = STORAGE_VARIABLES.filter(
    (name) => values[name] === undefined
  );
  if (missing.length === 0 || missing.length === STORAGE_VARIABLES.length) {
    return;
  }
  ctx.issues.push({
    code: "custom",
    path: [missing[0]!],
    input: undefined,
    message:
      `R2 is half configured. Set ${missing.join(", ")} too, or unset ` +
      "every R2_ variable to run without storage.",
  });
}

/**
 * Amazon SES, production's email provider (#57, HR-12): the region, an IAM
 * key pair allowed to send, the sender, and an optional configuration set.
 * Key id, secret and sender come together or not at all: without them
 * production refuses to send email (src/server/ports/email-sender-for.ts),
 * and other environments never call SES whatever is set. Messages never
 * repeat a value, since the secret is among them.
 */
const sesVariables = {
  /** An AWS region name; FOA sends from Mumbai. */
  SES_REGION: z
    .string()
    .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, {
      error: "must be an AWS region name, like ap-south-1",
    })
    .default("ap-south-1"),
  SES_ACCESS_KEY_ID: z
    .string()
    .regex(/^[A-Z0-9]{16,128}$/, {
      error: "must be an AWS access key id: 16 or more of A-Z and 0-9",
    })
    .optional(),
  SES_SECRET_ACCESS_KEY: z.string().optional(),
  /** "Friends of Animals <no-reply@friendsofanimals.dev>", or just the address. */
  SES_FROM: z
    .string()
    .regex(
      /^(?:[^<>@]*<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/,
      {
        error:
          "must be an email address, or a name and <address>, like " +
          "Friends of Animals <no-reply@friendsofanimals.dev>",
      }
    )
    .optional(),
  /** SES's configuration set for event publishing; optional. */
  SES_CONFIGURATION_SET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/, {
      error: "must be an SES configuration set name: 1-64 of A-Z, 0-9, _ and -",
    })
    .optional(),
  /**
   * "true" once AWS has moved FOA's SES account out of the sandbox, so it
   * may send to any address. Until then email sign-in stays off in
   * production even with the keys set (DECISIONS R-27).
   */
  SES_PRODUCTION_ACCESS: z
    .enum(["true", "false"], { error: 'must be "true" or "false"' })
    .default("false")
    .transform((value) => value === "true"),
};

const SES_VARIABLES = [
  "SES_ACCESS_KEY_ID",
  "SES_SECRET_ACCESS_KEY",
  "SES_FROM",
] as const;

type SesKeyVariables = Partial<Record<(typeof SES_VARIABLES)[number], string>>;

/** SES's key id, secret and sender come together or not at all. */
function requireWholeSesConfig(
  values: SesKeyVariables,
  ctx: z.RefinementCtx<SesKeyVariables>
) {
  const missing = SES_VARIABLES.filter((name) => values[name] === undefined);
  if (missing.length === 0 || missing.length === SES_VARIABLES.length) return;
  for (const name of missing) {
    ctx.issues.push({
      code: "custom",
      path: [name],
      input: undefined,
      message:
        `${name} is not set. SES needs ${SES_VARIABLES.join(", ")}: ` +
        "all three or none (none: production sends no email).",
    });
  }
}

/**
 * Razorpay (#77, HR-09, HR-15): the API key pair and the webhook secret.
 * All three or none. Without them production refuses every payment and
 * every other environment pays through the fallback's test checkout;
 * production takes only rzp_live_ keys and the rest only rzp_test_ keys
 * (src/server/ports/payment-gateway-select.ts). Messages never repeat a
 * value, since the secrets are among them.
 */
const razorpayVariables = {
  RAZORPAY_KEY_ID: z
    .string()
    .regex(/^rzp_(?:test|live)_[A-Za-z0-9]{8,32}$/, {
      error: "must be a Razorpay key id: rzp_test_ or rzp_live_ and its id",
    })
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
};

const RAZORPAY_VARIABLES = [
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
] as const;

type RazorpayKeyVariables = Partial<
  Record<(typeof RAZORPAY_VARIABLES)[number], string>
>;

/** Razorpay's key pair and webhook secret come together or not at all. */
function requireWholeRazorpayConfig(
  values: RazorpayKeyVariables,
  ctx: z.RefinementCtx<RazorpayKeyVariables>
) {
  const missing = RAZORPAY_VARIABLES.filter(
    (name) => values[name] === undefined
  );
  if (missing.length === 0 || missing.length === RAZORPAY_VARIABLES.length) {
    return;
  }
  for (const name of missing) {
    ctx.issues.push({
      code: "custom",
      path: [name],
      input: undefined,
      message:
        `${name} is not set. Razorpay needs ${RAZORPAY_VARIABLES.join(", ")}: ` +
        "all three or none (none: production takes no payments, other " +
        "environments use the test checkout).",
    });
  }
}

/**
 * Error tracking (#66). Read by the server at runtime; the browser gets
 * NEXT_PUBLIC_SENTRY_DSN baked in at build time.
 */
const errorTrackingVariables = {
  /**
   * The app's Sentry DSN, public by design. Unset turns error tracking
   * off; production requires it. The message never repeats a bad value.
   */
  NEXT_PUBLIC_SENTRY_DSN: z
    .string()
    .refine((value) => parseDsn(value) !== undefined, {
      error:
        "is not a valid Sentry DSN. Copy it from the Sentry project's " +
        "Client Keys page, or leave it empty to turn error tracking off.",
    })
    .optional(),
  /** Set by Vercel: the commit the deployment was built from. */
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
};

/**
 * The malware scanner (#63): clamd in the `foa-clamav` sidecar, which only
 * the VPS workers can reach (docker/workers.yml). Without CLAMD_HOST every
 * scan is an error and uploads wait unscanned, as they do on Vercel, which
 * never reaches clamd; the workers set it (HR-08).
 */
const scannerVariables = {
  CLAMD_HOST: z.string().optional(),
  CLAMD_PORT: z.coerce
    .number({ error: "must be a TCP port, 1 to 65535" })
    .int({ error: "must be a TCP port, 1 to 65535" })
    .min(1, { error: "must be a TCP port, 1 to 65535" })
    .max(65_535, { error: "must be a TCP port, 1 to 65535" })
    .default(3310),
};

/** Where the scan job finds clamd; the worker parses it too. */
export const scannerEnvSchema = z.object(scannerVariables);

export type ScannerEnv = z.output<typeof scannerEnvSchema>;

type AppEnv = (typeof APP_ENVS)[number];

type DeploymentVariables = {
  VERCEL?: string | undefined;
  APP_ENV?: AppEnv | undefined;
  APP_URL?: string | undefined;
  VERCEL_BRANCH_URL?: string | undefined;
  VERCEL_URL?: string | undefined;
};

/**
 * What APP_URL is when it is unset: http://localhost:3000 on a local run,
 * the Vercel branch (or deployment) URL on a preview, and nothing elsewhere.
 */
function defaultAppUrl({
  APP_ENV,
  VERCEL_BRANCH_URL,
  VERCEL_URL,
}: DeploymentVariables): string | undefined {
  if (APP_ENV === undefined || APP_ENV === "local") return LOCAL_APP_URL;
  const host = APP_ENV === "preview" ? (VERCEL_BRANCH_URL ?? VERCEL_URL) : "";
  return host ? `https://${host}` : undefined;
}

/**
 * Every Vercel environment (VERCEL set) must say which deployment it is;
 * only a local run may leave APP_ENV out.
 */
function requireAppEnvOnVercel(
  { VERCEL, APP_ENV }: Pick<DeploymentVariables, "VERCEL" | "APP_ENV">,
  ctx: z.RefinementCtx<Pick<DeploymentVariables, "VERCEL" | "APP_ENV">>
) {
  if (VERCEL !== undefined && APP_ENV === undefined) {
    ctx.issues.push({
      code: "custom",
      path: ["APP_ENV"],
      input: APP_ENV,
      message:
        "APP_ENV is not set. Every Vercel environment must set it to " +
        "preview, staging or production.",
    });
  }
}

/**
 * Staging and production must set APP_URL, so a deployment never
 * bakes http://localhost:3000 into its pages. A preview may leave it out and
 * gets its Vercel URL.
 */
function requireAppUrl(
  values: DeploymentVariables,
  ctx: z.RefinementCtx<DeploymentVariables>
) {
  // An invalid APP_ENV already has its own issue.
  const deployed = DEPLOYED_APP_ENVS.find((name) => name === values.APP_ENV);
  if (
    deployed !== undefined &&
    values.APP_URL === undefined &&
    defaultAppUrl(values) === undefined
  ) {
    ctx.issues.push({
      code: "custom",
      path: ["APP_URL"],
      input: values.APP_URL,
      message:
        `APP_URL is not set. APP_ENV=${deployed} needs its canonical base ` +
        "URL, e.g. https://friendsofanimals.dev, at build time and at runtime." +
        (deployed === "preview"
          ? " (Previews default to https://$VERCEL_BRANCH_URL, which is not set either.)"
          : ""),
    });
  }
}

type PreviewDatabaseVariables = {
  APP_ENV?: AppEnv | undefined;
  VERCEL_GIT_PULL_REQUEST_ID?: string | undefined;
  VERCEL_GIT_COMMIT_REF?: string | undefined;
};

/**
 * A preview connects to a database of its own, named from its PR or branch,
 * so it fails the start and the migration when it can't be named.
 */
function requirePreviewDatabase(
  values: PreviewDatabaseVariables,
  ctx: z.RefinementCtx<PreviewDatabaseVariables>
) {
  if (values.APP_ENV !== "preview") return;
  try {
    previewDatabase(values);
  } catch (error) {
    ctx.issues.push({
      code: "custom",
      path: ["VERCEL_GIT_COMMIT_REF"],
      input: values.VERCEL_GIT_COMMIT_REF,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Staging and production sign sessions with their own secret. */
function requireAuthSecret(
  values: {
    APP_ENV?: AppEnv | undefined;
    BETTER_AUTH_SECRET?: string | undefined;
  },
  ctx: z.RefinementCtx<{
    APP_ENV?: AppEnv | undefined;
    BETTER_AUTH_SECRET?: string | undefined;
  }>
) {
  if (
    (values.APP_ENV === "staging" || values.APP_ENV === "production") &&
    values.BETTER_AUTH_SECRET === undefined
  ) {
    ctx.issues.push({
      code: "custom",
      path: ["BETTER_AUTH_SECRET"],
      input: values.BETTER_AUTH_SECRET,
      message:
        `BETTER_AUTH_SECRET is not set. APP_ENV=${values.APP_ENV} needs its ` +
        "own random secret of 32 characters or more (openssl rand -hex 32).",
    });
  }
}

/** Production reports its errors, so it can't start without a DSN. */
function requireSentryInProduction(
  values: { APP_ENV?: AppEnv | undefined; NEXT_PUBLIC_SENTRY_DSN?: string },
  ctx: z.RefinementCtx<{
    APP_ENV?: AppEnv | undefined;
    NEXT_PUBLIC_SENTRY_DSN?: string;
  }>
) {
  if (values.APP_ENV === "production" && !values.NEXT_PUBLIC_SENTRY_DSN) {
    ctx.issues.push({
      code: "custom",
      path: ["NEXT_PUBLIC_SENTRY_DSN"],
      input: values.NEXT_PUBLIC_SENTRY_DSN,
      message:
        "NEXT_PUBLIC_SENTRY_DSN is not set. APP_ENV=production reports " +
        "its errors to Sentry: set the app project's DSN at build time " +
        "and at runtime.",
    });
  }
}

/**
 * Staging and production encrypt personal data under keys of their own;
 * the development keys are public.
 */
function requireFieldKeys(
  values: {
    APP_ENV?: AppEnv | undefined;
    FIELD_ENCRYPTION_KEYS?: string | undefined;
    FIELD_HMAC_KEY?: string | undefined;
  },
  ctx: z.RefinementCtx<{
    APP_ENV?: AppEnv | undefined;
    FIELD_ENCRYPTION_KEYS?: string | undefined;
    FIELD_HMAC_KEY?: string | undefined;
  }>
) {
  if (values.APP_ENV !== "staging" && values.APP_ENV !== "production") return;
  if (values.FIELD_ENCRYPTION_KEYS === undefined) {
    ctx.issues.push({
      code: "custom",
      path: ["FIELD_ENCRYPTION_KEYS"],
      input: undefined,
      message:
        `FIELD_ENCRYPTION_KEYS is not set. APP_ENV=${values.APP_ENV} needs ` +
        'its own key ring, e.g. "1:$(openssl rand -base64 32)". Keep an ' +
        "offline copy: a lost key loses every value stored under it.",
    });
  }
  if (values.FIELD_HMAC_KEY === undefined) {
    ctx.issues.push({
      code: "custom",
      path: ["FIELD_HMAC_KEY"],
      input: undefined,
      message:
        `FIELD_HMAC_KEY is not set. APP_ENV=${values.APP_ENV} needs its own ` +
        "blind index key (openssl rand -base64 32).",
    });
  }
}

/**
 * Run each check even when another variable is invalid, so the error lists
 * every problem at once.
 */
const always = { when: () => true };

/**
 * Fills in APP_ENV and APP_URL and drops VERCEL and the Vercel host names,
 * which nothing else reads.
 */
function withDefaults<T extends DeploymentVariables>({
  VERCEL: _vercel,
  VERCEL_BRANCH_URL,
  VERCEL_URL,
  APP_ENV,
  APP_URL,
  ...rest
}: T) {
  return {
    ...rest,
    APP_ENV: APP_ENV ?? "local",
    // `requireAppUrl` has already rejected a deployment without a default.
    APP_URL:
      APP_URL ??
      defaultAppUrl({ APP_ENV, VERCEL_BRANCH_URL, VERCEL_URL }) ??
      LOCAL_APP_URL,
  };
}

/**
 * What pages may read while `next build` prerenders them. Outside Vercel
 * nothing here is required, so the build needs no database and no secrets.
 */
export const buildEnvSchema = z
  .object(buildVariables)
  .superRefine(requireAppEnvOnVercel, always)
  .superRefine(requireAppUrl, always)
  .transform(withDefaults);

/**
 * The app server's config, validated when the server starts
 * (src/instrumentation.ts). A missing required variable fails the start.
 */
export const envSchema = z
  .object({
    ...buildVariables,
    ...previewDatabaseVariables,
    /**
     * Runtime connection (PgBouncer in transaction mode on Vercel). On
     * previews it names a placeholder database, which the db client swaps for
     * the preview's own.
     */
    DATABASE_URL: postgresUrl(
      "DATABASE_URL is not set. Point it at a Postgres database, e.g. " +
        "postgres://foa:foa@localhost:5432/foa (see .env.example)."
    ),
    ...secretVariables,
    ...storageVariables,
    ...sesVariables,
    ...razorpayVariables,
    ...errorTrackingVariables,
    ...scannerVariables,
  })
  .superRefine(requireAppEnvOnVercel, always)
  .superRefine(requireAppUrl, always)
  .superRefine(requirePreviewDatabase, always)
  .superRefine(requireAuthSecret, always)
  .superRefine(requireFieldKeys, always)
  .superRefine(requireWholeStorageConfig, always)
  .superRefine(requireWholeSesConfig, always)
  .superRefine(requireWholeRazorpayConfig, always)
  .superRefine(requireSentryInProduction, always)
  .transform(withDefaults);

export type Env = z.output<typeof envSchema>;

/**
 * Migrations hold a session-level advisory lock for the whole run
 * (scripts/migrate.ts). Through Neon's transaction-mode pooler the lock
 * would not stay with the run, so DIRECT_URL must be the direct endpoint.
 */
function requireDirectMigrationUrl(
  values: { DIRECT_URL: string },
  ctx: z.RefinementCtx<{ DIRECT_URL: string }>
) {
  if (!URL.canParse(values.DIRECT_URL)) return;
  if (isNeonPooledHost(values.DIRECT_URL)) {
    ctx.addIssue({
      code: "custom",
      path: ["DIRECT_URL"],
      message:
        "names Neon's pooled endpoint (-pooler). Migrations need the direct " +
        "endpoint: drop -pooler from the host.",
    });
  }
}

/**
 * What the migration script and drizzle-kit read. They connect through
 * DIRECT_URL only, a direct or session-mode connection: DATABASE_URL may
 * be the transaction-mode pooler, so it is never a fallback. On a
 * preview (APP_ENV=preview) the script first creates the preview's database,
 * named from the VERCEL_GIT_* variables, then migrates that.
 */
export const migrationEnvSchema = z
  .object({
    DIRECT_URL: postgresUrl(
      "DIRECT_URL is not set. Migrations and drizzle-kit connect through " +
        "it, never through DATABASE_URL. Locally it is the same URL as " +
        "DATABASE_URL, e.g. postgres://foa:foa@localhost:5432/foa (see " +
        ".env.example)."
    ),
    VERCEL: vercel,
    APP_ENV: appEnv,
    ...previewDatabaseVariables,
  })
  .superRefine(requireAppEnvOnVercel, always)
  .superRefine(requirePreviewDatabase, always)
  .superRefine(requireDirectMigrationUrl, always);

export type MigrationEnv = z.output<typeof migrationEnvSchema>;

/**
 * The keys the seed script encrypts seeded personal data with, read as the
 * app reads them, so the app finds and reads what the seed stored. The seed
 * runs only on previews and local runs, so they may be left out.
 */
export const fieldKeyEnvSchema = z
  .object({
    APP_ENV: appEnv,
    FIELD_ENCRYPTION_KEYS: fieldKey(parseKeyRing),
    FIELD_HMAC_KEY: fieldKey(parseBlindIndexKey),
  })
  .transform(({ APP_ENV, ...keys }) => ({
    ...keys,
    APP_ENV: APP_ENV ?? "local",
  }));

/**
 * What `pnpm files:purge-preview` reads (scripts/purge-preview-files.ts):
 * APP_ENV and all four R2 variables, the non-production bucket's. Purging
 * without storage can't do anything, so none of them is optional here.
 */
export const purgeEnvSchema = z
  .object({ APP_ENV: appEnv, ...storageVariables })
  .required({
    R2_ACCOUNT_ID: true,
    R2_ACCESS_KEY_ID: true,
    R2_SECRET_ACCESS_KEY: true,
    R2_BUCKET: true,
  });

/**
 * What the worker's scan job reads besides its database
 * (src/worker/config.ts): the R2 variables, all four or none, and where
 * clamd is. Without R2 or CLAMD_HOST every scan fails and uploads wait.
 */
export const scanJobEnvSchema = z
  .object({ ...storageVariables, ...scannerVariables })
  .superRefine(requireWholeStorageConfig);

export type ScanJobEnv = z.output<typeof scanJobEnvSchema>;

/**
 * What the worker's refund job reads (#80, src/worker/config.ts): Razorpay's
 * keys, all three or none, chosen per environment as the app does
 * (src/server/ports/payment-gateway-select.ts). Without them production's
 * worker refuses every refund and retries it, and other environments
 * refund through the fallback.
 */
export const refundJobEnvSchema = z
  .object(razorpayVariables)
  .superRefine(requireWholeRazorpayConfig);

/** The default worker dispatches through the same notification providers
 * as the app, after their owner-controlled production setup. */
export const notificationJobEnvSchema = z
  .object({ ...sesVariables, ...msg91Variables })
  .superRefine(requireWholeSesConfig);

/**
 * Parses an env-like object, usually process.env, against `schema`. Empty
 * strings count as unset, so `FOO=` in a .env file behaves like a missing
 * variable. Throws one readable error that lists every problem.
 */
export function parseEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: Record<string, string | undefined>
): z.output<Schema> {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(
      ([, value]) => value !== undefined && value !== ""
    )
  );
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    throw new Error(
      `Invalid environment configuration:\n${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}
