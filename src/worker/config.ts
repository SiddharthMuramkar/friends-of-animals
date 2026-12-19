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
//   SENTRY_DSN the workers' Sentry project; unset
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
// (invitations); a local run falls back
//                                    to http://localhost:3000
//   FIELD_ENCRYPTION_KEYS            the app's field cipher key ring and blind
//   FIELD_HMAC_KEY index key, to read what a message
//                                    sends to (an invitee's address, a stored
//                                    phone); without them ci and
//                                    production can't, and such a delivery
//                                    fails until they are set. The Vercel
//                                    Worker shares the app's production keys
//
//   R2_ACCOUNT_ID, R2_BUCKET the shared file bucket, and each
//   R2_WORKER_ACCESS_KEY_ID/_SECRET_ part's own key pair: the default
//   R2_MEDIA_ACCESS_KEY_ID/_SECRET_  Worker reads R2_WORKER_*, the media
//   ACCESS_KEY                       consumer (WORKER_QUEUE=media) R2_MEDIA_*,
//                                    never the other's or the website's;
//                                    without its own pair it has no storage
//   CLAMD_HOST, CLAMD_PORT           clamd (3310), which the scan asks; without
//                                    a host every scan fails and files wait
//   MSG91_*                          legacy SMS configuration.
//   RESEND_API_KEY, RESEND_REPLY_TO  the app's Resend key and FOA's reply-to
//                                    address, both or neither.
//   RESEND_FROM                      optional verified sender override
//                                    (defaults to PRODUCTION_EMAIL_FROM)
//   RESEND_EMAIL_SCOPE               donations (default) | contests | all;
//                                    production defaults to donations only,
//                                    as the app does
//   WORKOS_API_KEY                   identity maintenance and session revocation;
//                                    no browser credentials on the Worker.
//   WORKOS_CLIENT_ID,                verify opaque WorkOS Production keys.
//   WORKOS_PRODUCTION_CREDENTIALS_SHA256
//   WORKOS_UNUSED_IDENTITY_CLEANUP   optional exclusive-writer attestation
//                                    for unused WorkOS identity deletion.
//   RAZORPAY_KEY_ID,                 the app's Razorpay keys, all three or none,
//   RAZORPAY_KEY_SECRET, to send approved refunds. Without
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
  sandboxMediaEnvSchema,
  scanJobEnvSchemaFor,
  type FileProcessingStep,
  type ScannerEnv,
} from "../env.schema";
import { parseDsn } from "../lib/observability/config";
import { notLocal } from "../server/seed/target";
import {
  DEFAULT_RESEND_EMAIL_SCOPE,
  type ResendSettings,
} from "../server/ports/email-sender-for";
import type { RehearsalEnv } from "../server/ports/preview-rehearsal";
import type { Msg91Settings } from "../server/ports/sms-sender-for";
import type { R2Config } from "../server/ports/storage-r2";
import { r2ConfigFor } from "../server/ports/storage-for";
import { parseBlindIndexKey } from "../server/crypto/blind-index";
import { parseKeyRing } from "../server/crypto/field-cipher";
import { workosApiKeyFor } from "../server/ports/workos-environment";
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
  /** Managed file processing steps approved for this deployment (scan, images, stamping, consent_uploads, video, essay_pdf). */
  fileProcessing?: readonly FileProcessingStep[];
  /** clamd, which the malware scan asks; without a host every scan fails. */
  clamd: ScannerEnv;
  sandboxScan?: { region: "sin1" | "bom1"; snapshotId: string };
  sandboxCertificates?: { region: "sin1" | "bom1"; snapshotId: string };
  sandboxMedia?: { region: "sin1" | "bom1"; snapshotId: string };
  queue: WorkerQueue;
  /** The site's base URL, for links in messages; unset, none. */
  siteUrl: string | undefined;
  gotenbergUrl?: string | undefined;
  /** The app's field keys (FIELD_ENCRYPTION_KEYS, FIELD_HMAC_KEY). */
  fieldEncryptionKeys: string | undefined;
  fieldHmacKey: string | undefined;
  /** WorkOS maintenance uses its API key in production only. */
  workosApiKey?: string;
  workosExclusiveWriter?: boolean;
  /**
   * On Vercel, VERCEL and VERCEL_ENV as read, so the payment gateway can
   * tell the Preview rehearsal (refunds with Razorpay test keys) apart.
   */
  vercel?: Pick<RehearsalEnv, "VERCEL" | "VERCEL_ENV">;
  /** Razorpay's keys, to send refunds; absent, none are set.*/
  razorpay?: { keyId: string; keySecret: string; webhookSecret: string };
  /** Legacy SMS is configured for production only after owner approval. */
  msg91?: Msg91Settings;
  /** Resend credentials, optional sender override, and production scope. */
  resend?: ResendSettings;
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

