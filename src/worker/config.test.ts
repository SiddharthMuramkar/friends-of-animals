import { describe, expect, it } from "vitest";

import { localWorkerConfig, withPassword, workerConfig } from "./config";

const PROD_URL = "postgres://foa_worker:s3cret-pw@10.112.12.10:5432/foa";
const ADMIN_URL =
  "postgres://nonprod_worker:s3cret-pw@10.112.12.11:5432/postgres";

describe("workerConfig", () => {
  it("serves one database in single mode, with the defaults", () => {
    expect(
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV: "production",
        WORKER_DATABASE_URL: PROD_URL,
      })
    ).toEqual({
      mode: "single",
      databaseUrl: PROD_URL,
      database: "foa",
      appEnv: "production",
      identity: {
        worker: "worker-prod",
        environment: "production",
        version: "dev",
      },
      pollMs: 5_000,
      discoveryMs: 60_000,
      connectionsPerDatabase: 1,
      heartbeatFile: "/tmp/foa-worker-heartbeat",
      passwordFile: undefined,
      queue: { name: "default" },
      r2: undefined,
      clamd: { CLAMD_HOST: undefined, CLAMD_PORT: 3310 },
    });
  });

  it("serves the preview databases in preview mode", () => {
    expect(
      workerConfig({
        WORKER_MODE: "preview",
        APP_ENV: "preview",
        WORKER_ADMIN_URL: ADMIN_URL,
        WORKER_POLL_SECONDS: "10",
        WORKER_DISCOVERY_SECONDS: "30",
        WORKER_CONNECTIONS_PER_DATABASE: "2",
        WORKER_HEARTBEAT_FILE: "/run/worker/heartbeat",
        WORKER_VERSION: "9af49ce",
        WORKER_PASSWORD_FILE: "/run/secrets/db_password",
      })
    ).toEqual({
      mode: "preview",
      adminUrl: ADMIN_URL,
      appEnv: "preview",
      identity: {
        worker: "worker-preview",
        environment: "preview",
        version: "9af49ce",
      },
      pollMs: 10_000,
      discoveryMs: 30_000,
      connectionsPerDatabase: 2,
      heartbeatFile: "/run/worker/heartbeat",
      passwordFile: "/run/secrets/db_password",
      queue: { name: "default" },
      r2: undefined,
      clamd: { CLAMD_HOST: undefined, CLAMD_PORT: 3310 },
    });
  });

  it("reads Razorpay's keys for refunds (#80), all three or none", () => {
    const base = {
      WORKER_MODE: "single",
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
    });
    expect(config.msg91).toEqual({
      authKey: providers.MSG91_AUTH_KEY,
      otpTemplateId: providers.MSG91_OTP_TEMPLATE_ID,
      coordinatorInvitationTemplateId:
        providers.MSG91_COORDINATOR_INVITATION_TEMPLATE_ID,
    });
    expect(workerConfig({ ...base, ...providers }).ses).toBeUndefined();
    expect(workerConfig(base).ses).toBeUndefined();
    expect(workerConfig(base).msg91).toBeUndefined();
    expect(() =>
      workerConfig({ ...base, SES_ACCESS_KEY_ID: providers.SES_ACCESS_KEY_ID })
    ).toThrow(/SES_SECRET_ACCESS_KEY/);
  });

  it("names the worker after its environment", () => {
    const name = (APP_ENV: string) =>
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV,
        WORKER_DATABASE_URL: PROD_URL,
      }).identity.worker;

    expect(name("staging")).toBe("worker-staging");
    expect(name("local")).toBe("worker-local");
  });

  it("runs worker-media on the media queue, with a time limit per job", () => {
    expect(
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV: "production",
        WORKER_DATABASE_URL: PROD_URL,
        WORKER_QUEUE: "media",
        MEDIA_TIMEOUT_SECONDS: "90",
      })
    ).toMatchObject({
      mode: "single",
      queue: { name: "media", timeoutSeconds: 90 },
      identity: { worker: "worker-media", environment: "production" },
    });
  });

  it("gives a media job 60 seconds unless told otherwise", () => {
    const media = (APP_ENV: string) =>
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV,
        WORKER_DATABASE_URL: PROD_URL,
        WORKER_QUEUE: "media",
      });

    expect(media("staging")).toMatchObject({
      queue: { name: "media", timeoutSeconds: 60 },
      identity: { worker: "worker-media-staging" },
    });
    expect(media("local").identity.worker).toBe("worker-media-local");
  });

  it("refuses a media job time limit its outbox lease can't cover", () => {
    // The relay's lease is 5 minutes; the job also reads and writes
    // storage inside it.
    for (const MEDIA_TIMEOUT_SECONDS of ["0", "241", "soon"]) {
      expect(() =>
        workerConfig({
          WORKER_MODE: "single",
          APP_ENV: "production",
          WORKER_DATABASE_URL: PROD_URL,
          WORKER_QUEUE: "media",
          MEDIA_TIMEOUT_SECONDS,
        })
      ).toThrow(/MEDIA_TIMEOUT_SECONDS/);
    }
    expect(() =>
      workerConfig({
        WORKER_MODE: "single",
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
      mode: "single",
      databaseUrl: local,
      database: "foa",
      appEnv: "local",
    });
  });

  it("falls back to DIRECT_URL only on a local run", () => {
    expect(() =>
      workerConfig({ APP_ENV: "staging", DIRECT_URL: PROD_URL })
    ).toThrow(/WORKER_DATABASE_URL/);
  });

  it("treats empty variables as unset", () => {
    expect(() =>
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV: "production",
        WORKER_DATABASE_URL: "",
      })
    ).toThrow(/WORKER_DATABASE_URL/);
  });

  it("refuses a preview worker without the admin connection", () => {
    expect(() =>
      workerConfig({ WORKER_MODE: "preview", APP_ENV: "preview" })
    ).toThrow(/WORKER_ADMIN_URL/);
  });

  it("refuses to mix up preview mode and the preview environment", () => {
    expect(() =>
      workerConfig({
        WORKER_MODE: "preview",
        APP_ENV: "staging",
        WORKER_ADMIN_URL: ADMIN_URL,
      })
    ).toThrow(/APP_ENV/);
    expect(() =>
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV: "preview",
        WORKER_DATABASE_URL: PROD_URL,
      })
    ).toThrow(/WORKER_MODE/);
  });

  it("caps each database at two connections", () => {
    expect(() =>
      workerConfig({
        WORKER_MODE: "preview",
        APP_ENV: "preview",
        WORKER_ADMIN_URL: ADMIN_URL,
        WORKER_CONNECTIONS_PER_DATABASE: "3",
      })
    ).toThrow(/WORKER_CONNECTIONS_PER_DATABASE/);
  });

  it("refuses unknown modes, environments and non-Postgres URLs", () => {
    expect(() =>
      workerConfig({ WORKER_MODE: "all", APP_ENV: "local" })
    ).toThrow(/WORKER_MODE/);
    expect(() =>
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV: "prod",
        WORKER_DATABASE_URL: PROD_URL,
      })
    ).toThrow(/APP_ENV/);
    expect(() =>
      workerConfig({
        WORKER_MODE: "single",
        APP_ENV: "production",
        WORKER_DATABASE_URL: "https://example.test/foa",
      })
    ).toThrow(/WORKER_DATABASE_URL/);
  });

  it("never repeats a URL, and so its password, in an error", () => {
    let message = "";
    try {
      workerConfig({
        WORKER_MODE: "preview",
        APP_ENV: "staging",
        WORKER_ADMIN_URL: ADMIN_URL,
        WORKER_DATABASE_URL: "mysql://u:s3cret-pw@db/foa",
      });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/APP_ENV/);
    expect(message).not.toContain("s3cret-pw");
  });
});

