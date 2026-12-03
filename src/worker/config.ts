// Shared adapter configuration for the on-demand Vercel Worker and the
// optional local-only worker. Production callbacks use a restricted pooled
// WORKER_DATABASE_URL; localWorkerConfig additionally guards the CLI.
//
//   APP_ENV, WORKER_DATABASE_URL     deployed/localhost adapter configuration
//   DIRECT_URL                      local database fallback only
//   WORKER_POLL_SECONDS             local drain interval (5 seconds)
//   WORKER_CONNECTIONS_PER_DATABASE local pool size (1, at most 2)
//
//   WORKER_VERSION                   dev: the commit it runs
//   WORKER_PASSWORD_FILE             local only: a file holding the role's
//                                    password, for a URL without one
//   SENTRY_DSN                       the workers' Sentry project (#66); unset
//                                    turns error tracking off (./errors.ts)
//   WORKER_QUEUE                     default | media: which outbox queues it
//                                    drains (src/server/outbox/queues.ts) and
//                                    which R2 key it reads. media is the media
//                                    consumer's part: the Scan and Media
//                                    queues, one delivery at a time
//   MEDIA_TIMEOUT_SECONDS            60 (at most 240): media only, the time one
//                                    image's processing may take before the
//                                    job fails as media_timeout
//   APP_URL                          the site's base URL, for links in messages
//                                    (#74's invitations); a local run falls back
//                                    to http://localhost:3000
//   FIELD_ENCRYPTION_KEYS            the app's field cipher key ring and blind
//   FIELD_HMAC_KEY                   index key (#58), to read what a message
//                                    sends to (an invitee's address, a stored
//                                    phone); without them ci and
//                                    production can't, and such a delivery
//                                    fails until they are set. The Vercel
//                                    Worker shares the app's production keys
//
//   R2_ACCOUNT_ID, R2_BUCKET         the shared file bucket (#63), and each
//   R2_WORKER_ACCESS_KEY_ID/_SECRET_ part's own key pair (#349): the default
//   R2_MEDIA_ACCESS_KEY_ID/_SECRET_  Worker reads R2_WORKER_*, the media
//   ACCESS_KEY                       consumer (WORKER_QUEUE=media) R2_MEDIA_*,
//                                    never the other's or the website's;
//                                    without its own pair it has no storage
//   FILE_PROCESSING                  production: the steps switched on after
//                                    their staging checks (scan, images);
//                                    the media consumer runs only those
//   CLAMD_HOST, CLAMD_PORT           clamd (3310), which the scan asks; without
//                                    a host every scan fails and files wait.
//                                    Never used in production
//   SANDBOX_REGION                   sin1 | bom1 (#354): the region of the
//                                    Vercel Sandbox that scans; unset, the
//                                    media consumer can't scan
//   SANDBOX_CLAMAV_NAME              foa-clamav: the Sandbox whose newest
//                                    snapshot holds validated signatures
//   SANDBOX_CERTIFICATE_PDF_NAME     foa-certificate-pdf (#358): the Sandbox
//                                    whose newest snapshot renders
//                                    certificates (scripts/certificate-pdf-
//                                    snapshot.ts); unset, certificates wait
//   SES_* and MSG91_*                approved production notification providers,
//                                    absent: the worker refuses provider sends.
//   RAZORPAY_KEY_ID,                 the app's Razorpay keys, all three or none,
//   RAZORPAY_KEY_SECRET,             to send approved refunds (#80). Without
//   RAZORPAY_WEBHOOK_SECRET          them production's worker refuses each
//                                    refund (it retries), and other
//                                    environments refund through the fallback
//
// Loads under plain Node: relative imports only, no "server-only".

import { z } from "zod";

import {
  fieldKey,
  LOCAL_APP_URL,
  notificationJobEnvSchema,
  parseEnv,
  refundJobEnvSchema,
  scanJobEnvSchema,
  type FileProcessingStep,
  type ScannerEnv,
} from "../env.schema";
import { parseDsn } from "../lib/observability/config";
import { notLocal } from "../server/seed/target";
import {
  emailSenderReady,
  type SesVariables,
} from "../server/ports/email-sender-for";
import type { Msg91Settings } from "../server/ports/sms-sender-for";
import type { R2Config } from "../server/ports/storage-r2";
import { r2ConfigFor } from "../server/ports/storage-for";
import { parseBlindIndexKey } from "../server/crypto/blind-index";
import { parseKeyRing } from "../server/crypto/field-cipher";
export type WorkerIdentity = {
  worker: string;
  environment: "local" | "ci" | "production";
  version: string;
};