/** The media queue's worker names (production media stays deferred).*/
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
    VERCEL: z.string().optional(),
    VERCEL_ENV: z.string().optional(),
    WORKOS_API_KEY: z.string().optional(),
    WORKOS_CLIENT_ID: z.string().optional(),
    WORKOS_PRODUCTION_CREDENTIALS_SHA256: z.string().optional(),
    WORKOS_UNUSED_IDENTITY_CLEANUP: z.literal("exclusive").optional(),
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
  const media = source.WORKER_QUEUE === "media";
  const storagePart = media ? "media" : "worker";
  const env = parseEnv(
    z.intersection(
      z.intersection(schema, scanJobEnvSchemaFor(storagePart)),
      z.intersection(refundJobEnvSchema, notificationJobEnvSchema)
    ),
    source
  );
  // production never uses the old VPS-era clamd or Gotenberg; the
  // managed Sandbox runner replaces them.
  const mediaAllowed = env.APP_ENV !== "production";
  const sandbox =
    media && !mediaAllowed
      ? parseEnv(sandboxMediaEnvSchema, source)
      : undefined;
  const workosApiKey = workosApiKeyFor(env);
  const resend: ResendSettings = {
    // The schema takes both Resend credential variables or neither.
    ...(env.RESEND_API_KEY && env.RESEND_REPLY_TO
      ? {
          apiKey: env.RESEND_API_KEY,
          replyTo: env.RESEND_REPLY_TO,
        }
      : {}),
    ...(env.RESEND_FROM ? { from: env.RESEND_FROM } : {}),
    ...(env.RESEND_EMAIL_SCOPE !== DEFAULT_RESEND_EMAIL_SCOPE
      ? { scope: env.RESEND_EMAIL_SCOPE }
      : {}),
  };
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
    // This part's own key pair only; the schema checks it is whole.
    r2: (() => {
      const r2 = r2ConfigFor(storagePart, env);
      return r2 && env.R2_BUCKET ? { ...r2, bucket: env.R2_BUCKET } : undefined;
    })(),
    fileProcessing: env.FILE_PROCESSING,
    clamd: {
      CLAMD_HOST: mediaAllowed ? env.CLAMD_HOST : undefined,
      CLAMD_PORT: env.CLAMD_PORT,
    },
    ...(sandbox?.SANDBOX_REGION && sandbox.SANDBOX_CLAMAV_SNAPSHOT_ID
      ? {
          sandboxScan: {
            region: sandbox.SANDBOX_REGION,
            snapshotId: sandbox.SANDBOX_CLAMAV_SNAPSHOT_ID,
          },
        }
      : {}),
    ...(sandbox?.SANDBOX_REGION && sandbox.SANDBOX_CERTIFICATE_SNAPSHOT_ID
      ? {
          sandboxCertificates: {
            region: sandbox.SANDBOX_REGION,
            snapshotId: sandbox.SANDBOX_CERTIFICATE_SNAPSHOT_ID,
          },
        }
      : {}),
    ...(sandbox?.SANDBOX_REGION && sandbox.SANDBOX_MEDIA_SNAPSHOT_ID
      ? {
          sandboxMedia: {
            region: sandbox.SANDBOX_REGION,
            snapshotId: sandbox.SANDBOX_MEDIA_SNAPSHOT_ID,
          },
        }
      : {}),
    gotenbergUrl: mediaAllowed ? env.GOTENBERG_URL : undefined,
    siteUrl:
      env.APP_URL ?? (env.APP_ENV === "local" ? LOCAL_APP_URL : undefined),
    fieldEncryptionKeys: env.FIELD_ENCRYPTION_KEYS,
    fieldHmacKey: env.FIELD_HMAC_KEY,
    ...(workosApiKey
      ? {
          workosApiKey,
          workosExclusiveWriter:
            env.WORKOS_UNUSED_IDENTITY_CLEANUP === "exclusive",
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
    ...(Object.keys(resend).length > 0 ? { resend } : {}),
    ...(env.VERCEL === "1"
      ? { vercel: { VERCEL: env.VERCEL, VERCEL_ENV: env.VERCEL_ENV } }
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
