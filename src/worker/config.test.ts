import { describe, expect, it } from "vitest";

import { workerStorage } from "./storage";
import { localWorkerConfig, withPassword, workerConfig } from "./config";

const PROD_URL = "postgres://foa_worker:s3cret-pw@10.112.12.10:5432/foa";

describe("workerConfig", () => {
  it("serves one database, with the defaults", () => {
    expect(
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: PROD_URL,
      })
    ).toEqual({
      databaseUrl: PROD_URL,
      database: "foa",
      appEnv: "production",
      identity: {
        worker: "worker-prod",
        environment: "production",
        version: "dev",
      },
      pollMs: 5_000,
      connectionsPerDatabase: 1,
      passwordFile: undefined,
      queue: { name: "default" },
      r2: undefined,
      clamd: { CLAMD_HOST: undefined, CLAMD_PORT: 3310 },
    });
  });

  it("reads Razorpay's keys for refunds (#80), all three or none", () => {
    const base = {
      APP_ENV: "production",
      WORKER_DATABASE_URL: PROD_URL,
    };
    const keys = {
      RAZORPAY_KEY_ID: "rzp_live_1DP5mmOlF5G5ag",
      RAZORPAY_KEY_SECRET: "key-secret-for-the-test",
      RAZORPAY_WEBHOOK_SECRET: "webhook-secret-for-the-test",
    };

    expect(workerConfig({ ...base, ...keys }).razorpay).toEqual({
      keyId: keys.RAZORPAY_KEY_ID,
      keySecret: keys.RAZORPAY_KEY_SECRET,
      webhookSecret: keys.RAZORPAY_WEBHOOK_SECRET,
    });
    expect(workerConfig(base).razorpay).toBeUndefined();
    expect(() =>
      workerConfig({ ...base, RAZORPAY_KEY_ID: keys.RAZORPAY_KEY_ID })
    ).toThrow(/RAZORPAY_KEY_SECRET/);
  });

  it("passes SES only after production access is approved and reads configured MSG91", () => {
    const base = {
      APP_ENV: "production",
      WORKER_DATABASE_URL: PROD_URL,
    };
    const providers = {
      SES_REGION: "ap-south-1",
      SES_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
      SES_SECRET_ACCESS_KEY: "synthetic-secret",
      SES_FROM: "FOA <sender@example.test>",
      SES_CONFIGURATION_SET: "notifications-test",
      MSG91_AUTH_KEY: "synthetic-msg91-key",
      MSG91_OTP_TEMPLATE_ID: "otp-test",
      MSG91_COORDINATOR_INVITATION_TEMPLATE_ID: "coordinator-test",
    };
    const config = workerConfig({
      ...base,
      ...providers,
      SES_PRODUCTION_ACCESS: "true",
    });
    expect(config.ses).toEqual({
      SES_REGION: providers.SES_REGION,
      SES_ACCESS_KEY_ID: providers.SES_ACCESS_KEY_ID,
      SES_SECRET_ACCESS_KEY: providers.SES_SECRET_ACCESS_KEY,
      SES_FROM: providers.SES_FROM,
      SES_CONFIGURATION_SET: providers.SES_CONFIGURATION_SET,
      SES_PRODUCTION_ACCESS: true,
    });
    expect(config.msg91).toEqual({
      authKey: providers.MSG91_AUTH_KEY,
      otpTemplateId: providers.MSG91_OTP_TEMPLATE_ID,
      coordinatorInvitationTemplateId:
        providers.MSG91_COORDINATOR_INVITATION_TEMPLATE_ID,
    });
    expect(workerConfig({ ...base, ...providers }).ses).toBeUndefined();
    expect(
      workerConfig({
        ...base,
        ...providers,
        SES_CONFIGURATION_SET: undefined,
        SES_PRODUCTION_ACCESS: "true",
      }).ses
    ).toBeUndefined();
    expect(workerConfig(base).ses).toBeUndefined();
    expect(workerConfig(base).msg91).toBeUndefined();
    expect(() =>
      workerConfig({ ...base, SES_ACCESS_KEY_ID: providers.SES_ACCESS_KEY_ID })
    ).toThrow(/SES_SECRET_ACCESS_KEY/);
  });

  it("names the worker after its environment", () => {
    const name = (APP_ENV: string) =>
      workerConfig({
        APP_ENV,
        WORKER_DATABASE_URL: PROD_URL,
      }).identity.worker;

    expect(name("ci")).toBe("worker-ci");
    expect(name("local")).toBe("worker-local");
  });

  it("runs worker-media on the media queue, with a time limit per job", () => {
    expect(
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: PROD_URL,
        WORKER_QUEUE: "media",
        MEDIA_TIMEOUT_SECONDS: "90",
      })
    ).toMatchObject({
      queue: { name: "media", timeoutSeconds: 90 },
      identity: { worker: "worker-media", environment: "production" },
    });
  });

  it("gives a media job 60 seconds unless told otherwise", () => {
    const media = (APP_ENV: string) =>
      workerConfig({
        APP_ENV,
        WORKER_DATABASE_URL: PROD_URL,
        WORKER_QUEUE: "media",
      });

    expect(media("ci")).toMatchObject({
      queue: { name: "media", timeoutSeconds: 60 },
      identity: { worker: "worker-media-ci" },
    });
    expect(media("local").identity.worker).toBe("worker-media-local");
  });

  it("refuses a media job time limit its outbox lease can't cover", () => {
    // The relay's lease is 5 minutes; the job also reads and writes
    // storage inside it.
    for (const MEDIA_TIMEOUT_SECONDS of ["0", "241", "soon"]) {
      expect(() =>
        workerConfig({
          APP_ENV: "production",
          WORKER_DATABASE_URL: PROD_URL,
          WORKER_QUEUE: "media",
          MEDIA_TIMEOUT_SECONDS,
        })
      ).toThrow(/MEDIA_TIMEOUT_SECONDS/);
    }
    expect(() =>
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: PROD_URL,
        WORKER_QUEUE: "scans",
      })
    ).toThrow(/WORKER_QUEUE/);
  });

  it("runs locally against DIRECT_URL by default", () => {
    const local = "postgres://foa:foa@localhost:5432/foa";

    const config = workerConfig({ APP_ENV: "local", DIRECT_URL: local });

    expect(config).toMatchObject({
      databaseUrl: local,
      database: "foa",
      appEnv: "local",
    });
  });

  it("falls back to DIRECT_URL only on a local run", () => {
    expect(() => workerConfig({ APP_ENV: "ci", DIRECT_URL: PROD_URL })).toThrow(
      /WORKER_DATABASE_URL/
    );
  });

  it("treats empty variables as unset", () => {
    expect(() =>
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: "",
      })
    ).toThrow(/WORKER_DATABASE_URL/);
  });

  it("caps each database at two connections", () => {
    expect(() =>
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: PROD_URL,
        WORKER_CONNECTIONS_PER_DATABASE: "3",
      })
    ).toThrow(/WORKER_CONNECTIONS_PER_DATABASE/);
  });

  it("refuses unknown environments and non-Postgres URLs", () => {
    for (const APP_ENV of ["prod", "preview", "staging"]) {
      expect(() =>
        workerConfig({ APP_ENV, WORKER_DATABASE_URL: PROD_URL })
      ).toThrow(/APP_ENV/);
    }
    expect(() =>
      workerConfig({
        APP_ENV: "prod",
        WORKER_DATABASE_URL: PROD_URL,
      })
    ).toThrow(/APP_ENV/);
    expect(() =>
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: "https://example.test/foa",
      })
    ).toThrow(/WORKER_DATABASE_URL/);
  });

  it("never repeats a URL, and so its password, in an error", () => {
    let message = "";
    try {
      workerConfig({
        APP_ENV: "production",
        WORKER_DATABASE_URL: "mysql://u:s3cret-pw@db/foa",
      });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/WORKER_DATABASE_URL/);
    expect(message).not.toContain("s3cret-pw");
  });
});