describe("the worker's error tracking setting", () => {
  const DSN = "https://abc123@o1.ingest.us.sentry.io/4507";
  const staging = {
    APP_ENV: "staging",
    WORKER_DATABASE_URL: PROD_URL,
  };

  it("is off without SENTRY_DSN", () => {
    expect(workerConfig(staging).sentryDsn).toBeUndefined();
  });

  it("sends to SENTRY_DSN", () => {
    expect(workerConfig({ ...staging, SENTRY_DSN: DSN }).sentryDsn).toBe(DSN);
  });

  it("refuses a malformed SENTRY_DSN without repeating it", () => {
    const bad = "https://sentry.example.test/not-a-project";
    let message = "";
    try {
      workerConfig({ ...staging, SENTRY_DSN: bad });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/^Error: Invalid environment/);
    expect(message).toMatch(/SENTRY_DSN/);
    expect(message).not.toContain(bad);
  });
});

describe("the worker's links and field keys (#74)", () => {
  const staging = {
    APP_ENV: "staging",
    WORKER_DATABASE_URL: PROD_URL,
  };
  const FIELD_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`;
  const HMAC_KEY = Buffer.alloc(32, 9).toString("base64");

  it("reads the site's URL and the field keys, as the app has them", () => {
    const config = workerConfig({
      ...staging,
      APP_URL: "https://staging.foa.test",
      FIELD_ENCRYPTION_KEYS: FIELD_KEYS,
      FIELD_HMAC_KEY: HMAC_KEY,
    });

    expect(config).toMatchObject({
      siteUrl: "https://staging.foa.test",
      fieldEncryptionKeys: FIELD_KEYS,
      fieldHmacKey: HMAC_KEY,
    });
  });

  it("links to http://localhost:3000 on a local run without APP_URL, and nowhere elsewhere", () => {
    const local = "postgres://foa:foa@localhost:5432/foa";

    expect(workerConfig({ APP_ENV: "local", DIRECT_URL: local }).siteUrl).toBe(
      "http://localhost:3000"
    );
    expect(workerConfig(staging).siteUrl).toBeUndefined();
    expect(workerConfig(staging).fieldEncryptionKeys).toBeUndefined();
  });

  it("refuses a malformed APP_URL or field key without repeating the key", () => {
    const badRing = "1:c2VjcmV0LXJpbmc=";
    const badHmac = "c2VjcmV0LWhtYWM=";
    let message = "";
    try {
      workerConfig({
        ...staging,
        APP_URL: "ftp://staging.foa.test",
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
  it("puts the password from the secret file into the database URL", () => {
    const config = workerConfig({
      WORKER_MODE: "single",
      APP_ENV: "staging",
      WORKER_DATABASE_URL:
        "postgres://staging_worker@10.112.12.11:5432/foa_staging",
    });

    expect(withPassword(config, "0a1b2c\n")).toMatchObject({
      databaseUrl:
        "postgres://staging_worker:0a1b2c@10.112.12.11:5432/foa_staging",
      database: "foa_staging",
    });
  });

  it("puts it into the preview worker's admin URL", () => {
    const config = workerConfig({
      WORKER_MODE: "preview",
      APP_ENV: "preview",
      WORKER_ADMIN_URL: "postgres://nonprod_worker@10.112.12.11:5432/postgres",
    });

    expect(withPassword(config, "p@ss/word")).toMatchObject({
      adminUrl:
        "postgres://nonprod_worker:p%40ss%2Fword@10.112.12.11:5432/postgres",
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
      ...R2,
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

  it("refuses half of R2, naming what is missing and never the secret", () => {
    let message = "";
    try {
      workerConfig({
        ...production,
        R2_SECRET_ACCESS_KEY: R2.R2_SECRET_ACCESS_KEY,
      });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/^Error: Invalid environment/);
    expect(message).toMatch(/R2_ACCOUNT_ID/);
    expect(message).not.toContain(R2.R2_SECRET_ACCESS_KEY);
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
    localWorkerConfig({
      APP_ENV: "local",
      WORKER_MODE: "preview",
      WORKER_ADMIN_URL: ADMIN_URL,
    })
  ).toThrow("runs only locally");
  expect(
    localWorkerConfig({
      APP_ENV: "local",
      DIRECT_URL: "postgres://foa@localhost/foa",
    })
  ).toMatchObject({ mode: "single", appEnv: "local" });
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
