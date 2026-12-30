// Environment schemas and the one function that parses them. This module stays
// free of `server-only` and Next.js imports so that code running under plain
// Node (scripts/migrate.ts, drizzle.config.ts) can use it. App code reads its
// config through `env()` from "@/env" instead.

import { z } from "zod";

import { parseBlindIndexKey } from "./server/crypto/blind-index";
import { parseKeyRing } from "./server/crypto/field-cipher";
import { CSP_MODES } from "./lib/csp";
import { parseDsn } from "./lib/observability/config";
import { R2_JURISDICTIONS } from "./lib/r2-origin";
import { isNeonPooledHost } from "./server/db/database-url";
import {
  DEFAULT_RESEND_EMAIL_SCOPE,
  isValidResendFrom,
  RESEND_EMAIL_SCOPES,
} from "./server/ports/email-sender-for";
import { isPreviewRehearsal } from "./server/ports/preview-rehearsal";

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
 * application behaviour. Both Vercel targets use the production-shaped mode.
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
   * Non-secret email rollout scope, also read at build time so prerendered
   * static shells (such as `/guardian-withdrawal`) match production's active
   * email scope. Left optional without a default here so empty buildEnv stays
   * unchanged; runtime defaults to `"donations"`.
   */
  RESEND_EMAIL_SCOPE: z
    .enum(RESEND_EMAIL_SCOPES, {
      error: 'must be "donations", "contests" or "all" (or unset)',
    })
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
   * The MSG91 id of the DLT-approved coordinator invitation template (,
   *). Optional: without it, phone invitations fail to send in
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
  // A partial or mismatched WorkOS setup leaves sign-in closed.
  WORKOS_API_KEY: z.string().optional(),
  WORKOS_CLIENT_ID: z.string().optional(),
  WORKOS_PRODUCTION_CREDENTIALS_SHA256: z.string().optional(),
  WORKOS_COOKIE_PASSWORD: z.string().optional(),
  WORKOS_STAGING_RECIPIENTS: z.string().optional(),
  /**
   * Lets the E2E journeys read the capture mailbox outside production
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
 * Private file storage: Cloudflare R2 through its S3 API. The account
 * and bucket are shared. Each part of the platform has its own key pair,
 * scoped by its R2 token to only the access it needs, and reads only that
 * pair: the website (R2_WEB_*), the default Worker (R2_WORKER_*) and
 * the media consumer (R2_MEDIA_*). A part whose pair is unset has no
 * storage; it never borrows another part's. Every Function of one Vercel
 * project can read every Production variable: the separation comes from
 * the names and the token scopes, not from isolation. The website's
 * production storage stays closed until media activation
 *. Local and ci runs use a non-production
 * bucket, each under its own prefix.
 */
const sharedStorageVariables = {
  /** 32 hex characters; it names the endpoint's host. */
  R2_ACCOUNT_ID: z
    .string()
    .regex(/^[0-9a-f]{32}$/, { error: "must be 32 lower-case hex characters" })
    .optional(),
  /** Optional bucket jurisdiction. Location hints use the default endpoint. */
  R2_JURISDICTION: z.enum(R2_JURISDICTIONS).optional(),
  R2_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, {
      error: "must be an R2 bucket name: 3-63 of a-z, 0-9 and -",
    })
    .optional(),
  /**
   * Where browsers load the public bucket's objects (`<R2_BUCKET>-public`,
   * its custom domain, e.g. https://assets.friendsofanimals.dev/.
   * Unset, the public site shows no uploaded post image.
   */
  PUBLIC_ASSET_BASE_URL: z
    .url({ protocol: /^https$/, error: "must be an https:// URL" })
    .optional(),
};

/** Each part's R2 key pair (an R2 API token scoped to R2_BUCKET). */
export const STORAGE_KEYS = {
  website: ["R2_WEB_ACCESS_KEY_ID", "R2_WEB_SECRET_ACCESS_KEY"],
  worker: ["R2_WORKER_ACCESS_KEY_ID", "R2_WORKER_SECRET_ACCESS_KEY"],
  media: ["R2_MEDIA_ACCESS_KEY_ID", "R2_MEDIA_SECRET_ACCESS_KEY"],
} as const;

export type StoragePart = keyof typeof STORAGE_KEYS;
export type StorageKeyName = (typeof STORAGE_KEYS)[StoragePart][number];

const keyVariables = (part: StoragePart) =>
  Object.fromEntries(
    STORAGE_KEYS[part].map((name) => [name, z.string().optional()])
  ) as Record<
    (typeof STORAGE_KEYS)[typeof part][number],
    z.ZodOptional<z.ZodString>
  >;

