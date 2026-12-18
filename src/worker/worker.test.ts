import { and, eq, inArray } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { E164Phone } from "@/lib/phone";
import { createApp } from "@/server/app";
import { DEVELOPMENT_FIELD_KEYS, fieldCryptoFor } from "@/server/crypto/keys";
import type { AppDb } from "@/server/db/app-db";
import {
  capturedMessage,
  entryUploadGrant,
  fileAsset,
  fileDerivative,
  fileProcessing,
  guardianInvitation,
  inboxItem,
  messageDelivery,
  messageRoute,
  messageTemplate,
  outbox,
  user,
} from "@/server/db/schema";
import { storedPhone } from "@/server/identity/stored-phone";
import { uuidv7 } from "@/server/ids";
import { PREVIEW_REHEARSAL_ENV } from "@/server/modules/donations/testing";
import { publishNextVersion } from "@/server/modules/consent/testing";
import { confirmedAdult, PHOTO } from "@/server/modules/entries/testing";
import {
  adultForm,
  openToIndividuals,
} from "@/server/modules/participants/testing";
import { drainUntilIdle, emit } from "@/server/outbox";
import { emitUserSignedUp } from "@/server/outbox/testing";
import type { Clock } from "@/server/ports/clock";
import type { ErrorReporter } from "@/server/ports/errors";
import type { MalwareScanner } from "@/server/ports/malware-scanner";
import type { MediaProcessor } from "@/server/ports/media";
import type { ObjectStorage } from "@/server/ports/storage";
import { bornYearsAgo, guardianBuilder } from "@/server/seed/guardians";
import { formatIsoDate } from "@/server/modules/registration/domain/calendar-date";
import { localDiskStorageFor } from "@/server/ports/storage-for";
import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";
import { FakeErrorReporter } from "@/test/fakes/errors";
import { FakeMalwareScanner } from "@/test/fakes/malware-scanner";
import { FakeMediaProcessor } from "@/test/fakes/media";
import { FakeResendApi } from "@/test/fakes/resend-api";
import { FakeStorage } from "@/test/fakes/storage";
import { createHarness, type Harness } from "@/test/harness";
import { readMediaFixture } from "@/test/media-fixtures";
import { seedInstitution } from "@/test/institutions";

import { workerConfig, type WorkerConfig } from "./config";
import type { WorkerLogEntry } from "./log";
import { workerOutboxDeps } from "./deps";
import { workerStorage } from "./storage";
import { createWorker, type WorkerIo } from "./worker";

const DB_URL = "postgres://foa_worker:pw@10.112.12.10:5432/foa";

const COMMON = {
  pollMs: 5_000,
  passwordFile: undefined,
  sentryDsn: undefined,
  r2: undefined,
  clamd: { CLAMD_PORT: 3310 },
  siteUrl: undefined,
  fieldEncryptionKeys: undefined,
  fieldHmacKey: undefined,
} as const;

function singleConfig(
  appEnv: "local" | "ci" | "production" = "local"
): WorkerConfig {
  return {
    ...COMMON,
    databaseUrl: DB_URL,
    database: "foa",
    appEnv,
    identity: {
      worker: `worker-${appEnv}`,
      environment: appEnv,
      version: "dev",
    },
    connectionsPerDatabase: 1,
    queue: { name: "default" },
  };
}

/** worker-media: production's media queue, 90 s a job. */
const MEDIA_CONFIG: WorkerConfig = {
  ...singleConfig("production"),
  identity: {
    worker: "worker-media",
    environment: "production",
    version: "dev",
  },
  queue: { name: "media", timeoutSeconds: 90 },
};

/** A database whose every query fails (its connection is closed). */
async function brokenDb(): Promise<AppDb> {
  const db = await createTestDb();
  await db.$client.close();
  return db;
}

/**
 * Fake I/O: `databases` maps a URL's database name to a test database.
 * Records what the worker opened.
 */
function fakeIo(
  databases: Record<string, AppDb>,
  ports: {
    clock?: Clock;
    storage?: ObjectStorage;
    scanner?: MalwareScanner;
    media?: MediaProcessor;
    errors?: ErrorReporter;
  } = {}
) {
  const clock = ports.clock ?? new FakeClock();
  const record = {
    opened: [] as { url: string; connections: number }[],
    ended: [] as string[],
    log: [] as WorkerLogEntry[],
    errors: [] as { error: unknown; tenant: string }[],
    mediaMade: [] as { timeoutSeconds: number }[],
  };
  const io: WorkerIo = {
    clock,
    storage: ports.storage ?? new FakeStorage(clock),
    scanner: ports.scanner ?? new FakeMalwareScanner(),
    errors: ports.errors ?? new FakeErrorReporter(),
    async makeMediaProcessor(options) {
      record.mediaMade.push(options);
      return ports.media ?? new FakeMediaProcessor();
    },
    log: (entry) => record.log.push(entry),
    onTenantError: (error, { tenant }) => record.errors.push({ error, tenant }),
    openDatabase(url, connections) {
      record.opened.push({ url, connections });
      const name = new URL(url).pathname.slice(1);
      const db = databases[name];
      if (!db) throw new Error(`No test database named ${name}`);
      return {
        db,
        end: async () => {
          record.ended.push(name);
        },
      };
    },
  };
  return { io, record };
}