type Common = {
  appEnv: WorkerIdentity["environment"];
  identity: WorkerIdentity;
  /** Between ticks. */
  pollMs: number;
  /** The pool size of each database's client. */
  connectionsPerDatabase: number;
  /** Read at start and put into the URL with `withPassword`. */
  passwordFile: string | undefined;
  /** Where errors go; unset, nowhere. */
  sentryDsn: string | undefined;
  /** R2 with this part's own key (R2_WORKER_* or R2_MEDIA_*); unset, none. */
  r2: (R2Config & { bucket: string }) | undefined;
  /** clamd, which the malware scan asks; without a host every scan fails. */
  clamd: ScannerEnv;
  /** FILE_PROCESSING: what production has switched on (#353). */
  fileProcessing: readonly FileProcessingStep[];
  /** The Sandbox scan (#354); unset, no Sandbox scanning. */
  sandbox?:
    | {
        region: "sin1" | "bom1";
        clamavName: string;
        /** The certificate PDF Sandbox (#358); unset, certificates wait. */
        certificatePdfName?: string | undefined;
      }
    | undefined;
  queue: WorkerQueue;
  /** The site's base URL, for links in messages; unset, none. */
  siteUrl: string | undefined;
  gotenbergUrl?: string | undefined;
  /** The app's field keys (FIELD_ENCRYPTION_KEYS, FIELD_HMAC_KEY). */
  fieldEncryptionKeys: string | undefined;
  fieldHmacKey: string | undefined;
  /** Razorpay's keys, to send refunds (#80); absent, none are set. */
  razorpay?: { keyId: string; keySecret: string; webhookSecret: string };
  /** Providers are configured for production only after owner approval. */
  ses?: SesVariables;
  msg91?: Msg91Settings;
};

/**
 * The outbox queue a worker drains. The default workers run every handler
 * but the dedicated queues'; worker-media runs the media queue alone.
 */
export type WorkerQueue =
  | { name: "default" }
  | {
      name: "media";
      /** The most one image's processing may take (media_timeout). */
      timeoutSeconds: number;
    };

/** The Worker serves one database: WORKER_DATABASE_URL's. */
export type WorkerConfig = Common & {
  databaseUrl: string;
  /** The database's name, from the URL. */
  database: string;
};

const WORKER_NAMES = {
  production: "worker-prod",
  ci: "worker-ci",
  local: "worker-local",
} as const satisfies Record<WorkerIdentity["environment"], string>;

/** The media queue's worker names (production media stays deferred, #318). */
const MEDIA_WORKER_NAMES = {
  production: "worker-media",
  ci: "worker-media-ci",
  local: "worker-media-local",
} as const satisfies Record<WorkerIdentity["environment"], string>;

/**
 * The longest a media job may take: the relay's lease is 5 minutes
 * (DEFAULT_RETRY_POLICY.leaseMs), and the job reads the original and
 * writes its derivatives inside it too.
 */
const MAX_MEDIA_TIMEOUT_SECONDS = 240;

const postgresUrl = z.url({
  protocol: /^postgres(ql)?$/,
  error: "must be a postgres:// or postgresql:// URL",
});

const seconds = (fallback: number, max: number) =>
  z.coerce.number().int().min(1).max(max).default(fallback);

const schema = z
  .object({
    APP_ENV: z.enum(["local", "ci", "production"]),
    WORKER_DATABASE_URL: postgresUrl.optional(),
    DIRECT_URL: postgresUrl.optional(),
    WORKER_POLL_SECONDS: seconds(5, 300),
    WORKER_CONNECTIONS_PER_DATABASE: z.coerce
      .number()
      .int()
      .min(1)
      .max(2, { error: "at most 2" })
      .default(1),
    WORKER_VERSION: z.string().default("dev"),
    WORKER_PASSWORD_FILE: z.string().optional(),
    WORKER_QUEUE: z.enum(["default", "media"]).default("default"),
    GOTENBERG_URL: z.url({ protocol: /^https?$/ }).optional(),
    MEDIA_TIMEOUT_SECONDS: seconds(60, MAX_MEDIA_TIMEOUT_SECONDS),
    SENTRY_DSN: z
      .string()
      .refine((value) => parseDsn(value) !== undefined, {
        error:
          "is not a valid Sentry DSN. Copy it from the Sentry project's " +
          "Client Keys page, or leave it empty to turn error tracking off.",
      })
      .optional(),
    APP_URL: z
      .url({ protocol: /^https?$/, error: "must be an http(s) URL" })
      .optional(),
    FIELD_ENCRYPTION_KEYS: fieldKey(parseKeyRing),
    FIELD_HMAC_KEY: fieldKey(parseBlindIndexKey),
  })
  .superRefine((env, ctx) => {
    const fallback = env.APP_ENV === "local" ? env.DIRECT_URL : undefined;
    if ((env.WORKER_DATABASE_URL ?? fallback) === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["WORKER_DATABASE_URL"],
        message:
          env.APP_ENV === "local"
            ? "is required (or DIRECT_URL) on a local run"
            : "is required",
      });
    }
  });

