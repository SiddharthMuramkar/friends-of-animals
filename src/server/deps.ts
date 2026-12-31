// What use cases run against: the database, the clock and the provider
// ports. `productionDeps()` wires the real ones for server actions and route
// handlers; the unit-test harness (src/test/harness.ts) wires PGlite, a fake
// clock and in-memory fakes. Later ports (storage) are appended here
// and in the harness by the ticket that adds them. Background
// work is not a port: use cases emit outbox events (src/server/outbox), and
// the relay delivers them with these deps (`h.drain()` in the harness).

import "server-only";

import { env } from "@/env";
import {
  sandboxMediaEnvSchema,
  STORAGE_KEYS,
  type Env,
  type ScannerEnv,
} from "@/env.schema";

import type { BlindIndex } from "./crypto/blind-index";
import type { FieldCipher } from "./crypto/field-cipher";
import { fieldCryptoFor } from "./crypto/keys";
import { db } from "./db";
import type { DbWithClock } from "./db/app-db";
import {
  canProcess,
  type FileProcessingConfig,
} from "./modules/files/domain/capabilities";
import {
  storageBucketFor,
  storagePrefixFor,
} from "./modules/files/domain/storage-key";
import { systemClock } from "./ports/clock";
import type { CookieJar } from "./ports/cookies";
import { nextCookieJar } from "./ports/cookies-next";
import type { SmsSender } from "./ports/sms";
import { smsSenderFor } from "./ports/sms-sender-for";
import type { SettingKey, SettingValue, Settings } from "./ports/settings";
import { databaseSettings } from "./modules/settings/read";
import type { EmailSender } from "./ports/email";
import {
  emailSenderFor,
  emailSenderReady,
  type ResendSettings,
} from "./ports/email-sender-for";
import { captureEmailSender } from "./ports/email-capture";
import type { IdentityProvider } from "./ports/identity-provider";
import { fakeIdentityProvider } from "./ports/identity-provider-fake";
import { SEED_ACCOUNTS } from "./seed/accounts";
import {
  identityProviderFor,
  websiteWorkosConfig,
} from "./ports/identity-provider-for";
import { codeEmail } from "./identity/code-email";
import {
  CODE_REQUEST_LIMITS,
  type CodeRequestLimits,
  DEVELOPMENT_AUTH_SECRET,
  SESSION_LIFETIME_DAYS,
} from "./identity/settings";
import type { ObjectStorage } from "./ports/storage";
import {
  r2ConfigOf,
  storageFor,
  websiteFileProcessing,
  type StorageEnv,
} from "./ports/storage-for";
import type { ErrorReporter } from "./ports/errors";
import {
  unconfiguredScanner,
  type MalwareScanner,
} from "./ports/malware-scanner";
import { malwareScannerFor } from "./ports/malware-scanner-clamav";
import { localScanner } from "./ports/malware-scanner-local";
import { unconfiguredPdfRenderer, type PdfRenderer } from "./ports/pdf";
import { noStoreCdnPurger, type CdnPurger } from "./ports/cdn-purger";
import { unconfiguredMedia, type MediaProcessor } from "./ports/media";
import type { PaymentGateway } from "./ports/payment-gateway";
import { paymentGatewayFor } from "./ports/payment-gateway-select";
import type { AssistantModel } from "./ports/assistant-model";
import type { AssistantWebSearch } from "./ports/assistant-web-search";
import {
  assistantModelFor,
  assistantWebSearchFor,
} from "./ports/assistant-for";
import { serverErrorReporter } from "./observability/server-reporter";
import type { HumanCheck } from "./ports/human-check";
import {
  HUMAN_CHECK_DIFFICULTY,
  proofOfWorkHumanCheck,
} from "./modules/public-forms/proof-of-work-check";
import {
  CONTACT_RATE_LIMITS,
  type ContactRateLimits,
} from "./modules/contact/domain/submission";

