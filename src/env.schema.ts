// Environment schemas and the one function that parses them. This module stays
// free of `server-only` and Next.js imports so that code running under plain
// Node (scripts/migrate.ts, drizzle.config.ts) can use it. App code reads its
// config through `env()` from "@/env" instead.

import { z } from "zod";

import { parseBlindIndexKey } from "./server/crypto/blind-index";
import { parseKeyRing } from "./server/crypto/field-cipher";
import { parseDsn } from "./lib/observability/config";
import { isNeonPooledHost } from "./server/db/database-url";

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

/**
 * `ci` is a loopback run shaped like production (its own secrets and keys,
 * launch pauses closed) that still uses the capture mailbox and the fallback
 * payment adapter: CI's guardian-paused E2E server. It is never hosted.
 */
const PRODUCTION_SHAPED_APP_ENVS = ["ci", "production"] as const;
const APP_ENVS = ["local", ...PRODUCTION_SHAPED_APP_ENVS] as const;

/** What APP_URL is when it is unset on a local run. */
export const LOCAL_APP_URL = "http://localhost:3000";

/** Set to "1" by Vercel, at build time and at runtime. */
const vercel = z.string().optional();

/**
 * Which runtime this is: `local`, `ci` or `production`. Use it for
 * behaviour switches instead of VERCEL_ENV. Vercel runs production only.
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
   * production refuses to send SMS (general SMS notifications stay switched off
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

const foaAuthSecretVariables = {
  /** FOA's existing HMAC and authenticator-sealing secret. */
  FOA_AUTH_SECRET: secret(),
  /** Backward-compatible input name; never a second or rotated key. */
  BETTER_AUTH_SECRET: secret(),
};

const secretVariables = {
  ...foaAuthSecretVariables,
  // The website selects WorkOS only when all three are present and the
  // cookie password is long enough. A partial setup leaves sign-in closed.
  WORKOS_API_KEY: z.string().optional(),
  WORKOS_CLIENT_ID: z.string().optional(),
  WORKOS_COOKIE_PASSWORD: z.string().optional(),
  /**
   * Lets the Seam 2 journeys read the capture mailbox outside production
   * (sent as the x-capture-mailbox-token header). Without it the mailbox
   * route answers 404.
   */
  CAPTURE_MAILBOX_TOKEN: secret(),
  /**
   * The field cipher's key ring, "<version>:<base64 32 bytes>,..." (the
   * highest version encrypts), and the blind index key (base64 32 bytes).
   * Required on ci and production; a local run without them uses public development keys (src/server/crypto/keys.ts).
   */
  FIELD_ENCRYPTION_KEYS: fieldKey(parseKeyRing),
  FIELD_HMAC_KEY: fieldKey(parseBlindIndexKey),
  ...msg91Variables,
};

/**
 * Private file storage (#63): Cloudflare R2 through its S3 API. All four,
 * or none: without them deployments refuse storage calls. Production stays
 * closed even with credentials until #318's separate activation gate. Local
 * and ci runs use a non-production bucket, each under its own prefix.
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
 * key pair allowed to send, the sender, and an event publishing configuration
 * set. Key id, secret and sender come together or not at all. Production
 * also requires the configuration set and explicit owner approval before
 * any send (src/server/ports/email-sender-for.ts). Local/CI never call SES.
 * Validation messages never repeat a value, since the secret is among them.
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
  SES_SECRET_ACCESS_KEY: z
    .string()
    .refine((value) => value.trim().length > 0, {
      error: "must not be blank",
    })
    .optional(),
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
  /** SES's event publishing configuration set; required to send in production. */
  SES_CONFIGURATION_SET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/, {
      error: "must be an SES configuration set name: 1-64 of A-Z, 0-9, _ and -",
    })
    .optional(),
  /**
   * "true" once AWS has moved FOA's SES account out of the sandbox, so it
   * may send to any address, and the owner explicitly activates sends.
   * Until then production sends no mail even with the keys set.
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
 * The local ClamAV adapter (#63). Production scanning is deferred (#318),
 * whether or not a CLAMD_HOST is configured. Local tests may call clamd.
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
};

/** What APP_URL is when it is unset: http://localhost:3000 on a local run. */
function defaultAppUrl({ APP_ENV }: DeploymentVariables): string | undefined {
  return APP_ENV === undefined || APP_ENV === "local"
    ? LOCAL_APP_URL
    : undefined;
}

/**
 * Vercel runs production only (no hosted staging or previews, #305), so a
 * Vercel build or runtime (VERCEL set) must say APP_ENV=production.
 */
function requireAppEnvOnVercel(
  { VERCEL, APP_ENV }: Pick<DeploymentVariables, "VERCEL" | "APP_ENV">,
  ctx: z.RefinementCtx<Pick<DeploymentVariables, "VERCEL" | "APP_ENV">>
) {
  if (VERCEL !== undefined && APP_ENV !== "production") {
    ctx.issues.push({
      code: "custom",
      path: ["APP_ENV"],
      input: APP_ENV,
      message:
        APP_ENV === undefined
          ? "APP_ENV is not set. Vercel runs production only: set it to production."
          : `APP_ENV=${APP_ENV} runs only off Vercel. Vercel runs production only: set it to production.`,
    });
  }
}