const storageVariables = {
  ...sharedStorageVariables,
  ...keyVariables("website"),
};

type StorageVariables = Partial<
  Record<
    "R2_ACCOUNT_ID" | "R2_BUCKET" | "R2_JURISDICTION" | StorageKeyName,
    string
  >
>;

/**
 * The account and bucket come together; a part's key pair comes whole and
 * needs them. The account and bucket alone are fine: a part without its
 * pair just has no storage.
 */
function requireWholeStorageConfig(parts: readonly StoragePart[]) {
  return (values: StorageVariables, ctx: z.RefinementCtx<StorageVariables>) => {
    const shared = ["R2_ACCOUNT_ID", "R2_BUCKET"] as const;
    for (const group of [
      shared,
      ...parts.map((part) => [...STORAGE_KEYS[part], ...shared] as const),
    ]) {
      const [first, second] = group;
      const used =
        group === shared
          ? values.R2_JURISDICTION !== undefined ||
            group.some((name) => values[name] !== undefined)
          : values[first] !== undefined || values[second] !== undefined;
      const missing = group.filter((name) => values[name] === undefined);
      if (!used || missing.length === 0) continue;
      ctx.issues.push({
        code: "custom",
        path: [missing[0]!],
        input: undefined,
        message:
          `R2 is half configured. Set ${missing.join(", ")} too, or unset ` +
          `${group === shared ? "every R2_ variable" : `${first} and ${second}`} ` +
          "to run without that storage.",
      });
      return;
    }
  };
}

/**
 * Razorpay: the API key pair and the webhook secret.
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

export const RAZORPAY_VARIABLES = [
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
 * Resend: production's email provider, installed through the
 * Vercel Marketplace, which provisions RESEND_API_KEY. RESEND_REPLY_TO is
 * FOA's contact address, where replies go. Both or neither. Without them
 * production refuses every email; with them it sends only the templates
 * permitted by RESEND_EMAIL_SCOPE (default `"donations"`, see
 * src/server/ports/email-sender-for.ts), using RESEND_FROM or
 * PRODUCTION_EMAIL_FROM as the sender. Other environments never call Resend.
 * Messages never repeat the key or addresses.
 */
const resendVariables = {
  RESEND_API_KEY: z.string().optional(),
  RESEND_REPLY_TO: z
    .email({ error: "must be a plain email address, e.g. hello@example.org" })
    .optional(),
  RESEND_FROM: z
    .string()
    .refine(isValidResendFrom, {
      error:
        'must be an email address or "Display Name <email@domain>" with no control characters',
    })
    .optional(),
  RESEND_EMAIL_SCOPE: z
    .enum(RESEND_EMAIL_SCOPES, {
      error: 'must be "donations", "contests" or "all" (or unset)',
    })
    .default(DEFAULT_RESEND_EMAIL_SCOPE),
};

export const RESEND_VARIABLES = ["RESEND_API_KEY", "RESEND_REPLY_TO"] as const;

type ResendKeyVariables = Partial<
  Record<(typeof RESEND_VARIABLES)[number], string>
>;

/** Resend's key and FOA's reply-to address come together or not at all. */
function requireWholeResendConfig(
  values: ResendKeyVariables,
  ctx: z.RefinementCtx<ResendKeyVariables>
) {
  const missing = RESEND_VARIABLES.filter((name) => values[name] === undefined);
  if (missing.length === 0 || missing.length === RESEND_VARIABLES.length) {
    return;
  }
  for (const name of missing) {
    ctx.issues.push({
      code: "custom",
      path: [name],
      input: undefined,
      message:
        `${name} is not set. Resend needs ${RESEND_VARIABLES.join(" and ")}: ` +
        "both or neither (neither: production sends no email).",
    });
  }
}

/**
 * Error tracking. Read by the server at runtime; the browser gets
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
 * The local ClamAV adapter. Production scanning is deferred,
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

export const FILE_PROCESSING_STEPS = [
  "scan",
  "images",
  "stamping",
  "consent_uploads",
  "video",
  "essay_pdf",
] as const;

const fileProcessingStep = z.enum(FILE_PROCESSING_STEPS);
export type FileProcessingStep = z.infer<typeof fileProcessingStep>;

/**
 * Dependency invariants for FILE_PROCESSING steps:
 * - `images` requires `scan`
 * - `consent_uploads` requires `scan`
 * - `stamping` requires `scan` and `images`
 * - `video` requires `scan`
 * - `essay_pdf` requires `scan`
 */