/** Parses the worker's variables; throws one error naming every problem. */
export function workerConfig(
  source: Record<string, string | undefined>
): WorkerConfig {
  const env = parseEnv(
    z.intersection(
      z.intersection(schema, scanJobEnvSchema),
      z.intersection(refundJobEnvSchema, notificationJobEnvSchema)
    ),
    source
  );
  const media = env.WORKER_QUEUE === "media";
  // #318: production never uses the old VPS-era clamd or Gotenberg; the
  // managed Sandbox runner replaces them (#354, #358).
  const mediaAllowed = env.APP_ENV !== "production";
  const common: Common = {
    appEnv: env.APP_ENV,
    identity: {
      worker: (media ? MEDIA_WORKER_NAMES : WORKER_NAMES)[env.APP_ENV],
      environment: env.APP_ENV,
      version: env.WORKER_VERSION,
    },
    pollMs: env.WORKER_POLL_SECONDS * 1000,
    connectionsPerDatabase: env.WORKER_CONNECTIONS_PER_DATABASE,
    passwordFile: env.WORKER_PASSWORD_FILE,
    sentryDsn: env.SENTRY_DSN,
    queue: media
      ? { name: "media", timeoutSeconds: env.MEDIA_TIMEOUT_SECONDS }
      : { name: "default" },
    // This part's own key pair only (#349); the schema checks it is whole.
    r2: (() => {
      const r2 = r2ConfigFor(media ? "media" : "worker", env);
      return r2 && env.R2_BUCKET ? { ...r2, bucket: env.R2_BUCKET } : undefined;
    })(),
    clamd: {
      CLAMD_HOST: mediaAllowed ? env.CLAMD_HOST : undefined,
      CLAMD_PORT: env.CLAMD_PORT,
    },
    sandbox: env.SANDBOX_REGION
      ? {
          region: env.SANDBOX_REGION,
          clamavName: env.SANDBOX_CLAMAV_NAME,
          certificatePdfName: env.SANDBOX_CERTIFICATE_PDF_NAME,
        }
      : undefined,
    gotenbergUrl: mediaAllowed ? env.GOTENBERG_URL : undefined,
    fileProcessing: env.FILE_PROCESSING,
    siteUrl:
      env.APP_URL ?? (env.APP_ENV === "local" ? LOCAL_APP_URL : undefined),
    fieldEncryptionKeys: env.FIELD_ENCRYPTION_KEYS,
    fieldHmacKey: env.FIELD_HMAC_KEY,
    // The website and Worker use the same readiness rule.
    ...(env.APP_ENV === "production" && emailSenderReady(env.APP_ENV, env)
      ? {
          ses: {
            SES_REGION: env.SES_REGION,
            SES_ACCESS_KEY_ID: env.SES_ACCESS_KEY_ID,
            SES_SECRET_ACCESS_KEY: env.SES_SECRET_ACCESS_KEY,
            SES_FROM: env.SES_FROM,
            SES_CONFIGURATION_SET: env.SES_CONFIGURATION_SET,
            SES_PRODUCTION_ACCESS: env.SES_PRODUCTION_ACCESS,
          },
        }
      : {}),
    ...(env.APP_ENV === "production" &&
    env.MSG91_AUTH_KEY &&
    env.MSG91_OTP_TEMPLATE_ID
      ? {
          msg91: {
            authKey: env.MSG91_AUTH_KEY,
            otpTemplateId: env.MSG91_OTP_TEMPLATE_ID,
            coordinatorInvitationTemplateId:
              env.MSG91_COORDINATOR_INVITATION_TEMPLATE_ID,
          },
        }
      : {}),
    // The schema takes all three Razorpay variables or none.
    ...(env.RAZORPAY_KEY_ID &&
    env.RAZORPAY_KEY_SECRET &&
    env.RAZORPAY_WEBHOOK_SECRET
      ? {
          razorpay: {
            keyId: env.RAZORPAY_KEY_ID,
            keySecret: env.RAZORPAY_KEY_SECRET,
            webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
          },
        }
      : {}),
  };
  const databaseUrl = (env.WORKER_DATABASE_URL ?? env.DIRECT_URL)!;
  return {
    ...common,
    databaseUrl,
    database: decodeURIComponent(new URL(databaseUrl).pathname.slice(1)),
  };
}

/** `url` logging in with `password`. */
function urlWithPassword(url: string, password: string): string {
  const parsed = new URL(url);
  parsed.password = encodeURIComponent(password);
  return parsed.href;
}

/**
 * `config` with `password` (a secret file's content, trailing newline
 * dropped) in its connection URL, for a local URL that carries none.
 */
export function withPassword(
  config: WorkerConfig,
  password: string
): WorkerConfig {
  const secret = password.replace(/\r?\n$/, "");
  return {
    ...config,
    databaseUrl: urlWithPassword(config.databaseUrl, secret),
  };
}

/** Only this local command can start a polling loop. Production queue
 * consumers validate their own restricted connection without the loop. */
export function localWorkerConfig(
  source: Record<string, string | undefined>
): WorkerConfig {
  if (source.APP_ENV !== "local") {
    throw new Error(
      "Invalid environment: the polling worker runs only locally"
    );
  }
  const config = workerConfig(source);
  if (
    !new URL(config.databaseUrl).username ||
    notLocal(config.databaseUrl, "the local worker")
  ) {
    throw new Error(
      "Invalid environment: the local worker requires a local development database"
    );
  }
  return config;
}