describe("the worker's error tracking setting", () => {
  const DSN = "https://abc123@o1.ingest.us.sentry.io/4507";
  const ciRun = {
    APP_ENV: "ci",
    WORKER_DATABASE_URL: PROD_URL,
  };

  it("is off without SENTRY_DSN", () => {
    expect(workerConfig(ciRun).sentryDsn).toBeUndefined();
  });

  it("sends to SENTRY_DSN", () => {
    expect(workerConfig({ ...ciRun, SENTRY_DSN: DSN }).sentryDsn).toBe(DSN);
  });

  it("refuses a malformed SENTRY_DSN without repeating it", () => {
    const bad = "https://sentry.example.test/not-a-project";
    let message = "";
    try {
      workerConfig({ ...ciRun, SENTRY_DSN: bad });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/^Error: Invalid environment/);
    expect(message).toMatch(/SENTRY_DSN/);
    expect(message).not.toContain(bad);
  });
});

describe("the worker's links and field keys (#74)", () => {
  const ciRun = {
    APP_ENV: "ci",
    WORKER_DATABASE_URL: PROD_URL,
  };
  const FIELD_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`;
  const HMAC_KEY = Buffer.alloc(32, 9).toString("base64");

  it("reads the site's URL and the field keys, as the app has them", () => {
    const config = workerConfig({
      ...ciRun,
      APP_URL: "https://ciRun.foa.test",
      FIELD_ENCRYPTION_KEYS: FIELD_KEYS,
      FIELD_HMAC_KEY: HMAC_KEY,
    });

    expect(config).toMatchObject({
      siteUrl: "https://ciRun.foa.test",
      fieldEncryptionKeys: FIELD_KEYS,
      fieldHmacKey: HMAC_KEY,
    });
  });

  it("links to http://localhost:3000 on a local run without APP_URL, and nowhere elsewhere", () => {
    const local = "postgres://foa:foa@localhost:5432/foa";

    expect(workerConfig({ APP_ENV: "local", DIRECT_URL: local }).siteUrl).toBe(
      "http://localhost:3000"
    );
    expect(workerConfig(ciRun).siteUrl).toBeUndefined();
    expect(workerConfig(ciRun).fieldEncryptionKeys).toBeUndefined();
  });

  it("refuses a malformed APP_URL or field key without repeating the key", () => {
    const badRing = "1:c2VjcmV0LXJpbmc=";
    const badHmac = "c2VjcmV0LWhtYWM=";
    let message = "";
    try {
      workerConfig({
        ...ciRun,
        APP_URL: "ftp://ciRun.foa.test",
        FIELD_ENCRYPTION_KEYS: badRing,
        FIELD_HMAC_KEY: badHmac,
      });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/APP_URL/);
    expect(message).toMatch(/FIELD_ENCRYPTION_KEYS/);
    expect(message).toMatch(/FIELD_HMAC_KEY/);
    expect(message).not.toContain(badRing);
    expect(message).not.toContain(badHmac.slice(0, 12));
  });
});

describe("withPassword", () => {
  it("puts the password from the password file into the database URL", () => {
    const config = workerConfig({
      APP_ENV: "ci",
      WORKER_DATABASE_URL: "postgres://foa_worker@localhost:5432/foa",
    });

    expect(withPassword(config, "0a1b2c\n")).toMatchObject({
      databaseUrl: "postgres://foa_worker:0a1b2c@localhost:5432/foa",
      database: "foa",
    });
  });
});

describe("the worker's malware scan settings", () => {
  const production = {
    APP_ENV: "production",
    WORKER_DATABASE_URL: PROD_URL,
  };
  const R2 = {
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "worker-access-key-id",
    R2_SECRET_ACCESS_KEY: "worker-s3cret-access-key",
    R2_BUCKET: "foa-files",
  };

  it("keeps local R2 and clamd adapters configurable", () => {
    const config = workerConfig({
      ...production,
      APP_ENV: "local",
      ...Object.fromEntries(
        Object.entries(R2).map(([name, value]) => [`WORKER_${name}`, value])
      ),
      CLAMD_HOST: "clamav",
      CLAMD_PORT: "3311",
    });

    expect(config.r2).toEqual({
      bucket: "foa-files",
      accountId: R2.R2_ACCOUNT_ID,
      accessKeyId: R2.R2_ACCESS_KEY_ID,
      secretAccessKey: R2.R2_SECRET_ACCESS_KEY,
    });
    expect(config.clamd).toEqual({ CLAMD_HOST: "clamav", CLAMD_PORT: 3311 });
  });

  it("does not activate production R2, clamd or Gotenberg even if configured", () => {
    const config = workerConfig({
      ...production,
      ...R2,
      CLAMD_HOST: "clamav",
      GOTENBERG_URL: "https://gotenberg.example.test",
    });
    expect(config.r2).toBeUndefined();
    expect(config.clamd.CLAMD_HOST).toBeUndefined();
    expect(config.gotenbergUrl).toBeUndefined();
  });

  it("has neither without their variables, so every scan fails", () => {
    const config = workerConfig(production);

    expect(config.r2).toBeUndefined();
    expect(config.clamd.CLAMD_HOST).toBeUndefined();
  });

  it("disables a partial hosted storage profile without blocking normal jobs", () => {
    expect(
      workerConfig({
        ...production,
        R2_PRIVATE_STORAGE_ENABLED: "true",
        WORKER_R2_SECRET_ACCESS_KEY: R2.R2_SECRET_ACCESS_KEY,
      }).r2
    ).toBeUndefined();
  });

  it("names every problem at once, the worker's own included", () => {
    let message = "";
    try {
      workerConfig({ APP_ENV: "production", CLAMD_PORT: "70000" });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/WORKER_DATABASE_URL/);
    expect(message).toMatch(/CLAMD_PORT/);
  });
});

it("only permits the polling process against a local single database", () => {
  expect(() =>
    localWorkerConfig({ APP_ENV: "production", WORKER_DATABASE_URL: PROD_URL })
  ).toThrow("runs only locally");
  expect(() =>
    localWorkerConfig({ APP_ENV: "ci", WORKER_DATABASE_URL: PROD_URL })
  ).toThrow("runs only locally");
  expect(
    localWorkerConfig({
      APP_ENV: "local",
      DIRECT_URL: "postgres://foa@localhost/foa",
    })
  ).toMatchObject({ database: "foa", appEnv: "local" });
});

it("refuses a deployed database even when APP_ENV has been changed to local", () => {
  expect(() =>
    localWorkerConfig({ APP_ENV: "local", WORKER_DATABASE_URL: PROD_URL })
  ).toThrow("requires a local development database");
  expect(() =>
    localWorkerConfig({
      APP_ENV: "local",
      WORKER_DATABASE_URL: "postgres://foa_worker@localhost/foa",
    })
  ).toThrow("requires a local development database");
});

it("uses independent scoped private storage credentials in the hosted workers", async () => {
  const base = {
    APP_ENV: "production",
    WORKER_DATABASE_URL: PROD_URL,
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "app-key",
    R2_SECRET_ACCESS_KEY: "app-secret",
    R2_BUCKET: "foa-files",
    WORKER_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    WORKER_R2_ACCESS_KEY_ID: "worker-key",
    WORKER_R2_SECRET_ACCESS_KEY: "worker-secret",
    WORKER_R2_BUCKET: "foa-files",
    MEDIA_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    MEDIA_R2_ACCESS_KEY_ID: "media-key",
    MEDIA_R2_SECRET_ACCESS_KEY: "media-secret",
    MEDIA_R2_BUCKET: "foa-files",
    R2_PRIVATE_STORAGE_ENABLED: "true",
  };
  for (const [scope, accessKey] of [
    ["default", "worker-key"],
    ["media", "media-key"],
  ] as const) {
    const storage = workerStorage(
      workerConfig({ ...base, WORKER_QUEUE: scope })
    );
    const { url } = await storage.presignPut({
      bucket: base.R2_BUCKET,
      key: "synthetic",
      contentType: "image/jpeg",
      contentLength: 3,
      expiresInSeconds: 60,
    });
    expect(
      new URL(url).searchParams.get("X-Amz-Credential")?.split("/")[0]
    ).toBe(accessKey);
  }
  expect(
    workerConfig({ ...base, WORKER_R2_BUCKET: "wrong-bucket" }).r2
  ).toBeUndefined();
  expect(workerConfig(base).r2).toMatchObject({
    accessKeyId: "worker-key",
    secretAccessKey: "worker-secret",
  });
  expect(workerConfig({ ...base, WORKER_QUEUE: "media" }).r2).toMatchObject({
    accessKeyId: "media-key",
    secretAccessKey: "media-secret",
  });
  expect(
    workerConfig({
      ...base,
      WORKER_QUEUE: "media",
      MEDIA_R2_ACCOUNT_ID: undefined,
      MEDIA_R2_BUCKET: undefined,
      MEDIA_R2_ACCESS_KEY_ID: undefined,
      MEDIA_R2_SECRET_ACCESS_KEY: undefined,
    }).r2
  ).toBeUndefined();
  expect(
    workerConfig({ ...base, R2_PRIVATE_STORAGE_ENABLED: undefined }).r2
  ).toBeUndefined();
  expect(
    workerConfig({
      ...base,
      MEDIA_R2_ACCESS_KEY_ID: base.WORKER_R2_ACCESS_KEY_ID,
    }).r2
  ).toBeUndefined();
  expect(
    workerConfig({
      ...base,
      WORKER_QUEUE: "media",
      MEDIA_R2_SECRET_ACCESS_KEY: base.R2_SECRET_ACCESS_KEY,
    }).r2
  ).toBeUndefined();
});
