// Shared outbox adapter assembly for local and on-demand workers. This
// module neither imports the website's database/session nor opens a client.
import { noStoreCdnPurger } from "../server/ports/cdn-purger";
import { gotenbergPdfRenderer } from "../server/ports/pdf-gotenberg";
import { unconfiguredPdfRenderer } from "../server/ports/pdf";
import type { BlindIndex } from "../server/crypto/blind-index";
import type { FieldCipher } from "../server/crypto/field-cipher";
import { fieldCryptoFor, type FieldKeyEnv } from "../server/crypto/keys";
import type { AppDb } from "../server/db/app-db";
import {
  storageBucketFor,
  storagePrefixFor,
} from "../server/modules/files/domain/storage-key";
import { databaseSettings } from "../server/modules/settings/read";
import type { OutboxDeps } from "../server/outbox/handlers";
import {
  emailSenderFor,
  emailSenderReady,
} from "../server/ports/email-sender-for";
import { unconfiguredMedia, type MediaProcessor } from "../server/ports/media";
import { paymentGatewayFor } from "../server/ports/payment-gateway-select";
import { smsSenderFor } from "../server/ports/sms-sender-for";
import {
  workosIdentityDirectory,
  workosIdentityMaintenance,
} from "../server/ports/identity-provider-workos";
import type { WorkerConfig } from "./config";
import type { WorkerIo } from "./worker";

function cipherOnFirstUse(env: FieldKeyEnv): FieldCipher {
  let cipher: FieldCipher | undefined;
  const made = () => (cipher ??= fieldCryptoFor(env).cipher);
  return {
    encrypt: (purpose, plaintext) => made().encrypt(purpose, plaintext),
    decrypt: (purpose, stored) => made().decrypt(purpose, stored),
  };
}

/**
 * The blind index, made at its first use like the cipher: it keys an
 * announcement's external delivery by destination.
 */
function blindIndexOnFirstUse(env: FieldKeyEnv): BlindIndex {
  let index: BlindIndex | undefined;
  return {
    of: (purpose, value) =>
      (index ??= fieldCryptoFor(env).blindIndex).of(purpose, value),
  };
}

export function workerOutboxDeps(
  db: AppDb,
  config: WorkerConfig,
  io: Pick<
    WorkerIo,
    "clock" | "storage" | "scanner" | "errors" | "msg91Fetch" | "resendFetch"
  >,
  media: MediaProcessor = unconfiguredMedia
): OutboxDeps {
  const fieldKeys: FieldKeyEnv = {
    APP_ENV: config.appEnv,
    FIELD_ENCRYPTION_KEYS: config.fieldEncryptionKeys,
    FIELD_HMAC_KEY: config.fieldHmacKey,
  };
  const cipher = cipherOnFirstUse(fieldKeys);
  const blindIndex = blindIndexOnFirstUse(fieldKeys);
  const isMedia = config.queue.name === "media";
  const workos = config.workosApiKey
    ? workosIdentityMaintenance(config.workosApiKey)
    : null;
  return {
    appEnv: config.appEnv,
    db,
    clock: io.clock,
    errors: io.errors,
    ...(workos
      ? { revokeWorkOSSession: (id: string) => workos.revokeSession(id) }
      : {}),
    ...(workos && config.appEnv === "production"
      ? {
          deleteWorkOSIdentity: (id: string, formerUserId: string) =>
            workos.deleteIdentity(id, formerUserId),
        }
      : {}),
    ...(config.workosApiKey && !isMedia
      ? {
          workosIdentityDirectory: workosIdentityDirectory(
            config.workosApiKey,
            config.workosExclusiveWriter === true
          ),
        }
      : {}),
    email: emailSenderFor(
      config.appEnv,
      { db, clock: io.clock },
      config.resend ?? {},
      io.resendFetch
    ),
    emailReady: emailSenderReady(config.appEnv, config.resend),
    sms: smsSenderFor(
      config.appEnv,
      { db, clock: io.clock },
      config.msg91 ?? {},
      io.msg91Fetch
    ),
    settings: databaseSettings(db, config.appEnv),
    cipher,
    blindIndex,
    auth: { baseUrl: config.siteUrl },
    storage: io.storage,
    files: {
      appEnv: config.appEnv,
      ...(config.appEnv === "production"
        ? {
            processing: {
              storage: config.r2 !== undefined,
              steps: config.fileProcessing ?? [],
              ...(config.sandboxMedia ? { sandboxMedia: true } : {}),
            },
          }
        : {}),
      bucket: storageBucketFor({
        APP_ENV: config.appEnv,
        R2_BUCKET: config.r2?.bucket,
      }),
      keyPrefix: storagePrefixFor({ APP_ENV: config.appEnv }),
    },
    scanner: io.scanner,
    media,
    cdn: noStoreCdnPurger,
    pdf:
      isMedia && config.gotenbergUrl
        ? gotenbergPdfRenderer({ baseUrl: config.gotenbergUrl })
        : unconfiguredPdfRenderer,
    // Refunds, through the adapter the app picks for this
    // environment and keys: the fallback lives in this database.
    payments: paymentGatewayFor(
      {
        APP_ENV: config.appEnv,
        ...config.vercel,
        RAZORPAY_KEY_ID: config.razorpay?.keyId,
        RAZORPAY_KEY_SECRET: config.razorpay?.keySecret,
        RAZORPAY_WEBHOOK_SECRET: config.razorpay?.webhookSecret,
      },
      { db, clock: io.clock }
    ),
  };
}