export function fileProcessingDependencyErrors(
  steps: readonly FileProcessingStep[]
): string[] {
  const set = new Set(steps);
  const errors: string[] = [];
  if (set.has("images") && !set.has("scan")) {
    errors.push("images requires scan");
  }
  if (set.has("consent_uploads") && !set.has("scan")) {
    errors.push("consent_uploads requires scan");
  }
  if (set.has("stamping") && (!set.has("scan") || !set.has("images"))) {
    errors.push("stamping requires scan and images");
  }
  if (set.has("video") && !set.has("scan")) {
    errors.push("video requires scan");
  }
  if (set.has("essay_pdf") && !set.has("scan")) {
    errors.push("essay_pdf requires scan");
  }
  return errors;
}

/** Leave managed upload processing off until each isolated rehearsal passes. */
const fileProcessingVariables = {
  FILE_PROCESSING: z
    .string()
    .default("")
    .transform((value) =>
      value.trim() === ""
        ? []
        : [...new Set(value.split(",").map((step) => step.trim()))]
    )
    .pipe(
      z.array(fileProcessingStep).superRefine((steps, ctx) => {
        for (const message of fileProcessingDependencyErrors(steps)) {
          ctx.addIssue({ code: "custom", message });
        }
      })
    ),
};

/** Leave the nightly R2-to-B2 off-site backup off until B2 credentials are configured. */
const offsiteCopyVariables = {
  OFFSITE_COPY_ENABLED: z
    .enum(["true", "false"], {
      error: 'must be "true" or "false" (or unset)',
    })
    .default("false")
    .transform((value) => value === "true"),
};

/** Whether the nightly off-site copy job is switched on; default off. */
export const offsiteCopyEnvSchema = z.object(offsiteCopyVariables);

/**
 * Whether production (and ci) enforces the Content-Security-Policy or only
 * reports violations. Default `report-only`; set `enforce` once production
 * `/api/csp-report` logs are clean.
 */
const cspVariables = {
  CSP_MODE: z
    .enum(CSP_MODES, {
      error: 'must be "report-only" or "enforce" (or unset)',
    })
    .default("report-only"),
};

/** Where the scan job finds clamd; the worker parses it too. */
export const scannerEnvSchema = z.object(scannerVariables);

const sandboxRegionVariable = z
  .enum(["sin1", "bom1"], { error: 'must be "sin1" or "bom1"' })
  .optional();

const sandboxSnapshotIdVariable = z
  .string()
  .regex(/^snap_[a-zA-Z0-9_-]+$/, {
    error: "must be a Vercel Sandbox snapshot id (snap_...)",
  })
  .optional();

/** Shared Sandbox media variables read by both the website capability check and the media worker. */
const sandboxMediaSelectionVariables = {
  SANDBOX_REGION: sandboxRegionVariable,
  SANDBOX_MEDIA_SNAPSHOT_ID: sandboxSnapshotIdVariable,
};

/** Optional media-worker-only activation with a verified immutable snapshot. */
export const sandboxMediaEnvSchema = z.object({
  ...sandboxMediaSelectionVariables,
  SANDBOX_CLAMAV_SNAPSHOT_ID: sandboxSnapshotIdVariable,
  SANDBOX_CLAMAV_AUTO_REFRESH: z
    .enum(["true", "false"], {
      error: 'must be "true" or "false" (or unset)',
    })
    .default("false")
    .transform((value) => value === "true"),
  SANDBOX_CERTIFICATE_SNAPSHOT_ID: sandboxSnapshotIdVariable,
});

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
 * Vercel runs production only (no hosted staging or previews), so a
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
          ? "APP_ENV is not set. Set it to production on Vercel."
          : `APP_ENV=${APP_ENV} runs only off Vercel. Set APP_ENV=production on Vercel.`,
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
 * the latency gate (src/server/db/latency-trace.ts); production
 * ignores it.
 */
const diagnosticVariables = {
  FOA_LATENCY_TRACE: z
    .literal("1", { error: "must be 1 to turn the trace on, or unset" })
    .optional(),
};

/**
 * The helper (src/server/ports/assistant-for.ts). All optional: without
 * them it shows its help cards, and she says she can't search the web.
 */
const helperVariables = {
  /** Only off Vercel: there the project's own identity signs the calls. */
  AI_GATEWAY_API_KEY: z.string().optional(),
  /** Web search. */
  PARALLEL_API_KEY: z.string().optional(),
  /** Outside production, lets a run spend money on real answers. */
  HELPER_LIVE: z
    .literal("1", { error: "must be 1 for real, paid answers, or unset" })
    .optional(),
};