describe("a single-database worker", () => {
  it("leaves Scans to the media worker, which scans with its storage and scanner", async () => {
    const h = await createHarness();
    const owner = await h.signIn(await h.seed.member());
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const requested = await h.as(owner).requestUpload({
      purpose: "test_upload",
      contentType: "image/png",
      sizeBytes: png.length,
    });
    if (!requested.ok) throw new Error(`refused: ${requested.error}`);
    await h.storage.put(requested.uploadUrl, png, requested.headers);
    await h.as(owner).completeUpload({ fileId: requested.fileId });
    const { io } = fakeIo(
      { foa: h.db },
      {
        clock: h.clock,
        storage: h.storage,
        scanner: h.scanner,
      }
    );

    const worker = createWorker(singleConfig("local"), io);
    await worker.start();
    await worker.tick();
    expect(h.scanner.scans).toBe(0);

    const media = createWorker(MEDIA_CONFIG, io);
    await media.start();
    await media.tick();
    expect(h.scanner.scans).toBe(1);
    expect(
      await h.db
        .select({ status: fileAsset.status })
        .from(fileAsset)
        .where(eq(fileAsset.id, requested.fileId))
    ).toEqual([{ status: "clean" }]);
  });

  it("drains its database and captures the email", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    await emitUserSignedUp(h, member.id);
    const { io, record } = fakeIo({ foa: h.db });

    const worker = createWorker(singleConfig("local"), io);
    await worker.start();
    await worker.tick();

    const captured = await h.db.select().from(capturedMessage);
    expect(captured.map((m) => [m.toAddress, m.subject])).toEqual([
      [member.email, "Welcome to Friends of Animals"],
    ]);
    expect(record.opened).toEqual([{ url: DB_URL, connections: 1 }]);
  });

  it.each(["local", "ci", "production"] as const)(
    "handles queued guardian setup deliveries in %s with the configured capability",
    async (appEnv) => {
      const h = await createHarness();
      const deps = {
        ...h.deps,
        ...fieldCryptoFor({ APP_ENV: "local", ...DEVELOPMENT_FIELD_KEYS }),
      };
      const app = createApp(deps);
      const teenEmail = "invited-teen@example.test";
      const guardianEmail = "named-guardian@example.test";
      const { account, childIds } = await guardianBuilder(deps)({
        children: [{ fullName: "Invited Teen", age: 15 }],
      });
      const parent = await h.signIn(account);
      expect(
        await app
          .as(parent)
          .inviteTeenLogin({ childId: childIds[0]!, email: teenEmail })
      ).toMatchObject({ ok: true });

      const teen = await h.signIn(await h.seed.member());
      const competition = await openToIndividuals(h);
      expect(
        await app.as(teen).registerAsIndividual({
          ...adultForm(competition, {
            fullName: "Independent Teen",
            dateOfBirth: formatIsoDate(bornYearsAgo(h.clock.now(), 15, 30)),
          }),
          guardian: {
            fullName: "Named Guardian",
            relationship: "parent",
            email: guardianEmail,
          },
        })
      ).toMatchObject({ ok: true, status: "pending_guardian" });

      const events = ["guardian.guardian_requested", "guardian.teen_invited"];
      const setupDeliveries = () =>
        h.db
          .select({
            eventType: outbox.eventType,
            status: outbox.status,
            attempts: outbox.attempts,
            lastError: outbox.lastError,
          })
          .from(outbox)
          .where(inArray(outbox.eventType, events))
          .orderBy(outbox.eventType);
      expect(await setupDeliveries()).toEqual(
        events.map((eventType) => ({
          eventType,
          status: "pending",
          attempts: 0,
          lastError: null,
        }))
      );

      const { io } = fakeIo({ foa: h.db }, { clock: h.clock });
      const worker = createWorker(
        {
          ...singleConfig(appEnv),
          siteUrl: deps.auth.baseUrl,
          fieldEncryptionKeys: DEVELOPMENT_FIELD_KEYS.FIELD_ENCRYPTION_KEYS,
          fieldHmacKey: DEVELOPMENT_FIELD_KEYS.FIELD_HMAC_KEY,
        },
        io
      );
      await worker.start();
      try {
        await worker.tick();
      } finally {
        await worker.stop();
      }

      expect(await setupDeliveries()).toEqual(
        events.map((eventType) => ({
          eventType,
          status: appEnv === "production" ? "pending" : "dispatched",
          attempts: 1,
          lastError:
            appEnv === "production"
              ? expect.stringMatching(/^EmailNotConfiguredError:/)
              : null,
        }))
      );
      const setupMessages = await h.db
        .select({ address: capturedMessage.toAddress })
        .from(capturedMessage)
        .where(inArray(capturedMessage.toAddress, [teenEmail, guardianEmail]))
        .orderBy(capturedMessage.toAddress);
      expect(setupMessages.map(({ address }) => address)).toEqual(
        appEnv === "local" ? [teenEmail, guardianEmail] : []
      );
      expect(
        await h.db
          .select({ status: guardianInvitation.status })
          .from(guardianInvitation)
      ).toEqual([{ status: "pending" }, { status: "pending" }]);
    }
  );

  it("sends to a member without a phone though it holds no field keys", async () => {
    // the dispatcher reads phone numbers with the field cipher. A ci
    // worker has no keys of its own yet, so its cipher refuses, but only
    // when a delivery needs a phone; the welcome email still goes.
    const h = await createHarness();
    const member = await h.seed.member();
    await emitUserSignedUp(h, member.id);
    const { io } = fakeIo({ foa: h.db });

    const worker = createWorker(singleConfig("ci"), io);
    await worker.start();
    await worker.tick();

    const captured = await h.db.select().from(capturedMessage);
    expect(captured.map((m) => [m.toAddress, m.subject])).toEqual([
      [member.email, "Welcome to Friends of Animals"],
    ]);
  });

  it("closes its database without starting any periodic jobs", async () => {
    const h = await createHarness();
    const { io, record } = fakeIo({ foa: h.db });
    const worker = createWorker(singleConfig(), io);
    await worker.start();
    await worker.stop();
    expect(record.ended).toEqual(["foa"]);
  });

  it("suppresses disallowed email and delivers in-app without an email provider", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    await emitUserSignedUp(h, member.id);
    const { io } = fakeIo({ foa: h.db });

    const worker = createWorker(singleConfig("production"), io);
    await worker.start();
    try {
      await worker.tick();
    } finally {
      await worker.stop();
    }

    expect(await h.db.select().from(capturedMessage)).toEqual([]);
    const [delivery] = await h.db.select().from(outbox);
    expect(delivery).toMatchObject({
      status: "dispatched",
      attempts: 1,
      lastError: null,
    });
    expect(
      await h.db.select().from(inboxItem).where(eq(inboxItem.userId, member.id))
    ).toHaveLength(1);
  });

  it("suppresses non-donation email in production even with Resend set up and delivers in-app", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    await emitUserSignedUp(h, member.id);
    const { io } = fakeIo({ foa: h.db });
    const resend = vi.fn(async () => Response.json({ id: "never" }));
    const config = workerConfig({
      APP_ENV: "production",
      WORKER_DATABASE_URL: DB_URL,
      RESEND_API_KEY: "re_synthetic_resend_key_for_tests",
      RESEND_REPLY_TO: "hello@friendsofanimals.example",
    });

    const worker = createWorker(config, { ...io, resendFetch: resend });
    await worker.start();
    try {
      await worker.tick();
      expect(resend).not.toHaveBeenCalled();
      const [delivery] = await h.db.select().from(outbox);
      expect(delivery).toMatchObject({
        status: "dispatched",
        attempts: 1,
        lastError: null,
      });
      const deliveries = await h.db
        .select({
          channel: messageDelivery.channel,
          status: messageDelivery.status,
          reason: messageDelivery.reason,
        })
        .from(messageDelivery)
        .where(eq(messageDelivery.userId, member.id))
        .orderBy(messageDelivery.channel);
      expect(deliveries).toEqual([
        { channel: "email", status: "suppressed", reason: "email_disabled" },
        { channel: "in_app", status: "sent", reason: null },
      ]);
      expect(
        await h.db
          .select()
          .from(inboxItem)
          .where(eq(inboxItem.userId, member.id))
      ).toHaveLength(1);
    } finally {
      await worker.stop();
    }
  });

  it("delivers contest email in production through Resend with RESEND_FROM when RESEND_EMAIL_SCOPE=contests", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    await emitUserSignedUp(h, member.id);
    const { io } = fakeIo({ foa: h.db }, { clock: h.clock });
    const apiKey = "re_synthetic_resend_key_for_tests";
    const replyTo = "hello@friendsofanimals.example";
    const customFrom = "Friends of Animals <contests@friendsofanimals.tech>";
    const api = new FakeResendApi(h.clock, apiKey);
    const config = workerConfig({
      APP_ENV: "production",
      WORKER_DATABASE_URL: DB_URL,
      RESEND_API_KEY: apiKey,
      RESEND_REPLY_TO: replyTo,
      RESEND_FROM: customFrom,
      RESEND_EMAIL_SCOPE: "contests",
    });

    const worker = createWorker(config, { ...io, resendFetch: api.fetch });
    await worker.start();
    try {
      await worker.tick();
      expect(api.accepted).toHaveLength(1);
      expect(api.accepted[0]?.body).toMatchObject({
        from: customFrom,
        reply_to: [replyTo],
        to: [member.email],
      });
      const deliveries = await h.db
        .select({
          channel: messageDelivery.channel,
          status: messageDelivery.status,
          reason: messageDelivery.reason,
        })
        .from(messageDelivery)
        .where(eq(messageDelivery.userId, member.id))
        .orderBy(messageDelivery.channel);
      expect(deliveries).toEqual([
        { channel: "email", status: "sent", reason: null },
        { channel: "in_app", status: "sent", reason: null },
      ]);
    } finally {
      await worker.stop();
    }
  });

  it("delivers queued guardian setup emails in production when RESEND_EMAIL_SCOPE=contests and children.individualEnabled is on", async () => {
    const h = await createHarness();
    await publishNextVersion(h, "participation");
    await publishNextVersion(h, "public_display");
    const admin = await h.signIn(await h.seed.superAdmin());
    expect(
      await h.as(admin).changeSetting({
        key: "children.individualEnabled",
        value: true,
        signOffIssue: 545,
      })
    ).toEqual({ ok: true, changed: true });
    const deps = {
      ...h.deps,
      ...fieldCryptoFor({ APP_ENV: "local", ...DEVELOPMENT_FIELD_KEYS }),
    };
    const app = createApp(deps);
    const teenEmail = "invited-teen@example.test";
    const guardianEmail = "named-guardian@example.test";
    const { account, childIds } = await guardianBuilder(deps)({
      children: [{ fullName: "Invited Teen", age: 15 }],
    });
    const parent = await h.signIn(account);
    expect(
      await app
        .as(parent)
        .inviteTeenLogin({ childId: childIds[0]!, email: teenEmail })
    ).toMatchObject({ ok: true });

    const teen = await h.signIn(await h.seed.member());
    const competition = await openToIndividuals(h);
    expect(
      await app.as(teen).registerAsIndividual({
        ...adultForm(competition, {
          fullName: "Independent Teen",
          dateOfBirth: formatIsoDate(bornYearsAgo(h.clock.now(), 15, 30)),
        }),
        guardian: {
          fullName: "Named Guardian",
          relationship: "parent",
          email: guardianEmail,
        },
      })
    ).toMatchObject({ ok: true, status: "pending_guardian" });

    const apiKey = "re_synthetic_resend_key_for_tests";
    const customFrom = "Friends of Animals <contests@friendsofanimals.tech>";
    const api = new FakeResendApi(h.clock, apiKey);
    const { io } = fakeIo({ foa: h.db }, { clock: h.clock });
    const config = workerConfig({
      APP_ENV: "production",
      WORKER_DATABASE_URL: DB_URL,
      APP_URL: deps.auth.baseUrl,
      ...DEVELOPMENT_FIELD_KEYS,
      RESEND_API_KEY: apiKey,
      RESEND_REPLY_TO: "hello@friendsofanimals.example",
      RESEND_FROM: customFrom,
      RESEND_EMAIL_SCOPE: "contests",
    });

    const worker = createWorker(config, { ...io, resendFetch: api.fetch });
    await worker.start();
    try {
      await worker.tick();
      const events = ["guardian.guardian_requested", "guardian.teen_invited"];
      expect(
        await h.db
          .select({
            eventType: outbox.eventType,
            status: outbox.status,
            lastError: outbox.lastError,
          })
          .from(outbox)
          .where(inArray(outbox.eventType, events))
          .orderBy(outbox.eventType)
      ).toEqual(
        events.map((eventType) => ({
          eventType,
          status: "dispatched",
          lastError: null,
        }))
      );
      const sentTo = api.accepted
        .flatMap((entry) => entry.body.to ?? [])
        .filter((to) => to === teenEmail || to === guardianEmail)
        .sort();
      expect(sentTo).toEqual([teenEmail, guardianEmail].sort());
      for (const entry of api.accepted) {
        expect(entry.body.from).toBe(customFrom);
      }
    } finally {
      await worker.stop();
    }
  });

  it("refunds through Razorpay test mode on the Preview rehearsal, never on Vercel Production", async () => {
    const h = await createHarness();
    const { io } = fakeIo({ foa: h.db });
    const hosted = {
      ...PREVIEW_REHEARSAL_ENV,
      WORKER_DATABASE_URL: DB_URL,
      RAZORPAY_KEY_ID: "rzp_test_1DP5mmOlF5G5ag",
      RAZORPAY_KEY_SECRET: "key-secret-for-the-test",
      RAZORPAY_WEBHOOK_SECRET: "webhook-secret-for-the-test",
    };
    const gatewayOn = (VERCEL_ENV: "preview" | "production") =>
      workerOutboxDeps(h.db, workerConfig({ ...hosted, VERCEL_ENV }), io)
        .payments.name;

    expect(gatewayOn("preview")).toBe("razorpay-test");
    expect(gatewayOn("production")).toBe("unconfigured");
  });

  it("ignores retired SES configuration and reports exhausted mail once without secrets", async () => {
    const h = await createHarness();
    await h.db
      .update(messageTemplate)
      .set({
        subject: "Thank you, {{recipient.name}}",
        body: "Hello {{recipient.name}}, thank you.",
      })
      .where(eq(messageTemplate.key, "donation.thank_you"));
    await h.db
      .update(messageRoute)
      .set({ templateKey: "donation.thank_you" })
      .where(eq(messageRoute.eventType, "identity.user_signed_up"));
    const member = await h.seed.member({
      email: "private-recipient@example.test",
    });
    await emitUserSignedUp(h, member.id);
    const { io } = fakeIo({ foa: h.db }, { clock: h.clock, errors: h.errors });
    const config = workerConfig({
      APP_ENV: "production",
      WORKER_DATABASE_URL: DB_URL,
      SES_ACCESS_KEY_ID: "retired-fixture-key",
      SES_SECRET_ACCESS_KEY: "private-synthetic-ses-secret",
      SES_FROM: "sender@example.test",
      SES_PRODUCTION_ACCESS: "true",
      SES_CONFIGURATION_SET: "retired-configuration-set",
    });
    const worker = createWorker(config, io);
    await worker.start();
    try {
      await worker.tick();
      for (const seconds of [30, 60, 120, 240]) {
        h.clock.advance({ seconds });
        await worker.tick();
      }
      await worker.tick();
      const [delivery] = await h.db.select().from(outbox);
      expect(delivery).toMatchObject({ status: "failed", attempts: 5 });
      expect(await h.db.select().from(capturedMessage)).toEqual([]);
      expect(h.errors.reported).toMatchObject([
        {
          message: "Outbox delivery exhausted retries",
          tags: {
            handler: "notifications.dispatch",
            reason: "handler_failed",
          },
          extra: { attempts: 5, deliveryId: delivery?.id },
        },
      ]);
      const reported = JSON.stringify(h.errors.reported);
      for (const value of [
        member.email,
        "retired-fixture-key",
        "private-synthetic-ses-secret",
        "sender@example.test",
        "Thank you",
      ]) {
        expect(reported).not.toContain(value);
      }
    } finally {
      await worker.stop();
    }
  });
});