export interface Deps extends DbWithClock {
  appEnv: Env["APP_ENV"];
  email: EmailSender;
  /** Can the configured email sender deliver here? (Capture counts locally.) */
  emailReady: boolean;
  sms: SmsSender;
  /** The response's cookies (the session cookie). */
  cookies: CookieJar;
  /** The existing FOA HMAC secret and site URL. */
  auth: { secret: string; baseUrl: string };
  identityProvider: IdentityProvider | null;
  /** Encrypts personal-data columns (a user's phone). */
  cipher: FieldCipher;
  /** Keyed hashes to find rows by an encrypted value. */
  blindIndex: BlindIndex;
  /**
   * Runtime settings a super admin changes without a deploy, such as
   * whether codes go by SMS.
   */
  settings: Settings;
  /** The private buckets uploaded files go to.*/
  storage: ObjectStorage;
  files: FilesConfig;
  /** Errors a use case catches but can't handle (Sentry, scrubbed). */
  errors: ErrorReporter;
  /** Scans each upload before anyone but its uploader may open it.*/
  scanner: MalwareScanner;
  /** Processes derivatives on the media queue in worker-media. */
  media: MediaProcessor;
  pdf: PdfRenderer;
  /** Configuration presence only. Certificate storage and rendering run elsewhere. */
  certificateProcessing?: { storage: boolean; renderer: boolean };
  cdn: CdnPurger;
  /** The human check on public forms (proof of work, signed by the secret). */
  humanCheck: HumanCheck;
  /** The contact form's limits per IP and per address. */
  contactLimits: ContactRateLimits;
  /** The sign-in code limits per address, and per IP. */
  codeRequestLimits: CodeRequestLimits;
  /** Takes fee payments: orders, Checkout and webhooks.*/
  payments: PaymentGateway;
  /** Answers the helper's questions. */
  assistantModel: AssistantModel;
  /** Null without a key: the helper then can't search the web. */
  assistantWebSearch: AssistantWebSearch | null;
}

export { DEVELOPMENT_AUTH_SECRET };
/** Where the Files module keeps objects, and for which environment. */
export type FilesConfig = FileProcessingConfig & {
  bucket: string;
  /** `storagePrefixFor(env)`: "" in production, else `local/` or `ci/`. */
  keyPrefix: string;
  /**
   * Where browsers load the public bucket's objects, ending in "/"; null
   * while it has no domain, so the public site shows no uploaded image.
   */
  publicBaseUrl: string | null;
};

// Which SMS adapter an environment uses: shared with the Worker,
// which sends messages the same way.
export { smsSenderFor, storageFor };
export {
  LOCAL_STORAGE_ROOT,
  localDiskStorageFor,
  type LocalStorageEnv,
  type StorageEnv,
} from "./ports/storage-for";