/**
 * Hosted video (FFmpeg) and essay PDF (Poppler) processing in production
 * requires an approved immutable media Sandbox snapshot in an approved region.
 */
function requireSandboxMediaSnapshotInProduction(
  values: {
    APP_ENV?: AppEnv | undefined;
    FILE_PROCESSING: readonly FileProcessingStep[];
    SANDBOX_REGION?: string | undefined;
    SANDBOX_MEDIA_SNAPSHOT_ID?: string | undefined;
  },
  ctx: z.RefinementCtx<{
    APP_ENV?: AppEnv | undefined;
    FILE_PROCESSING: readonly FileProcessingStep[];
    SANDBOX_REGION?: string | undefined;
    SANDBOX_MEDIA_SNAPSHOT_ID?: string | undefined;
  }>
) {
  if (values.APP_ENV !== "production") return;
  const needsMediaSandbox =
    values.FILE_PROCESSING.includes("video") ||
    values.FILE_PROCESSING.includes("essay_pdf");
  if (!needsMediaSandbox) return;
  if (!values.SANDBOX_REGION) {
    ctx.issues.push({
      code: "custom",
      path: ["SANDBOX_REGION"],
      input: undefined,
      message:
        "SANDBOX_REGION is not set. Enabling video or essay_pdf in production " +
        "requires an approved Sandbox region (sin1 or bom1).",
    });
  }
  if (!values.SANDBOX_MEDIA_SNAPSHOT_ID) {
    ctx.issues.push({
      code: "custom",
      path: ["SANDBOX_MEDIA_SNAPSHOT_ID"],
      input: undefined,
      message:
        "SANDBOX_MEDIA_SNAPSHOT_ID is not set. Enabling video or essay_pdf in " +
        "production requires an approved media Sandbox snapshot id (snap_...).",
    });
  }
}

/**
 * The app server's config, validated when the server starts
 * (src/instrumentation.ts). A missing required variable fails the start.
 */
export const envSchema = z
  .object({
    ...buildVariables,
    VERCEL_ENV: z.string().optional(),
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
    ...fileProcessingVariables,
    ...sandboxMediaSelectionVariables,
    ...offsiteCopyVariables,
    ...cspVariables,
    ...razorpayVariables,
    ...resendVariables,
    ...errorTrackingVariables,
    ...scannerVariables,
    ...helperVariables,
    ...diagnosticVariables,
  })
  .superRefine(requireAppEnvOnVercel, always)
  .superRefine(requireAppUrl, always)
  .superRefine(consistentFoaAuthSecret, always)
  .superRefine(requireAuthSecret, always)
  .superRefine(requireFieldKeys, always)
  .superRefine(requireWholeStorageConfig(["website"]), always)
  .superRefine(requireWholeRazorpayConfig, always)
  .superRefine(requireWholeResendConfig, always)
  .superRefine(requireSentryInProduction, always)
  .superRefine(requireSandboxMediaSnapshotInProduction, always)
  .superRefine((env, ctx) => {
    if (
      env.WORKOS_STAGING_RECIPIENTS !== undefined &&
      !isPreviewRehearsal(env)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["WORKOS_STAGING_RECIPIENTS"],
        message: "is allowed only on the isolated Vercel Preview rehearsal",
      });
    }
  }, always)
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
 * What the Worker and the media consumer read for files besides their
 * database (src/worker/config.ts): the shared R2 account and bucket, each
 * one's own key pair (each reads only its own), and where a local clamd is.
 */
export function scanJobEnvSchemaFor(part: "worker" | "media") {
  return z
    .object({
      ...sharedStorageVariables,
      ...keyVariables(part),
      ...scannerVariables,
      ...fileProcessingVariables,
    })
    .superRefine(requireWholeStorageConfig([part]));
}

/**
 * What the worker's refund job reads (src/worker/config.ts): Razorpay's
 * keys, all three or none, chosen per environment as the app does
 * (src/server/ports/payment-gateway-select.ts). Without them production's
 * worker refuses every refund and retries it, and other environments
 * refund through the fallback.
 */
export const refundJobEnvSchema = z
  .object(razorpayVariables)
  .superRefine(requireWholeRazorpayConfig);

/**
 * The default worker uses the same legacy SMS configuration as the app,
 * and the same Resend key and reply-to address (both or neither).
 */
export const notificationJobEnvSchema = z
  .object({ ...msg91Variables, ...resendVariables })
  .superRefine(requireWholeResendConfig);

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
