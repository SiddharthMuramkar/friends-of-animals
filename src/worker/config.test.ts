import { describe, expect, it } from "vitest";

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
      fileProcessing: [],
      clamd: { CLAMD_HOST: undefined, CLAMD_PORT: 3310 },
    });
  });

  it("parses only known managed file steps and enforces prerequisite invariants", () => {
    const base = { APP_ENV: "production", WORKER_DATABASE_URL: PROD_URL };
    expect(
      workerConfig({ ...base, FILE_PROCESSING: " scan,images,scan" })
        .fileProcessing
    ).toEqual(["scan", "images"]);
    expect(
      workerConfig({
        ...base,
        FILE_PROCESSING:
          "scan, images, stamping, consent_uploads, video, essay_pdf",
      }).fileProcessing
    ).toEqual([
      "scan",
      "images",
      "stamping",
      "consent_uploads",
      "video",
      "essay_pdf",
    ]);
    expect(
      workerConfig({ ...base, FILE_PROCESSING: "scan,consent_uploads" })
        .fileProcessing
    ).toEqual(["scan", "consent_uploads"]);
    for (const bad of [
      "stamp",
      "video",
      "essay_pdf",
      "images",
      "consent_uploads",
      "stamping",
      "scan,stamping",
      "images,stamping",
    ]) {
      expect(() => workerConfig({ ...base, FILE_PROCESSING: bad })).toThrow(
        /FILE_PROCESSING/
      );
    }
  });

  it("reads the separate media Sandbox snapshot only for the hosted media consumer", () => {
    const base = { APP_ENV: "production", WORKER_DATABASE_URL: PROD_URL };
    const snapshot = {
      SANDBOX_REGION: "bom1",
      SANDBOX_MEDIA_SNAPSHOT_ID: "snap_media_ffmpeg_poppler",
    };
    expect(workerConfig({ ...base, ...snapshot }).sandboxMedia).toBeUndefined();
    expect(
      workerConfig({ ...base, WORKER_QUEUE: "media", SANDBOX_REGION: "bom1" })
        .sandboxMedia
    ).toBeUndefined();
    expect(
      workerConfig({
        ...base,
        WORKER_QUEUE: "media",
        SANDBOX_MEDIA_SNAPSHOT_ID: "snap_media_ffmpeg_poppler",
      }).sandboxMedia
    ).toBeUndefined();
    const media = workerConfig({ ...base, ...snapshot, WORKER_QUEUE: "media" });
    expect(media.sandboxMedia).toEqual({
      region: "bom1",
      snapshotId: "snap_media_ffmpeg_poppler",
    });
    expect(media.sandboxScan).toBeUndefined();
    expect(media.sandboxCertificates).toBeUndefined();
    expect(() =>
      workerConfig({
        ...base,
        WORKER_QUEUE: "media",
        SANDBOX_REGION: "bom1",
        SANDBOX_MEDIA_SNAPSHOT_ID: "not_a_snapshot",
      })
    ).toThrow(/SANDBOX_MEDIA_SNAPSHOT_ID/);
  });

  it("leaves Sandbox Scan disabled without an approved snapshot and isolates it to media", () => {
    const base = { APP_ENV: "production", WORKER_DATABASE_URL: PROD_URL };
    const scan = {
      SANDBOX_REGION: "sin1",
      SANDBOX_CLAMAV_SNAPSHOT_ID: "snap_verified",
    };
    expect(workerConfig({ ...base, ...scan }).sandboxScan).toBeUndefined();
    expect(
      workerConfig({ ...base, WORKER_QUEUE: "media", SANDBOX_REGION: "sin1" })
        .sandboxScan
    ).toBeUndefined();
    expect(
      workerConfig({ ...base, WORKER_QUEUE: "media", ...scan }).sandboxScan
    ).toEqual({
      region: "sin1",
      snapshotId: "snap_verified",
    });
    expect(() =>
      workerConfig({
        ...base,
        WORKER_QUEUE: "media",
        ...scan,
        SANDBOX_REGION: "iad1",
      })
    ).toThrow(/SANDBOX_REGION/);
    expect(
      workerConfig({ ...base, ...scan, SANDBOX_REGION: "iad1" }).sandboxScan
    ).toBeUndefined();
  });

  it("reads the separate PDF snapshot only for the hosted media consumer", () => {
    const base = { APP_ENV: "production", WORKER_DATABASE_URL: PROD_URL };
    const snapshot = {
      SANDBOX_REGION: "sin1",
      SANDBOX_CERTIFICATE_SNAPSHOT_ID: "snap_certificates",
    };
    expect(
      workerConfig({ ...base, ...snapshot }).sandboxCertificates
    ).toBeUndefined();
    const media = workerConfig({ ...base, ...snapshot, WORKER_QUEUE: "media" });
    expect(media.sandboxCertificates).toEqual({
      region: "sin1",
      snapshotId: "snap_certificates",
    });
    expect(media.sandboxScan).toBeUndefined();
  });

  it("reads Resend's key and FOA's reply-to address, both or neither", () => {
    const base = { APP_ENV: "production", WORKER_DATABASE_URL: PROD_URL };
    const resend = {
      RESEND_API_KEY: "re_synthetic_resend_key_for_tests",
      RESEND_REPLY_TO: "hello@friendsofanimals.example",
    };

    expect(workerConfig({ ...base, ...resend }).resend).toEqual({
      apiKey: resend.RESEND_API_KEY,
      replyTo: resend.RESEND_REPLY_TO,
    });
    expect(workerConfig(base).resend).toBeUndefined();
    expect(
      workerConfig({ ...base, RESEND_EMAIL_SCOPE: "donations" }).resend
    ).toBeUndefined();
    expect(
      workerConfig({
        ...base,
        ...resend,
        RESEND_FROM: "Friends of Animals <contests@friendsofanimals.tech>",
        RESEND_EMAIL_SCOPE: "contests",
      }).resend
    ).toEqual({
      apiKey: resend.RESEND_API_KEY,
      replyTo: resend.RESEND_REPLY_TO,
      from: "Friends of Animals <contests@friendsofanimals.tech>",
      scope: "contests",
    });
    expect(
      workerConfig({ ...base, RESEND_EMAIL_SCOPE: "contests" }).resend
    ).toEqual({ scope: "contests" });
    expect(() =>
      workerConfig({ ...base, RESEND_API_KEY: resend.RESEND_API_KEY })
    ).toThrow(/RESEND_REPLY_TO is not set/);
    expect(() =>
      workerConfig({ ...base, RESEND_EMAIL_SCOPE: "unknown" })
    ).toThrow(/RESEND_EMAIL_SCOPE/);
    expect(() =>
      workerConfig({
        ...base,
        RESEND_FROM: "Bad\r\nHeader <leaked@example.org>",
      })
    ).toThrow(
      expect.objectContaining({
        message: expect.stringMatching(/RESEND_FROM/),
      })
    );
    expect(() =>
      workerConfig({
        ...base,
        RESEND_FROM: "Bad\r\nHeader <leaked@example.org>",
      })
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining("leaked@example.org"),
      })
    );
  });

  it("reads Razorpay's keys for refunds, all three or none", () => {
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

  it.each([
    { VERCEL_ENV: "production", WORKOS_API_KEY: "sk_live_synthetic" },
    { VERCEL_ENV: "preview", WORKOS_API_KEY: "sk_test_synthetic" },
  ])("gives identity maintenance only the API key for $VERCEL_ENV", (keys) => {
    const config = workerConfig({
      APP_ENV: "production",
      VERCEL: "1",
      WORKER_DATABASE_URL: PROD_URL,
      WORKOS_CLIENT_ID: "client_unused",
      WORKOS_COOKIE_PASSWORD: "synthetic-unused",
      ...keys,
    });
    expect(config.workosApiKey).toBe(keys.WORKOS_API_KEY);
    expect(config.workosExclusiveWriter).toBe(false);
    expect(config).not.toHaveProperty("workosClientId");
    expect(config).not.toHaveProperty("workosCookiePassword");
  });

  it("checks the Production credentials before passing an opaque key to identity maintenance", () => {
    const inputs = {
      APP_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
      WORKER_DATABASE_URL: PROD_URL,
      WORKOS_API_KEY: "sk_opaque_synthetic",
      WORKOS_CLIENT_ID: "client_synthetic",
      WORKOS_PRODUCTION_CREDENTIALS_SHA256:
        "2baa35ba58aa53f45900fd1ea736bfc969795e0698b53d1ba6a3565d24aa6030",
    };
    const config = workerConfig(inputs);
    expect(config.workosApiKey).toBe(inputs.WORKOS_API_KEY);
    expect(config).not.toHaveProperty("workosClientId");
    expect(
      workerConfig({ ...inputs, WORKOS_CLIENT_ID: "client_other" }).workosApiKey
    ).toBeUndefined();
    expect(
      workerConfig({ ...inputs, VERCEL_ENV: "preview" }).workosApiKey
    ).toBeUndefined();
  });

  it.each([
    {
      APP_ENV: "local",
      VERCEL_ENV: "preview",
      WORKOS_API_KEY: "sk_test_synthetic",
    },
    {
      APP_ENV: "ci",
      VERCEL_ENV: "production",
      WORKOS_API_KEY: "sk_live_synthetic",
    },
    { VERCEL_ENV: "production", WORKOS_API_KEY: "sk_test_synthetic" },
    { VERCEL_ENV: "preview", WORKOS_API_KEY: "sk_live_synthetic" },
    { WORKOS_API_KEY: "sk_live_synthetic" },
  ])(
    "keeps identity maintenance off for mismatched or unknown targets %#",
    (keys) => {
      expect(
        workerConfig({
          APP_ENV: "production",
          VERCEL: "1",
          WORKER_DATABASE_URL: PROD_URL,
          ...keys,
        }).workosApiKey
      ).toBeUndefined();
    }
  );

  it("requires an explicit exclusive-writer setting and a key for the hosted target", () => {
    const target = {
      APP_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
      WORKER_DATABASE_URL: PROD_URL,
      WORKOS_UNUSED_IDENTITY_CLEANUP: "exclusive",
    };
    expect(
      workerConfig({ ...target, WORKOS_API_KEY: "sk_live_synthetic" })
        .workosExclusiveWriter
    ).toBe(true);
    expect(
      workerConfig({ ...target, WORKOS_API_KEY: "sk_test_synthetic" })
        .workosExclusiveWriter
    ).toBeUndefined();
  });

  it("reads legacy SMS configuration and ignores retired SES variables", () => {
    const base = {
      APP_ENV: "production",
      WORKER_DATABASE_URL: PROD_URL,
    };

    const config = workerConfig({
      ...base,
      SES_ACCESS_KEY_ID: "retired-fixture-key",
      SES_PRODUCTION_ACCESS: "true",
      MSG91_AUTH_KEY: "synthetic-msg91-key",
      MSG91_OTP_TEMPLATE_ID: "otp-test",
      MSG91_COORDINATOR_INVITATION_TEMPLATE_ID: "coordinator-test",
    });
    expect(config).not.toHaveProperty("ses");
    expect(config.msg91).toEqual({
      authKey: "synthetic-msg91-key",
      otpTemplateId: "otp-test",
      coordinatorInvitationTemplateId: "coordinator-test",
    });
    expect(workerConfig(base).msg91).toBeUndefined();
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

describe("the worker's links and field keys", () => {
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
    R2_WORKER_ACCESS_KEY_ID: "worker-access-key-id",
    R2_WORKER_SECRET_ACCESS_KEY: "worker-s3cret-access-key",
    R2_BUCKET: "foa-files",
  };
  const MEDIA_R2 = {
    R2_MEDIA_ACCESS_KEY_ID: "media-access-key-id",
    R2_MEDIA_SECRET_ACCESS_KEY: "media-s3cret-access-key",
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
      accessKeyId: R2.R2_WORKER_ACCESS_KEY_ID,
      secretAccessKey: R2.R2_WORKER_SECRET_ACCESS_KEY,
    });
    expect(config.clamd).toEqual({ CLAMD_HOST: "clamav", CLAMD_PORT: 3311 });
  });

  it("preserves the selected jurisdiction for the local scan worker", () => {
    const config = workerConfig({
      ...production,
      APP_ENV: "local",
      ...R2,
      R2_JURISDICTION: "us",
    });
    expect(config.r2?.jurisdiction).toBe("us");
  });

  it("does not activate production clamd or Gotenberg even if configured", () => {
    const config = workerConfig({
      ...production,
      ...R2,
      CLAMD_HOST: "clamav",
      GOTENBERG_URL: "https://gotenberg.example.test",
    });
    expect(config.clamd.CLAMD_HOST).toBeUndefined();
    expect(config.gotenbergUrl).toBeUndefined();
  });

  it("gives the default Worker and the media consumer each only its own R2 key", () => {
    const shared = { R2_ACCOUNT_ID: R2.R2_ACCOUNT_ID, R2_BUCKET: R2.R2_BUCKET };
    const web = {
      R2_WEB_ACCESS_KEY_ID: "web-access-key-id",
      R2_WEB_SECRET_ACCESS_KEY: "web-s3cret",
    };
    const both = { ...R2, ...MEDIA_R2, ...web };
    const worker = workerConfig({ ...production, ...both });
    const media = workerConfig({
      ...production,
      ...both,
      WORKER_QUEUE: "media",
    });
    // Its key present.
    expect(worker.r2).toEqual({
      bucket: "foa-files",
      accountId: R2.R2_ACCOUNT_ID,
      accessKeyId: R2.R2_WORKER_ACCESS_KEY_ID,
      secretAccessKey: R2.R2_WORKER_SECRET_ACCESS_KEY,
    });
    expect(media.r2).toEqual({
      bucket: "foa-files",
      accountId: R2.R2_ACCOUNT_ID,
      accessKeyId: MEDIA_R2.R2_MEDIA_ACCESS_KEY_ID,
      secretAccessKey: MEDIA_R2.R2_MEDIA_SECRET_ACCESS_KEY,
    });
    // Its key missing, another part's present: no fallback.
    expect(
      workerConfig({ ...production, ...shared, ...MEDIA_R2, ...web }).r2
    ).toBeUndefined();
    expect(
      workerConfig({
        ...production,
        ...R2,
        ...web,
        WORKER_QUEUE: "media",
      }).r2
    ).toBeUndefined();
    // Its key missing, nothing else: none.
    expect(workerConfig({ ...production, ...shared }).r2).toBeUndefined();
  });

  it("validates only its own R2 key pair when another part is half configured", () => {
    const worker = workerConfig({
      ...production,
      ...R2,
      R2_MEDIA_ACCESS_KEY_ID: MEDIA_R2.R2_MEDIA_ACCESS_KEY_ID,
    });
    expect(worker.r2?.accessKeyId).toBe(R2.R2_WORKER_ACCESS_KEY_ID);

    const media = workerConfig({
      ...production,
      R2_ACCOUNT_ID: R2.R2_ACCOUNT_ID,
      R2_BUCKET: R2.R2_BUCKET,
      ...MEDIA_R2,
      R2_WORKER_SECRET_ACCESS_KEY: R2.R2_WORKER_SECRET_ACCESS_KEY,
      WORKER_QUEUE: "media",
    });
    expect(media.r2?.accessKeyId).toBe(MEDIA_R2.R2_MEDIA_ACCESS_KEY_ID);

    expect(
      workerConfig({ ...production, R2_MEDIA_ACCESS_KEY_ID: "partial" }).r2
    ).toBeUndefined();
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
        R2_WORKER_SECRET_ACCESS_KEY: R2.R2_WORKER_SECRET_ACCESS_KEY,
      });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/^Error: Invalid environment/);
    expect(message).toMatch(/R2_ACCOUNT_ID/);
    expect(message).not.toContain(R2.R2_WORKER_SECRET_ACCESS_KEY);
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