const PHONE = "+919876543210" as E164Phone;

/**
 * SMS switched on in the database's settings, a welcome message by email,
 * SMS and in-app with its SMS registered, and a member with a verified
 * phone stored under the public development keys.
 */
async function welcomeBySms(h: Harness) {
  await h.settings.set("sms.enabled", true);
  await h.db
    .update(messageRoute)
    .set({ channels: ["email", "sms", "in_app"] })
    .where(eq(messageRoute.templateKey, "identity.welcome"));
  await h.db
    .update(messageTemplate)
    .set({ dltTemplateId: "1107170000000000001" })
    .where(
      and(
        eq(messageTemplate.key, "identity.welcome"),
        eq(messageTemplate.channel, "sms")
      )
    );
  const member = await h.seed.member();
  await h.db
    .update(user)
    .set({
      ...storedPhone(fieldCryptoFor({ APP_ENV: "local" }), PHONE),
      phoneVerified: true,
    })
    .where(eq(user.id, member.id));
  await emitUserSignedUp(h, member.id);
  return member;
}

describe("a worker's messages by SMS", () => {
  it.each(["production", "ci"] as const)(
    "keeps SMS independent of application email in %s",
    async (appEnv) => {
      const h = await createHarness();
      const member = await welcomeBySms(h);
      const { io } = fakeIo({ foa: h.db });
      const msg91 = vi.fn(
        async (_url: string | URL | Request, _options?: RequestInit) =>
          Response.json({ type: "success" })
      );
      const config = workerConfig({
        APP_ENV: appEnv,
        WORKER_DATABASE_URL: DB_URL,
        ...DEVELOPMENT_FIELD_KEYS,
        MSG91_AUTH_KEY: "synthetic-msg91-key",
        MSG91_OTP_TEMPLATE_ID: "otp-test",
      });
      const worker = createWorker(config, {
        ...io,
        msg91Fetch: msg91,
      });
      await worker.start();
      try {
        await worker.tick();
        const captured = await h.db.select().from(capturedMessage);
        if (appEnv === "production") {
          expect(msg91).toHaveBeenCalledTimes(1);
          const body = msg91.mock.calls[0]?.[1]?.body;
          if (typeof body !== "string") throw new Error("Expected JSON body");
          expect(JSON.parse(body)).toMatchObject({
            template_id: "1107170000000000001",
            recipients: [{ mobiles: PHONE.slice(1) }],
          });
          expect(captured).toEqual([]);
        } else {
          expect(msg91).not.toHaveBeenCalled();
          expect(captured.map((m) => m.toAddress).sort()).toEqual(
            [member.email, PHONE].sort()
          );
        }
        const [delivery] = await h.db.select().from(outbox);
        expect(delivery).toMatchObject({
          status: "dispatched",
          lastError: null,
        });
      } finally {
        await worker.stop();
      }
    }
  );

  it("texts a member while the database's settings switch SMS on", async () => {
    const h = await createHarness();
    const member = await welcomeBySms(h);
    const { io } = fakeIo({ foa: h.db });

    const worker = createWorker(singleConfig("local"), io);
    await worker.start();
    await worker.tick();

    const captured = await h.db.select().from(capturedMessage);
    const byChannel = captured
      .map((m) => [m.channel, m.toAddress])
      .sort(([a], [b]) => String(a).localeCompare(String(b)));
    expect(byChannel).toEqual([
      ["email", member.email],
      ["sms", PHONE],
    ]);
  });

  it("sends the email and the inbox item without field keys, and keeps retrying the SMS", async () => {
    const h = await createHarness();
    const member = await welcomeBySms(h);
    const { io } = fakeIo({ foa: h.db });

    const worker = createWorker(singleConfig("ci"), io);
    await worker.start();
    await worker.tick();

    const captured = await h.db.select().from(capturedMessage);
    expect(captured.map((m) => [m.channel, m.toAddress])).toEqual([
      ["email", member.email],
    ]);
    expect(
      await h.db.select().from(inboxItem).where(eq(inboxItem.userId, member.id))
    ).toHaveLength(1);
    const [delivery] = await h.db.select().from(outbox);
    expect(delivery).toMatchObject({ status: "pending", attempts: 1 });
    expect(delivery?.lastError).toContain("FIELD_ENCRYPTION_KEYS");
  });
});