/** The bucket, this environment's key prefix, and the environment. */
export function filesConfigFor(
  env: StorageEnv & { APP_ENV: Env["APP_ENV"] }
): FilesConfig {
  const processing = websiteFileProcessing(env);
  return {
    ...processing,
    bucket: storageBucketFor(
      canProcess(processing, "uploads") ? env : { APP_ENV: env.APP_ENV }
    ),
    keyPrefix: storagePrefixFor(env),
    publicBaseUrl: env.PUBLIC_ASSET_BASE_URL
      ? env.PUBLIC_ASSET_BASE_URL.replace(/\/*$/, "/")
      : null,
  };
}

/**
 * Production cannot scan until the managed media path is activated.
 * Elsewhere clamd may be configured. The stand-in scanner is used only
 * on the offline local disk store, never for real R2 files.
 */
export function scannerFor(
  env: ScannerEnv & StorageEnv & { APP_ENV: Env["APP_ENV"] }
): MalwareScanner {
  if (env.APP_ENV === "production") return unconfiguredScanner;
  if (!env.CLAMD_HOST && env.APP_ENV === "local" && !r2ConfigOf(env)) {
    return localScanner;
  }
  return malwareScannerFor(env);
}

/**
 * Email and Google sign-in stay off when the identity provider cannot serve them.
 */
export function settingsFor(
  settings: Settings,
  {
    identityProviderReady,
    googleSignInReady = identityProviderReady,
  }: {
    identityProviderReady: boolean;
    googleSignInReady?: boolean;
  }
): Settings {
  const googleReady = identityProviderReady && googleSignInReady;
  if (identityProviderReady && googleReady) return settings;
  return {
    async get<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
      if (key === "auth.emailSignIn" && !identityProviderReady) {
        return false as SettingValue<K>;
      }
      if (key === "auth.googleSignIn" && !googleReady) {
        return false as SettingValue<K>;
      }
      return settings.get(key);
    },
  };
}

/**
 * The contact form's limits settings hold them. Local
 * runs let one IP send many more: every E2E run reaches the app from the
 * CI runner's one address.
 */
export function contactLimitsFor(appEnv: Env["APP_ENV"]): ContactRateLimits {
  return appEnv === "local"
    ? { ...CONTACT_RATE_LIMITS, perIpPerHour: 100 }
    : CONTACT_RATE_LIMITS;
}

/**
 * The sign-in code limits. Local runs let one IP ask for many more
 * codes: every E2E run asks from the CI runner's one address, and a shard
 * signs in more than 30 times in 15 minutes. CI's production-shaped server
 * (APP_ENV=ci) and production keep FOA's limits.
 */
export function codeRequestLimitsFor(
  appEnv: Env["APP_ENV"]
): CodeRequestLimits {
  return appEnv === "local"
    ? {
        ...CODE_REQUEST_LIMITS,
        perIp: 200,
        googlePerIp: 200,
        guardianPerIp: 200,
      }
    : CODE_REQUEST_LIMITS;
}

const LOCAL_IDENTITY = Symbol.for("foa.localIdentityProvider");

/**
 * Next.js bundles server actions and route handlers separately. Share the
 * local/CI fake so both can read the same in-memory sessions.
 */
function localIdentityProvider(googleEmail?: string): IdentityProvider {
  const server = globalThis as { [LOCAL_IDENTITY]?: IdentityProvider };
  if (!server[LOCAL_IDENTITY]) {
    const mailbox = captureEmailSender({ db, clock: systemClock });
    server[LOCAL_IDENTITY] = fakeIdentityProvider({
      now: () => systemClock.now(),
      accessTokenLifetimeMs: SESSION_LIFETIME_DAYS * 24 * 60 * 60 * 1000,
      captureCode: (to, code) =>
        mailbox.send(codeEmail(to, code, 10), {
          templateKey: "identity.sign_in_code",
        }),
      ...(googleEmail ? { googleEmail } : {}),
    });
  }
  return server[LOCAL_IDENTITY];
}

let production: Deps | undefined;

/** The app's deps, built on first use from `env()`. */
export function productionDeps(): Deps {
  if (!production) {
    const config = env();
    const sandbox = sandboxMediaEnvSchema.safeParse(process.env);
    const secret = config.FOA_AUTH_SECRET ?? DEVELOPMENT_AUTH_SECRET;
    const resend: ResendSettings = {
      apiKey: config.RESEND_API_KEY,
      replyTo: config.RESEND_REPLY_TO,
      from: config.RESEND_FROM,
      scope: config.RESEND_EMAIL_SCOPE,
    };
    const emailReady = emailSenderReady(config.APP_ENV, resend);
    const useGoogleFixture =
      config.APP_ENV === "local" &&
      Boolean(config.CAPTURE_MAILBOX_TOKEN) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(
        new URL(config.APP_URL).hostname
      );
    const identityProvider = identityProviderFor({
      appEnv: config.APP_ENV,
      workos: websiteWorkosConfig(config),
      // Only the local loopback fake can supply a seeded Google account.
      fake: () =>
        localIdentityProvider(
          useGoogleFixture ? SEED_ACCOUNTS.members[2].email : undefined
        ),
    });
    production = {
      appEnv: config.APP_ENV,
      db,
      clock: systemClock,
      email: emailSenderFor(config.APP_ENV, { db, clock: systemClock }, resend),
      emailReady,
      sms: smsSenderFor(
        config.APP_ENV,
        { db, clock: systemClock },
        {
          authKey: config.MSG91_AUTH_KEY,
          otpTemplateId: config.MSG91_OTP_TEMPLATE_ID,
          coordinatorInvitationTemplateId:
            config.MSG91_COORDINATOR_INVITATION_TEMPLATE_ID,
        }
      ),
      cookies: nextCookieJar,
      identityProvider,
      auth: {
        secret,
        baseUrl: config.APP_URL,
      },
      ...fieldCryptoFor(config),
      storage: storageFor(config),
      files: filesConfigFor(config),
      // Settings may turn off sign-in even when WorkOS is available.
      settings: settingsFor(databaseSettings(db, config.APP_ENV), {
        identityProviderReady: identityProvider !== null,
        googleSignInReady:
          config.APP_ENV === "production"
            ? identityProvider !== null
            : useGoogleFixture,
      }),
      humanCheck: proofOfWorkHumanCheck({
        secret,
        difficulty: HUMAN_CHECK_DIFFICULTY,
      }),
      contactLimits: contactLimitsFor(config.APP_ENV),
      codeRequestLimits: codeRequestLimitsFor(config.APP_ENV),
      // Started by src/instrumentation.ts; silent without a DSN.
      errors: serverErrorReporter,
      scanner: scannerFor(config),
      media: unconfiguredMedia,
      pdf: unconfiguredPdfRenderer,
      ...(config.APP_ENV === "production"
        ? {
            certificateProcessing: {
              storage: Boolean(
                config.R2_ACCOUNT_ID &&
                config.R2_BUCKET &&
                STORAGE_KEYS.media.every((key) => process.env[key])
              ),
              renderer: Boolean(
                sandbox.data?.SANDBOX_REGION &&
                sandbox.data.SANDBOX_CERTIFICATE_SNAPSHOT_ID
              ),
            },
          }
        : {}),
      cdn: noStoreCdnPurger,
      // Razorpay where its keys are set (live in production, test
      // elsewhere), the test checkout's fallback where none are, and a
      // gateway that refuses every payment in production without live keys.
      payments: paymentGatewayFor(config, { db, clock: systemClock }),
      assistantModel: assistantModelFor(config),
      assistantWebSearch: assistantWebSearchFor(config),
    };
  }
  return production;
}