/**
 * CI and production must set APP_URL, so a production build never bakes
 * http://localhost:3000 into its pages.
 */
function requireAppUrl(
  values: DeploymentVariables,
  ctx: z.RefinementCtx<DeploymentVariables>
) {
  // An invalid APP_ENV already has its own issue.
  const deployed = PRODUCTION_SHAPED_APP_ENVS.find(
    (name) => name === values.APP_ENV
  );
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
        "URL, e.g. https://friendsofanimals.dev, at build time and at runtime.",
    });
  }
}

type FoaAuthSecretVariables = {
  FOA_AUTH_SECRET?: string | undefined;
  BETTER_AUTH_SECRET?: string | undefined;
};

function consistentFoaAuthSecret(
  values: FoaAuthSecretVariables,
  ctx: z.RefinementCtx<FoaAuthSecretVariables>
) {
  if (
    values.FOA_AUTH_SECRET !== undefined &&
    values.BETTER_AUTH_SECRET !== undefined &&
    values.FOA_AUTH_SECRET !== values.BETTER_AUTH_SECRET
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["FOA_AUTH_SECRET"],
      message:
        "FOA_AUTH_SECRET and the legacy BETTER_AUTH_SECRET must match while both are set.",
    });
  }
}

function withFoaAuthSecret<T extends FoaAuthSecretVariables>({
  FOA_AUTH_SECRET,
  BETTER_AUTH_SECRET,
  ...rest
}: T) {
  return { ...rest, FOA_AUTH_SECRET: FOA_AUTH_SECRET ?? BETTER_AUTH_SECRET };
}

/** CI and production need FOA's existing HMAC and authenticator key. */
function requireAuthSecret(
  values: FoaAuthSecretVariables & { APP_ENV?: AppEnv | undefined },
  ctx: z.RefinementCtx<
    FoaAuthSecretVariables & { APP_ENV?: AppEnv | undefined }
  >
) {
  if (
    (values.APP_ENV === "ci" || values.APP_ENV === "production") &&
    values.FOA_AUTH_SECRET === undefined &&
    values.BETTER_AUTH_SECRET === undefined
  ) {
    ctx.issues.push({
      code: "custom",
      path: ["FOA_AUTH_SECRET"],
      input: values.FOA_AUTH_SECRET,
      message:
        `FOA_AUTH_SECRET is not set. APP_ENV=${values.APP_ENV} needs its ` +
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
 * CI and production encrypt personal data under keys of their own;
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
  if (values.APP_ENV !== "ci" && values.APP_ENV !== "production") return;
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

const foaAuthSecretEnvSchema = z
  .object(foaAuthSecretVariables)
  .superRefine(consistentFoaAuthSecret, always)
  .transform(withFoaAuthSecret);

/** Seeds and scripts resolve the same key as the app, without a runtime DB config. */
export function readFoaAuthSecret(source: Record<string, string | undefined>) {
  return parseEnv(foaAuthSecretEnvSchema, source).FOA_AUTH_SECRET;
}

/**
 * Fills in APP_ENV and APP_URL. VERCEL stays: the Queue gate reads it
 * (`queuesEnabled`).
 */
function withDefaults<T extends DeploymentVariables>({
  APP_ENV,
  APP_URL,
  ...rest
}: T) {
  return {
    ...rest,
    APP_ENV: APP_ENV ?? "local",
    // `requireAppUrl` has already rejected a deployment without a default.
    APP_URL: APP_URL ?? defaultAppUrl({ APP_ENV }) ?? LOCAL_APP_URL,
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
 * Opt-in diagnostics. FOA_LATENCY_TRACE=1 logs the app's database timing for
 * the latency gate (#324, src/server/db/latency-trace.ts); production
 * ignores it.
 */
const diagnosticVariables = {
  FOA_LATENCY_TRACE: z
    .literal("1", { error: "must be 1 to turn the trace on, or unset" })
    .optional(),
};

/**
 * The app server's config, validated when the server starts
 * (src/instrumentation.ts). A missing required variable fails the start.
 */
export const envSchema = z
  .object({
    ...buildVariables,
    /**
     * Runtime connection: on Vercel, Neon's pooled endpoint (transaction
     * mode) as the limited foa_app role.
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
    ...diagnosticVariables,
  })
  .superRefine(requireAppEnvOnVercel, always)
  .superRefine(requireAppUrl, always)
  .superRefine(consistentFoaAuthSecret, always)
  .superRefine(requireAuthSecret, always)
  .superRefine(requireFieldKeys, always)
  .superRefine(requireWholeStorageConfig, always)
  .superRefine(requireWholeSesConfig, always)
  .superRefine(requireWholeRazorpayConfig, always)
  .superRefine(requireSentryInProduction, always)
  .transform(withDefaults)
  .transform(withFoaAuthSecret);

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
 * be the transaction-mode pooler, so it is never a fallback.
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
  })
  .superRefine(requireAppEnvOnVercel, always)
  .superRefine(requireDirectMigrationUrl, always);

export type MigrationEnv = z.output<typeof migrationEnvSchema>;

/**
 * The keys the seed script encrypts seeded personal data with, read as the
 * app reads them, so the app finds and reads what the seed stored. The seed
 * runs only on local runs, so they may be left out.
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