describe("a worker's failed ticks", () => {
  it("are reported with the database in single mode", async () => {
    const { io, record } = fakeIo({ foa: await brokenDb() });

    const worker = createWorker(singleConfig("ci"), io);
    await worker.start();
    await worker.tick();

    expect(record.errors).toEqual([
      { error: expect.any(Error), tenant: "foa" },
    ]);
  });
});

/** The worker's config for `appEnv`, with R2 configured to `bucket`. */
function r2Config(appEnv: "local" | "ci", bucket: string): WorkerConfig {
  return {
    ...singleConfig(appEnv),
    r2: {
      accountId: "unused",
      accessKeyId: "unused",
      secretAccessKey: "unused",
      bucket,
    },
  };
}

describe("drain storage namespace isolation", () => {
  it.each([
    { appEnv: "ci", prefix: "ci/", otherPrefix: "local/" },
    { appEnv: "local", prefix: "local/", otherPrefix: "ci/" },
  ] as const)(
    "clears staged entry bytes only under $prefix in the configured bucket",
    async ({ appEnv, prefix, otherPrefix }) => {
      const h = await createHarness();
      const fileId = uuidv7(h.clock.now());
      const staged = {
        bucket: "nonprod-files",
        key: `${prefix}incoming/${fileId}`,
      };
      const other = {
        bucket: staged.bucket,
        key: `${otherPrefix}incoming/${fileId}`,
      };
      const otherBucket = { bucket: "other-files", key: staged.key };
      const body = readMediaFixture("gpsJpeg");
      for (const ref of [staged, other, otherBucket]) {
        await h.storage.write({ ...ref, body, contentType: "image/jpeg" });
      }
      await emit(h.db, h.clock, {
        type: "entry.sweep_staged_upload",
        aggregate: { type: "file_asset", id: fileId },
        payload: { fileId },
      });
      const { io } = fakeIo(
        { foa: h.db },
        { clock: h.clock, storage: h.storage }
      );
      const deps = workerOutboxDeps(h.db, r2Config(appEnv, staged.bucket), io);
      await drainUntilIdle(deps);
      expect(await h.storage.head(staged)).toBeNull();
      expect(await h.storage.head(other)).toMatchObject({
        sizeBytes: body.length,
      });
      expect(await h.storage.head(otherBucket)).toMatchObject({
        sizeBytes: body.length,
      });
    }
  );

  it("refuses a delayed staged-upload sweep before deleting anything when the worker has no storage prefix", async () => {
    const h = await createHarness();
    const bucket = "nonprod-files";
    const fileId = uuidv7(h.clock.now());
    const deleteObject = vi.spyOn(h.storage, "delete");
    await emit(h.db, h.clock, {
      type: "entry.sweep_staged_upload",
      aggregate: { type: "file_asset", id: fileId },
      payload: { fileId },
    });
    const { io } = fakeIo(
      { foa: h.db },
      { clock: h.clock, storage: h.storage }
    );
    const deps = workerOutboxDeps(h.db, r2Config("ci", bucket), io);
    await drainUntilIdle({
      ...deps,
      files: { ...deps.files, keyPrefix: null },
    });
    expect(deleteObject).not.toHaveBeenCalled();
    const [sweep] = await h.db
      .select()
      .from(outbox)
      .where(eq(outbox.aggregateId, fileId));
    expect(sweep).toMatchObject({
      handler: "entries.sweep_staged_upload",
      status: "pending",
      attempts: 1,
      lastError: "Error: The database has no entry staging prefix",
    });
  });

  it.each(["staging key", "original key", "bucket", "unknown prefix"])(
    "leaves both entry objects alone when primary expiry refuses the storage scope (%s)",
    async (mismatch) => {
      const h = await createHarness();
      const participant = await confirmedAdult(h);
      const bucket = "nonprod-files";
      const prefix = "ci/";
      const app = createApp({
        ...h.deps,
        files: {
          ...h.deps.files,
          appEnv: "local",
          bucket,
          keyPrefix: prefix,
        },
      }).as(participant.actor);
      const grant = await app.startEntryUpload({
        registrationId: participant.registrationId,
        discipline: "photography",
        file: { name: "fixture.jpg", type: "image/jpeg", size: PHOTO.length },
      });
      if (!grant.ok) throw new Error(grant.error);

      const storedBucket = mismatch === "bucket" ? "other-files" : bucket;
      const stagedPrefix = mismatch === "staging key" ? "local/" : prefix;
      const originalPrefix = mismatch === "original key" ? "local/" : prefix;
      const staged = {
        bucket: storedBucket,
        key: `${stagedPrefix}incoming/${grant.fileId}`,
      };
      const original = {
        bucket: storedBucket,
        key: `${originalPrefix}entry_image/${grant.fileId}`,
      };
      for (const ref of [staged, original]) {
        await h.storage.write({
          ...ref,
          body: PHOTO,
          contentType: "image/jpeg",
        });
      }
      // Model inconsistent metadata in the isolated fixture database.
      await h.db
        .update(entryUploadGrant)
        .set({ uploadKey: staged.key })
        .where(eq(entryUploadGrant.fileAssetId, grant.fileId));
      await h.db
        .update(fileAsset)
        .set({ bucket: storedBucket, storageKey: original.key })
        .where(eq(fileAsset.id, grant.fileId));

      const { io } = fakeIo(
        { foa: h.db },
        { clock: h.clock, storage: h.storage }
      );
      const deps = workerOutboxDeps(h.db, r2Config("ci", bucket), io);
      h.clock.set(grant.expiresAt);
      await drainUntilIdle(
        mismatch === "unknown prefix"
          ? { ...deps, files: { ...deps.files, keyPrefix: null } }
          : deps
      );
      expect(await h.storage.head(staged)).toMatchObject({
        sizeBytes: PHOTO.length,
      });
      expect(await h.storage.head(original)).toMatchObject({
        sizeBytes: PHOTO.length,
      });
      const [expiry] = await h.db
        .select({
          status: outbox.status,
          attempts: outbox.attempts,
          lastError: outbox.lastError,
        })
        .from(outbox)
        .where(
          and(
            eq(outbox.handler, "entries.expire_upload_grant"),
            eq(outbox.aggregateId, grant.fileId)
          )
        );
      expect(expiry).toMatchObject({
        status: "pending",
        attempts: 1,
        lastError:
          mismatch === "unknown prefix"
            ? "Error: The database has no entry staging prefix"
            : "Error: Entry upload does not match the worker storage namespace",
      });
    }
  );
});

const JPEG = readMediaFixture("gpsJpeg");

it("expires entry uploads from the same local disk store as the app", async () => {
  const h = await createHarness();
  const participant = await confirmedAdult(h);
  const root = await mkdtemp(join(tmpdir(), "entry-worker-storage-"));
  const siteUrl = "http://localhost:3000";
  const config = { ...singleConfig(), siteUrl };
  const disk = localDiskStorageFor(
    { APP_ENV: "local", APP_URL: siteUrl },
    root
  )!;
  const bucket = "local";
  const app = createApp({
    ...h.deps,
    storage: disk,
    files: { ...h.deps.files, bucket },
  }).as(participant.actor);
  const { io } = fakeIo(
    { foa: h.db },
    {
      clock: h.clock,
      storage: workerStorage(config, root),
    }
  );
  const worker = createWorker(config, io);
  try {
    const grant = await app.startEntryUpload({
      registrationId: participant.registrationId,
      discipline: "photography",
      file: { name: "fixture.jpg", type: "image/jpeg", size: PHOTO.length },
    });
    if (!grant.ok) throw new Error(grant.error);
    const staged = { bucket, key: `local/incoming/${grant.fileId}` };
    expect(
      await disk.receive(
        grant.uploadUrl,
        new Headers({
          ...grant.headers,
          "Content-Length": String(PHOTO.length),
        }),
        new Blob([Uint8Array.from(PHOTO)]).stream()
      )
    ).toEqual({ ok: true });
    expect(await disk.head(staged)).toMatchObject({ sizeBytes: PHOTO.length });

    h.clock.set(grant.expiresAt);
    await worker.start();
    await worker.tick();

    expect(await disk.head(staged)).toBeNull();
  } finally {
    await worker.stop();
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * `count` JPEGs one member uploads, scanned clean (the Scan queue, as the
 * local drain route does), so each has a media job waiting.
 */
async function cleanImages(h: Harness, count = 1): Promise<string[]> {
  const owner = await h.signIn(await h.seed.member());
  const ids: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const requested = await h.as(owner).requestUpload({
      purpose: "test_upload",
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
    });
    if (!requested.ok) throw new Error(`refused: ${requested.error}`);
    const stored = await h.storage.put(
      requested.uploadUrl,
      JPEG,
      requested.headers
    );
    if (!stored.ok) throw new Error(`not stored: ${stored.error}`);
    const completed = await h
      .as(owner)
      .completeUpload({ fileId: requested.fileId });
    if (!completed.ok) throw new Error(`not completed: ${completed.error}`);
    ids.push(requested.fileId);
  }
  await drainUntilIdle(h.deps, { queue: ["default", "scan"] });
  return ids;
}

describe("worker-media", () => {
  it("makes each clean image's derivatives, and runs nothing else", async () => {
    const h = await createHarness();
    const [fileId] = await cleanImages(h);
    const member = await h.seed.member();
    await emitUserSignedUp(h, member.id);
    const { io, record } = fakeIo(
      { foa: h.db },
      {
        storage: h.storage,
        media: h.media,
      }
    );

    const worker = createWorker(MEDIA_CONFIG, io);
    await worker.start();
    await worker.tick();
    await worker.stop();

    expect(
      await h.db
        .select({
          file: fileProcessing.fileAssetId,
          status: fileProcessing.status,
        })
        .from(fileProcessing)
    ).toEqual([{ file: fileId, status: "done" }]);
    expect(
      await h.db
        .select({ kind: fileDerivative.kind })
        .from(fileDerivative)
        .orderBy(fileDerivative.kind)
    ).toEqual([{ kind: "display_1600" }, { kind: "thumb_320" }]);
    expect(record.mediaMade).toEqual([{ timeoutSeconds: 90 }]);
    // The welcome email is the default workers' to send.
    expect(
      await h.db
        .select({ status: outbox.status })
        .from(outbox)
        .where(eq(outbox.handler, "notifications.dispatch"))
    ).toEqual([{ status: "pending" }]);
    expect(await h.db.select().from(capturedMessage)).toEqual([]);
  });

  it("makes one image per tick", async () => {
    const h = await createHarness();
    await cleanImages(h, 2);
    const { io } = fakeIo(
      { foa: h.db },
      {
        storage: h.storage,
        media: h.media,
      }
    );
    const statuses = async () =>
      (
        await h.db
          .select({ status: fileProcessing.status })
          .from(fileProcessing)
      )
        .map(({ status }) => status)
        .sort();

    const worker = createWorker(MEDIA_CONFIG, io);
    await worker.start();
    await worker.tick();
    expect(await statuses()).toEqual(["done", "queued"]);

    await worker.tick();
    expect(await statuses()).toEqual(["done", "done"]);
    await worker.stop();
  });
});

describe("a worker delivering a coordinator invitation", () => {
  const TEACHER = "t@school.test";
  const KEYS = {
    fieldEncryptionKeys: `1:${Buffer.alloc(32, 7).toString("base64")}`,
    fieldHmacKey: Buffer.alloc(32, 9).toString("base64"),
  };

  /** An invitation stored under the worker's keys, as its app stores it. */
  async function invite(h: Harness) {
    const { institution, admin } = await seedInstitution(h, {
      name: "Green Valley School",
    });
    const actor = await h.signIn(admin);
    const app = createApp({
      ...h.deps,
      ...fieldCryptoFor({
        APP_ENV: "ci",
        FIELD_ENCRYPTION_KEYS: KEYS.fieldEncryptionKeys,
        FIELD_HMAC_KEY: KEYS.fieldHmacKey,
      }),
    });
    const result = await app.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: TEACHER,
    });
    expect(result.ok).toBe(true);
  }

  async function capturedFor(h: Harness, address: string) {
    return h.db
      .select()
      .from(capturedMessage)
      .where(eq(capturedMessage.toAddress, address));
  }

  it("sends its link under APP_URL, read with the worker's field keys", async () => {
    const h = await createHarness();
    await invite(h);
    const { io } = fakeIo({ foa: h.db });

    const worker = createWorker(
      {
        ...singleConfig("ci"),
        ...KEYS,
        siteUrl: "https://ci.foa.test",
      },
      io
    );
    await worker.start();
    await worker.tick();

    const [message, ...more] = await capturedFor(h, TEACHER);
    expect(more).toEqual([]);
    expect(message?.subject).toBe(
      "Join Green Valley School as a coordinator on Friends of Animals"
    );
    expect(message?.bodyText).toMatch(
      /\nhttps:\/\/ci\.foa\.test\/invitations\/[A-Za-z0-9_-]{43}\n/
    );
  });

  it("keeps it waiting, to retry, while the worker has no APP_URL or keys", async () => {
    const h = await createHarness();
    await invite(h);
    const { io } = fakeIo({ foa: h.db });

    const worker = createWorker(singleConfig("ci"), io);
    await worker.start();
    await worker.tick();

    expect(await capturedFor(h, TEACHER)).toEqual([]);
    const [delivery] = await h.db
      .select()
      .from(outbox)
      .where(eq(outbox.handler, "institutions.send_coordinator_invitation"));
    expect(delivery).toMatchObject({ status: "pending", attempts: 1 });
    expect(delivery?.lastError).not.toContain(TEACHER);
  });
});
