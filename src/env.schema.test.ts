import { describe, expect, it } from "vitest";
import { z } from "zod";

import { r2ConfigOf, storageFor } from "./server/ports/storage-for";

import {
  buildEnvSchema,
  envSchema,
  migrationEnvSchema,
  notificationJobEnvSchema,
  parseEnv,
  readFoaAuthSecret,
} from "./env.schema";

const DATABASE_URL = "postgres://foa:foa@localhost:5432/foa";
const SITE = "https://friendsofanimals.dev";
const SECRET = "0123456789abcdef0123456789abcdef";

describe("parseEnv", () => {
  it("treats empty strings as unset", () => {
    const config = parseEnv(buildEnvSchema, { APP_ENV: "", APP_URL: "" });
    expect(config.APP_ENV).toBe("local");
    expect(config.APP_URL).toBe("http://localhost:3000");
    expect(() => parseEnv(envSchema, { DATABASE_URL: "" })).toThrow(
      /DATABASE_URL is not set/
    );
  });

  it("drops variables the schema doesn't name", () => {
    expect(parseEnv(buildEnvSchema, { HOME: "/root" })).not.toHaveProperty(
      "HOME"
    );
  });

  it("lists every invalid variable in one error", () => {
    const schema = z.object({ A: z.string(), B: z.string() });
    expect(() => parseEnv(schema, {})).toThrow(
      /^Invalid environment configuration:\n[\s\S]*\bA\b[\s\S]*\bB\b/
    );
  });
});

describe("buildEnvSchema", () => {
  it("needs nothing, so `next build` runs without a database or secrets", () => {
    expect(parseEnv(buildEnvSchema, {})).toEqual({
      NODE_ENV: "development",
      APP_ENV: "local",
      APP_URL: "http://localhost:3000",
    });
  });

  it("accepts every APP_ENV and rejects anything else", () => {
    for (const appEnv of ["local", "ci", "production"]) {
      expect(
        parseEnv(buildEnvSchema, { APP_ENV: appEnv, APP_URL: SITE }).APP_ENV
      ).toBe(appEnv);
    }
    for (const retired of ["prod", "preview", "staging"]) {
      expect(() => parseEnv(buildEnvSchema, { APP_ENV: retired })).toThrow(
        /APP_ENV/
      );
    }
  });

  it("accepts optional RESEND_EMAIL_SCOPE and rejects invalid scopes", () => {
    expect(
      parseEnv(buildEnvSchema, { RESEND_EMAIL_SCOPE: "" })
    ).not.toHaveProperty("RESEND_EMAIL_SCOPE");
    for (const scope of ["donations", "contests", "all"]) {
      expect(
        parseEnv(buildEnvSchema, { RESEND_EMAIL_SCOPE: scope })
          .RESEND_EMAIL_SCOPE
      ).toBe(scope);
    }
    for (const bad of ["CONTESTS", "yes", "everything"]) {
      expect(() =>
        parseEnv(buildEnvSchema, { RESEND_EMAIL_SCOPE: bad })
      ).toThrow(/at RESEND_EMAIL_SCOPE/);
    }
  });

  it("requires APP_URL on every APP_ENV but local", () => {
    for (const appEnv of ["ci", "production"]) {
      expect(() => parseEnv(buildEnvSchema, { APP_ENV: appEnv })).toThrow(
        /APP_URL is not set[\s\S]*at APP_URL/
      );
    }
    expect(parseEnv(buildEnvSchema, { APP_ENV: "local" }).APP_URL).toBe(
      "http://localhost:3000"
    );
  });

  it("never defaults APP_URL to a Vercel URL on production", () => {
    expect(() =>
      parseEnv(buildEnvSchema, {
        VERCEL: "1",
        APP_ENV: "production",
        VERCEL_BRANCH_URL: "foa-git-main-foa.vercel.app",
        VERCEL_URL: "foa-abc123-foa.vercel.app",
      })
    ).toThrow(/APP_URL is not set/);
  });

  it("requires the production-shaped APP_ENV on Vercel", () => {
    expect(() => parseEnv(buildEnvSchema, { VERCEL: "1" })).toThrow(
      /APP_ENV is not set[\s\S]*at APP_ENV/
    );
    for (const appEnv of ["local", "ci"]) {
      expect(() =>
        parseEnv(buildEnvSchema, {
          VERCEL: "1",
          APP_ENV: appEnv,
          APP_URL: SITE,
        })
      ).toThrow(/runs only off Vercel[\s\S]*at APP_ENV/);
    }
    const config = parseEnv(buildEnvSchema, {
      VERCEL: "1",
      APP_ENV: "production",
      APP_URL: SITE,
    });
    expect(config).toEqual({
      NODE_ENV: "development",
      VERCEL: "1",
      APP_ENV: "production",
      APP_URL: SITE,
    });
  });

  it("requires APP_URL to be an http(s) URL", () => {
    expect(() => parseEnv(buildEnvSchema, { APP_URL: "example.org" })).toThrow(
      /APP_URL/
    );
    expect(parseEnv(buildEnvSchema, { APP_URL: SITE }).APP_URL).toBe(SITE);
  });
});

describe("envSchema", () => {
  it("requires DATABASE_URL", () => {
    expect(() => parseEnv(envSchema, {})).toThrow(/DATABASE_URL is not set/);
  });

  it("only accepts a postgres URL for DATABASE_URL", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).DATABASE_URL).toBe(
      DATABASE_URL
    );
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL: "mysql://localhost/foa" })
    ).toThrow(/must be a postgres:\/\/ .*\n.*at DATABASE_URL/);
  });

  it("includes the build variables", () => {
    const config = parseEnv(envSchema, {
      DATABASE_URL,
      APP_URL: "https://example.org",
    });
    expect(config.APP_URL).toBe("https://example.org");
    expect(config.APP_ENV).toBe("local");
  });

  it("applies the deployment rules at start too", () => {
    expect(() => parseEnv(envSchema, { DATABASE_URL, APP_ENV: "ci" })).toThrow(
      /APP_URL is not set/
    );
    expect(() => parseEnv(envSchema, { DATABASE_URL, VERCEL: "1" })).toThrow(
      /APP_ENV is not set/
    );
  });

  it("reports a missing APP_ENV alongside a missing DATABASE_URL", () => {
    expect(() => parseEnv(envSchema, { VERCEL: "1" })).toThrow(
      /DATABASE_URL is not set[\s\S]*APP_ENV is not set/
    );
  });

  it("starts a ci run with its secrets and keys", () => {
    expect(
      parseEnv(envSchema, {
        DATABASE_URL,
        APP_ENV: "ci",
        APP_URL: SITE,
        FOA_AUTH_SECRET: SECRET,
        FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
      }).APP_ENV
    ).toBe("ci");
  });

  it.each(["ci", "production"])("requires FOA_AUTH_SECRET on %s", (APP_ENV) => {
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, APP_ENV, APP_URL: SITE })
    ).toThrow(/FOA_AUTH_SECRET is not set[\s\S]*at FOA_AUTH_SECRET/);
  });

  it("lets a local run go without FOA_AUTH_SECRET", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).FOA_AUTH_SECRET).toBe(
      undefined
    );
  });

  it("refuses a FOA_AUTH_SECRET shorter than 32 characters", () => {
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, FOA_AUTH_SECRET: "short" })
    ).toThrow(/at least 32 characters[\s\S]*at FOA_AUTH_SECRET/);
  });

  it("resolves the legacy key without changing its bytes or exposing a second config field", () => {
    const config = parseEnv(envSchema, {
      DATABASE_URL,
      BETTER_AUTH_SECRET: SECRET,
    });
    expect(config.FOA_AUTH_SECRET).toBe(SECRET);
    expect(config).not.toHaveProperty("BETTER_AUTH_SECRET");
    expect(readFoaAuthSecret({ BETTER_AUTH_SECRET: SECRET })).toBe(
      readFoaAuthSecret({
        FOA_AUTH_SECRET: SECRET,
        BETTER_AUTH_SECRET: SECRET,
      })
    );
  });

  it("rejects ambiguous secret aliases without printing either value", () => {
    const other = "different-synthetic-secret-32bytes";
    const configured = {
      DATABASE_URL,
      FOA_AUTH_SECRET: other,
      BETTER_AUTH_SECRET: SECRET,
    };
    const error = () => parseEnv(envSchema, configured);
    expect(error).toThrow(
      /FOA_AUTH_SECRET and the legacy BETTER_AUTH_SECRET must match/
    );
    expect(error).not.toThrow(SECRET);
    expect(error).not.toThrow(other);
    expect(() => readFoaAuthSecret(configured)).toThrow(/must match/);
  });

  it("reads CAPTURE_MAILBOX_TOKEN, which may be left out", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).CAPTURE_MAILBOX_TOKEN).toBe(
      undefined
    );
    expect(
      parseEnv(envSchema, { DATABASE_URL, CAPTURE_MAILBOX_TOKEN: SECRET })
        .CAPTURE_MAILBOX_TOKEN
    ).toBe(SECRET);
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, CAPTURE_MAILBOX_TOKEN: "short" })
    ).toThrow(/at least 32 characters[\s\S]*at CAPTURE_MAILBOX_TOKEN/);
  });
});

describe("envSchema: WorkOS configuration", () => {
  const fixture = {
    APP_ENV: "production",
    APP_URL: "https://rehearsal.friendsofanimals.dev",
    DATABASE_URL,
    VERCEL: "1",
    VERCEL_ENV: "preview",
    BETTER_AUTH_SECRET: SECRET,
    NEXT_PUBLIC_SENTRY_DSN: "https://abc123@o1.ingest.us.sentry.io/4507",
    FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
    WORKOS_STAGING_RECIPIENTS: "synthetic@example.test",
  };

  it("passes the server-only target and recipients for the rehearsal", () => {
    expect(parseEnv(envSchema, fixture)).toMatchObject({
      VERCEL_ENV: "preview",
      WORKOS_STAGING_RECIPIENTS: fixture.WORKOS_STAGING_RECIPIENTS,
    });
    expect(parseEnv(buildEnvSchema, fixture)).not.toHaveProperty(
      "WORKOS_STAGING_RECIPIENTS"
    );
  });

  it("passes the Production credentials fingerprint only to the runtime schema", () => {
    const configured = {
      ...fixture,
      APP_URL: "https://friendsofanimals.dev",
      VERCEL_ENV: "production",
      WORKOS_STAGING_RECIPIENTS: undefined,
      WORKOS_PRODUCTION_CREDENTIALS_SHA256: "a".repeat(64),
    };
    expect(
      parseEnv(envSchema, configured).WORKOS_PRODUCTION_CREDENTIALS_SHA256
    ).toBe(configured.WORKOS_PRODUCTION_CREDENTIALS_SHA256);
    expect(parseEnv(buildEnvSchema, configured)).not.toHaveProperty(
      "WORKOS_PRODUCTION_CREDENTIALS_SHA256"
    );
  });

  it.each([
    { VERCEL_ENV: "production" },
    { VERCEL_ENV: undefined },
    { VERCEL: undefined },
    { APP_ENV: "local", VERCEL: undefined },
    { APP_ENV: "ci", VERCEL: undefined },
  ])(
    "rejects the rehearsal recipient list outside Preview without echoing it %#",
    (overrides) => {
      const parse = () => parseEnv(envSchema, { ...fixture, ...overrides });
      expect(parse).toThrow(/WORKOS_STAGING_RECIPIENTS/);
      expect(parse).not.toThrow(/synthetic@example\.test/);
    }
  );
});

describe("envSchema: field encryption keys", () => {
  const KEYS = "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
  const HMAC = "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=";
  const deployed = {
    DATABASE_URL,
    APP_URL: SITE,
    FOA_AUTH_SECRET: SECRET,
    // Production also needs error tracking.
    NEXT_PUBLIC_SENTRY_DSN: "https://abc123@o1.ingest.us.sentry.io/4507",
  };

  it.each(["ci", "production"] as const)(
    "requires FIELD_ENCRYPTION_KEYS and FIELD_HMAC_KEY on %s",
    (APP_ENV) => {
      expect(() => parseEnv(envSchema, { ...deployed, APP_ENV })).toThrow(
        /FIELD_ENCRYPTION_KEYS is not set[\s\S]*FIELD_HMAC_KEY is not set/
      );
      const config = parseEnv(envSchema, {
        ...deployed,
        APP_ENV,
        FIELD_ENCRYPTION_KEYS: KEYS,
        FIELD_HMAC_KEY: HMAC,
      });
      expect(config).toMatchObject({
        FIELD_ENCRYPTION_KEYS: KEYS,
        FIELD_HMAC_KEY: HMAC,
      });
    }
  );

  it("lets a local run go without them", () => {
    const config = parseEnv(envSchema, { DATABASE_URL });
    expect(config.FIELD_ENCRYPTION_KEYS).toBeUndefined();
    expect(config.FIELD_HMAC_KEY).toBeUndefined();
  });

  it("refuses keys that aren't 32 bytes of base64", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        FIELD_ENCRYPTION_KEYS: "1:short",
        FIELD_HMAC_KEY: "short",
      })
    ).toThrow(
      /openssl rand -base64 32[\s\S]*at FIELD_ENCRYPTION_KEYS[\s\S]*at FIELD_HMAC_KEY/
    );
  });

  it("never echoes a key in its error", () => {
    const leaked = "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, FIELD_ENCRYPTION_KEYS: leaked })
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining("MDEyMzQ1"),
      })
    );
  });
});

describe("envSchema: error tracking", () => {
  const DSN = "https://abc123@o1.ingest.us.sentry.io/4507";
  const ciRun = {
    DATABASE_URL,
    APP_ENV: "ci",
    APP_URL: SITE,
    FOA_AUTH_SECRET: SECRET,
    // ci and production also need field keys.
    FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
  };
  const production = { ...ciRun, APP_ENV: "production" };

  it("leaves NEXT_PUBLIC_SENTRY_DSN optional outside production", () => {
    for (const appEnv of ["local", "ci"]) {
      const config = parseEnv(envSchema, {
        ...ciRun,
        APP_ENV: appEnv,
      });
      expect(config).not.toHaveProperty("NEXT_PUBLIC_SENTRY_DSN");
    }
    expect(
      parseEnv(envSchema, { ...ciRun, NEXT_PUBLIC_SENTRY_DSN: DSN })
    ).toHaveProperty("NEXT_PUBLIC_SENTRY_DSN", DSN);
  });

  it("fails the start on a malformed DSN without repeating it", () => {
    const malformed = "https://secret-key-9f2c@o1.ingest.us.sentry.io/";
    let message = "";
    try {
      parseEnv(envSchema, { ...ciRun, NEXT_PUBLIC_SENTRY_DSN: malformed });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(
      /not a valid Sentry DSN[\s\S]*NEXT_PUBLIC_SENTRY_DSN/
    );
    expect(message).not.toContain("secret-key-9f2c");
  });

  it("requires NEXT_PUBLIC_SENTRY_DSN in production", () => {
    expect(() => parseEnv(envSchema, production)).toThrow(
      /NEXT_PUBLIC_SENTRY_DSN is not set/
    );
    expect(
      parseEnv(envSchema, { ...production, NEXT_PUBLIC_SENTRY_DSN: DSN })
    ).toHaveProperty("NEXT_PUBLIC_SENTRY_DSN", DSN);
  });

  it("is never needed by `next build`", () => {
    expect(
      parseEnv(buildEnvSchema, { APP_ENV: "production", APP_URL: SITE })
    ).not.toHaveProperty("NEXT_PUBLIC_SENTRY_DSN");
  });

  it("keeps the commit the deployment was built from as the release", () => {
    expect(
      parseEnv(envSchema, { ...ciRun, VERCEL_GIT_COMMIT_SHA: "6f97d80" })
    ).toHaveProperty("VERCEL_GIT_COMMIT_SHA", "6f97d80");
  });
});

describe("envSchema: malware scanner", () => {
  it("reads where clamd listens", () => {
    const config = parseEnv(envSchema, {
      DATABASE_URL,
      CLAMD_HOST: "clamav",
      CLAMD_PORT: "3311",
    });
    expect(config).toMatchObject({ CLAMD_HOST: "clamav", CLAMD_PORT: 3311 });
  });

  it("leaves CLAMD_HOST out and CLAMD_PORT at clamd's 3310 by default", () => {
    const config = parseEnv(envSchema, { DATABASE_URL });
    expect(config).not.toHaveProperty("CLAMD_HOST");
    expect(config).toHaveProperty("CLAMD_PORT", 3310);
  });

  it.each(["clamd", "0", "65536", "33.1"])(
    "refuses CLAMD_PORT=%s",
    (CLAMD_PORT) => {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, CLAMD_HOST: "clamav", CLAMD_PORT })
      ).toThrow(/at CLAMD_PORT/);
    }
  );
});

describe("envSchema: latency trace", () => {
  it("reads FOA_LATENCY_TRACE=1 and leaves it out when unset", () => {
    expect(
      parseEnv(envSchema, { DATABASE_URL, FOA_LATENCY_TRACE: "1" })
    ).toHaveProperty("FOA_LATENCY_TRACE", "1");
    expect(parseEnv(envSchema, { DATABASE_URL })).not.toHaveProperty(
      "FOA_LATENCY_TRACE"
    );
  });

  it("refuses any other value", () => {
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, FOA_LATENCY_TRACE: "yes" })
    ).toThrow(/at FOA_LATENCY_TRACE/);
  });
});

it("ignores retired SES variables instead of loading a sender or rejecting deployment", () => {
  expect(
    parseEnv(envSchema, {
      DATABASE_URL,
      SES_ACCESS_KEY_ID: "retired-fixture-key",
      SES_PRODUCTION_ACCESS: "true",
    })
  ).not.toHaveProperty("SES_ACCESS_KEY_ID");
});

describe("envSchema: Razorpay", () => {
  const RAZORPAY = {
    RAZORPAY_KEY_ID: "rzp_test_1DP5mmOlF5G5ag",
    RAZORPAY_KEY_SECRET: "test-razorpay-key-secret",
    RAZORPAY_WEBHOOK_SECRET: "test-razorpay-webhook-secret",
  };

  it("leaves the keys unset by default, in every environment", () => {
    const config = parseEnv(envSchema, { DATABASE_URL });
    expect(config.RAZORPAY_KEY_ID).toBeUndefined();
    expect(config.RAZORPAY_KEY_SECRET).toBeUndefined();
    expect(config.RAZORPAY_WEBHOOK_SECRET).toBeUndefined();
    // Production starts without them and refuses payments
    // (src/server/ports/payment-gateway-select.ts).
    expect(
      parseEnv(envSchema, {
        DATABASE_URL,
        APP_ENV: "production",
        APP_URL: SITE,
        FOA_AUTH_SECRET: SECRET,
        FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
        NEXT_PUBLIC_SENTRY_DSN: "https://abc123@o1.ingest.us.sentry.io/4507",
      }).RAZORPAY_KEY_ID
    ).toBeUndefined();
  });

  it("reads a test or live key pair and the webhook secret", () => {
    expect(parseEnv(envSchema, { DATABASE_URL, ...RAZORPAY })).toMatchObject(
      RAZORPAY
    );
    expect(
      parseEnv(envSchema, {
        DATABASE_URL,
        ...RAZORPAY,
        RAZORPAY_KEY_ID: "rzp_live_1DP5mmOlF5G5ag",
      }).RAZORPAY_KEY_ID
    ).toBe("rzp_live_1DP5mmOlF5G5ag");
  });

  it("refuses part of the set, naming what is missing", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        RAZORPAY_KEY_ID: RAZORPAY.RAZORPAY_KEY_ID,
      })
    ).toThrow(
      /RAZORPAY_KEY_SECRET is not set[\s\S]*all three or none[\s\S]*RAZORPAY_WEBHOOK_SECRET is not set/
    );
  });

  it("refuses a key id that is not a Razorpay key", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        ...RAZORPAY,
        RAZORPAY_KEY_ID: "1DP5mmOlF5G5ag",
      })
    ).toThrow(/rzp_test_ or rzp_live_[\s\S]*at RAZORPAY_KEY_ID/);
  });

  it("never echoes a secret in its error", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        RAZORPAY_KEY_SECRET: RAZORPAY.RAZORPAY_KEY_SECRET,
        RAZORPAY_WEBHOOK_SECRET: RAZORPAY.RAZORPAY_WEBHOOK_SECRET,
      })
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringMatching(
          /test-razorpay-key-secret|test-razorpay-webhook-secret/
        ),
      })
    );
  });
});

describe("envSchema: Resend", () => {
  const RESEND = {
    RESEND_API_KEY: "re_synthetic_resend_key_for_tests",
    RESEND_REPLY_TO: "hello@friendsofanimals.example",
  };

  it("leaves Resend unset by default", () => {
    const config = parseEnv(envSchema, { DATABASE_URL });
    expect(config.RESEND_API_KEY).toBeUndefined();
    expect(config.RESEND_REPLY_TO).toBeUndefined();
  });

  it("reads the API key and the reply-to address together", () => {
    expect(parseEnv(envSchema, { DATABASE_URL, ...RESEND })).toMatchObject(
      RESEND
    );
  });

  it.each(Object.keys(RESEND))(
    "refuses %s alone, naming what is missing, without echoing the key",
    (name) => {
      const only = { [name]: RESEND[name as keyof typeof RESEND] };
      const missing = Object.keys(RESEND).find((other) => other !== name)!;
      expect(() => parseEnv(envSchema, { DATABASE_URL, ...only })).toThrow(
        new RegExp(`${missing} is not set[\\s\\S]*both or neither`)
      );
      expect(() => parseEnv(envSchema, { DATABASE_URL, ...only })).toThrow(
        expect.objectContaining({
          message: expect.not.stringMatching(/re_synthetic_resend_key/),
        })
      );
    }
  );

  it("refuses a reply-to that is not an email address", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        ...RESEND,
        RESEND_REPLY_TO: "FOA <hello@friendsofanimals.example>",
      })
    ).toThrow(/at RESEND_REPLY_TO/);
  });

  it("defaults RESEND_EMAIL_SCOPE to donations and accepts donations, contests, or all", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).RESEND_EMAIL_SCOPE).toBe(
      "donations"
    );
    expect(
      parseEnv(envSchema, { DATABASE_URL, RESEND_EMAIL_SCOPE: "" })
        .RESEND_EMAIL_SCOPE
    ).toBe("donations");
    expect(parseEnv(notificationJobEnvSchema, {}).RESEND_EMAIL_SCOPE).toBe(
      "donations"
    );
    for (const scope of ["donations", "contests", "all"] as const) {
      expect(
        parseEnv(envSchema, { DATABASE_URL, RESEND_EMAIL_SCOPE: scope })
          .RESEND_EMAIL_SCOPE
      ).toBe(scope);
      expect(
        parseEnv(notificationJobEnvSchema, { RESEND_EMAIL_SCOPE: scope })
          .RESEND_EMAIL_SCOPE
      ).toBe(scope);
    }
    for (const bad of ["CONTESTS", "true", "general"]) {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, RESEND_EMAIL_SCOPE: bad })
      ).toThrow(/at RESEND_EMAIL_SCOPE/);
    }
  });

  it("reads optional RESEND_FROM and rejects malformed or injected values without echoing them", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).RESEND_FROM).toBeUndefined();
    for (const from of [
      "receipts@friendsofanimals.tech",
      "Friends of Animals <contests@friendsofanimals.tech>",
      '"Friends, Animals" <hello@friendsofanimals.tech>',
    ]) {
      expect(
        parseEnv(envSchema, { DATABASE_URL, RESEND_FROM: from }).RESEND_FROM
      ).toBe(from);
      expect(
        parseEnv(notificationJobEnvSchema, { RESEND_FROM: from }).RESEND_FROM
      ).toBe(from);
    }
    const injected =
      "Secret Sender\r\nBcc: spy@example.com <secret-from@example.org>";
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, RESEND_FROM: injected })
    ).toThrow(/at RESEND_FROM/);
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, RESEND_FROM: injected })
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringMatching(/secret-from|Secret Sender/),
      })
    );
    for (const bad of [
      "not-an-email",
      " padded@example.org",
      "Name, Bad <hello@example.org>",
    ]) {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, RESEND_FROM: bad })
      ).toThrow(/at RESEND_FROM/);
    }
  });
});

describe("migrationEnvSchema", () => {
  it("reads DIRECT_URL", () => {
    const url = "postgresql://migrator:p@db.example.org:6432/foa";
    expect(parseEnv(migrationEnvSchema, { DIRECT_URL: url }).DIRECT_URL).toBe(
      url
    );
  });

  it("requires DIRECT_URL and never falls back to DATABASE_URL", () => {
    expect(() => parseEnv(migrationEnvSchema, { DATABASE_URL })).toThrow(
      /DIRECT_URL is not set/
    );
    expect(() =>
      parseEnv(migrationEnvSchema, { DIRECT_URL: "", DATABASE_URL })
    ).toThrow(/DIRECT_URL is not set/);
  });

  it("refuses Neon's pooled host: the migration lock needs its own session", () => {
    expect(() =>
      parseEnv(migrationEnvSchema, {
        DIRECT_URL:
          "postgresql://foa_migrator:p@ep-quiet-sun-a1b2c3-pooler.ap-southeast-1.aws.neon.tech/foa?sslmode=verify-full",
      })
    ).toThrow(/pooled.*\n.*at DIRECT_URL/);
    expect(
      parseEnv(migrationEnvSchema, {
        DIRECT_URL:
          "postgresql://foa_migrator:p@ep-quiet-sun-a1b2c3.ap-southeast-1.aws.neon.tech/foa?sslmode=verify-full",
      }).DIRECT_URL
    ).toMatch(/^postgresql:/);
  });

  it("only accepts a postgres URL", () => {
    expect(() =>
      parseEnv(migrationEnvSchema, { DIRECT_URL: "not a url" })
    ).toThrow(/must be a postgres:\/\/ .*\n.*at DIRECT_URL/);
  });

  it("reads APP_ENV", () => {
    expect(
      parseEnv(migrationEnvSchema, {
        DIRECT_URL: DATABASE_URL,
        APP_ENV: "ci",
        VERCEL_GIT_PULL_REQUEST_ID: "12",
      })
    ).toEqual({ DIRECT_URL: DATABASE_URL, APP_ENV: "ci" });
  });

  it("requires APP_ENV on Vercel", () => {
    expect(() =>
      parseEnv(migrationEnvSchema, { DIRECT_URL: DATABASE_URL, VERCEL: "1" })
    ).toThrow(/APP_ENV is not set/);
    expect(() =>
      parseEnv(migrationEnvSchema, {
        DIRECT_URL: DATABASE_URL,
        APP_ENV: "prod",
      })
    ).toThrow(/APP_ENV/);
  });

  it("needs no APP_URL", () => {
    expect(
      parseEnv(migrationEnvSchema, {
        DIRECT_URL: DATABASE_URL,
        APP_ENV: "production",
      }).APP_ENV
    ).toBe("production");
  });
});

describe("envSchema storage", () => {
  const DSN = "https://abc123@o1.ingest.us.sentry.io/4507";
  const R2 = {
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_WEB_ACCESS_KEY_ID: "test-access-key-id",
    R2_WEB_SECRET_ACCESS_KEY: "test-secret-access-key",
    R2_BUCKET: "foa-files-nonprod",
  };

  it("reads the R2 variables", () => {
    expect(parseEnv(envSchema, { DATABASE_URL, ...R2 })).toMatchObject(R2);
  });

  it("lets every environment leave all of them out, production included", () => {
    // Production storage waits for FOA's R2 buckets; until then it refuses.
    const production = parseEnv(envSchema, {
      DATABASE_URL,
      APP_ENV: "production",
      APP_URL: SITE,
      FOA_AUTH_SECRET: SECRET,
      NEXT_PUBLIC_SENTRY_DSN: DSN,
      // Production also needs field keys.
      FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
    });
    expect(production.R2_BUCKET).toBeUndefined();
  });

  it("refuses part of the R2 config, naming what is missing", () => {
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, R2_BUCKET: R2.R2_BUCKET })
    ).toThrow(/R2 is half configured[\s\S]*R2_ACCOUNT_ID/);
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        R2_WEB_ACCESS_KEY_ID: R2.R2_WEB_ACCESS_KEY_ID,
      })
    ).toThrow(
      /R2 is half configured[\s\S]*R2_WEB_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET/
    );
  });

  it("lets the website's key alone open its storage, never the Worker's or media consumer's", async () => {
    const shared = { R2_ACCOUNT_ID: R2.R2_ACCOUNT_ID, R2_BUCKET: R2.R2_BUCKET };
    const parsed = (values: Record<string, string>) =>
      parseEnv(envSchema, { DATABASE_URL, ...values });
    // Its key present: R2 with that key.
    expect(r2ConfigOf(parsed(R2))).toEqual({
      accountId: R2.R2_ACCOUNT_ID,
      accessKeyId: R2.R2_WEB_ACCESS_KEY_ID,
      secretAccessKey: R2.R2_WEB_SECRET_ACCESS_KEY,
    });
    // Another part's key present while its own is missing: the schema
    // accepts it (every Function sees every variable), and the website
    // never borrows it.
    const others = parsed({
      ...shared,
      R2_WORKER_ACCESS_KEY_ID: "worker-key",
      R2_WORKER_SECRET_ACCESS_KEY: "worker-secret",
      R2_MEDIA_ACCESS_KEY_ID: "media-key",
      R2_MEDIA_SECRET_ACCESS_KEY: "media-secret",
    });
    expect(r2ConfigOf(others)).toBeNull();
    // Its key missing: storage work is refused with a clear error.
    for (const values of [shared, others]) {
      const storage = storageFor({
        ...values,
        APP_ENV: "ci",
        APP_URL: "https://ci.example.test",
      });
      await expect(storage.head({ bucket: "b", key: "k" })).rejects.toThrow(
        /R2_WEB_ACCESS_KEY_ID/
      );
    }
  });

  it("refuses an account id or bucket name R2 wouldn't have", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        ...R2,
        R2_ACCOUNT_ID: "evil.example.com/x",
      })
    ).toThrow(/at R2_ACCOUNT_ID/);
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, ...R2, R2_BUCKET: "Foa_Files" })
    ).toThrow(/at R2_BUCKET/);
  });

  it("accepts a supported jurisdiction with complete storage settings", () => {
    expect(
      parseEnv(envSchema, { DATABASE_URL, ...R2, R2_JURISDICTION: "eu" })
        .R2_JURISDICTION
    ).toBe("eu");
    for (const jurisdiction of ["apac", "eu.evil.example"]) {
      expect(() =>
        parseEnv(envSchema, {
          DATABASE_URL,
          ...R2,
          R2_JURISDICTION: jurisdiction,
        })
      ).toThrow(/at R2_JURISDICTION/);
    }
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, R2_JURISDICTION: "us" })
    ).toThrow(/R2 is half configured/);
  });

  it("reads where the public bucket is served, on https only", () => {
    expect(
      parseEnv(envSchema, {
        DATABASE_URL,
        PUBLIC_ASSET_BASE_URL: "https://assets.friendsofanimals.dev/",
      }).PUBLIC_ASSET_BASE_URL
    ).toBe("https://assets.friendsofanimals.dev/");
    for (const bad of [
      "assets.friendsofanimals.dev",
      "http://assets.example",
    ]) {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, PUBLIC_ASSET_BASE_URL: bad })
      ).toThrow(/at PUBLIC_ASSET_BASE_URL/);
    }
  });
});

describe("envSchema: CSP_MODE", () => {
  it("defaults to report-only when unset or empty", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).CSP_MODE).toBe("report-only");
    expect(parseEnv(envSchema, { DATABASE_URL, CSP_MODE: "" }).CSP_MODE).toBe(
      "report-only"
    );
  });

  it("accepts report-only and enforce", () => {
    expect(
      parseEnv(envSchema, { DATABASE_URL, CSP_MODE: "report-only" }).CSP_MODE
    ).toBe("report-only");
    expect(
      parseEnv(envSchema, { DATABASE_URL, CSP_MODE: "enforce" }).CSP_MODE
    ).toBe("enforce");
  });

  it.each(["strict", "on", "true", "REPORT-ONLY"])(
    "rejects invalid CSP_MODE=%s",
    (CSP_MODE) => {
      expect(() => parseEnv(envSchema, { DATABASE_URL, CSP_MODE })).toThrow(
        /at CSP_MODE/
      );
    }
  );
});

describe("envSchema: FILE_PROCESSING", () => {
  it("defaults to empty when unset or blank", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).FILE_PROCESSING).toEqual([]);
    expect(
      parseEnv(envSchema, { DATABASE_URL, FILE_PROCESSING: "" }).FILE_PROCESSING
    ).toEqual([]);
    expect(
      parseEnv(envSchema, { DATABASE_URL, FILE_PROCESSING: "   " })
        .FILE_PROCESSING
    ).toEqual([]);
  });

  it.each([
    ["scan", ["scan"]],
    ["scan,images", ["scan", "images"]],
    ["scan,consent_uploads", ["scan", "consent_uploads"]],
    ["scan,images,stamping", ["scan", "images", "stamping"]],
    ["scan,video", ["scan", "video"]],
    ["scan,essay_pdf", ["scan", "essay_pdf"]],
    [
      " scan, images, stamping, consent_uploads, video, essay_pdf, scan ",
      ["scan", "images", "stamping", "consent_uploads", "video", "essay_pdf"],
    ],
  ])("accepts valid FILE_PROCESSING=%s", (FILE_PROCESSING, expected) => {
    expect(
      parseEnv(envSchema, { DATABASE_URL, FILE_PROCESSING }).FILE_PROCESSING
    ).toEqual(expected);
  });

  it.each(["stamp", "scan,unknown", "scan,"])(
    "rejects unknown step in FILE_PROCESSING=%s",
    (FILE_PROCESSING) => {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, FILE_PROCESSING })
      ).toThrow(/at FILE_PROCESSING/);
    }
  );

  it.each([
    ["images", /images requires scan/],
    ["consent_uploads", /consent_uploads requires scan/],
    ["stamping", /stamping requires scan and images/],
    ["scan,stamping", /stamping requires scan and images/],
    ["images,stamping", /stamping requires scan and images/],
    ["images,consent_uploads", /consent_uploads requires scan/],
    ["video", /video requires scan/],
    ["essay_pdf", /essay_pdf requires scan/],
    ["images,video", /video requires scan/],
    ["images,essay_pdf", /essay_pdf requires scan/],
  ])(
    "rejects missing prerequisites in FILE_PROCESSING=%s",
    (FILE_PROCESSING, pattern) => {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, FILE_PROCESSING })
      ).toThrow(pattern);
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, FILE_PROCESSING })
      ).toThrow(/at FILE_PROCESSING/);
    }
  );

  it("requires SANDBOX_REGION and SANDBOX_MEDIA_SNAPSHOT_ID in production when video or essay_pdf is enabled", () => {
    const prod = {
      DATABASE_URL,
      APP_ENV: "production",
      APP_URL: SITE,
      FOA_AUTH_SECRET: SECRET,
      FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
      NEXT_PUBLIC_SENTRY_DSN: "https://abc123@o1.ingest.us.sentry.io/4507",
    };

    // Unset by default: production stays valid with FILE_PROCESSING empty or images-only.
    expect(parseEnv(envSchema, prod).SANDBOX_MEDIA_SNAPSHOT_ID).toBeUndefined();
    expect(
      parseEnv(envSchema, { ...prod, FILE_PROCESSING: "scan,images" })
        .SANDBOX_MEDIA_SNAPSHOT_ID
    ).toBeUndefined();

    // Missing snapshot or region fails fast when video or essay_pdf is requested in production.
    for (const FILE_PROCESSING of ["scan,video", "scan,essay_pdf"]) {
      expect(() => parseEnv(envSchema, { ...prod, FILE_PROCESSING })).toThrow(
        /SANDBOX_REGION[\s\S]*SANDBOX_MEDIA_SNAPSHOT_ID/
      );
      expect(() =>
        parseEnv(envSchema, {
          ...prod,
          FILE_PROCESSING,
          SANDBOX_REGION: "sin1",
        })
      ).toThrow(/SANDBOX_MEDIA_SNAPSHOT_ID/);
      expect(() =>
        parseEnv(envSchema, {
          ...prod,
          FILE_PROCESSING,
          SANDBOX_MEDIA_SNAPSHOT_ID: "snap_media_123",
        })
      ).toThrow(/SANDBOX_REGION/);

      const ok = parseEnv(envSchema, {
        ...prod,
        FILE_PROCESSING,
        SANDBOX_REGION: "sin1",
        SANDBOX_MEDIA_SNAPSHOT_ID: "snap_media_123",
      });
      expect(ok.SANDBOX_REGION).toBe("sin1");
      expect(ok.SANDBOX_MEDIA_SNAPSHOT_ID).toBe("snap_media_123");
    }

    // Invalid snapshot IDs are rejected without echoing the bad value.
    let message = "";
    try {
      parseEnv(envSchema, {
        ...prod,
        SANDBOX_MEDIA_SNAPSHOT_ID: "bad_secret_snap_value",
      });
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/SANDBOX_MEDIA_SNAPSHOT_ID/);
    expect(message).not.toContain("bad_secret_snap_value");
  });
});

describe("the helper's keys", () => {
  it("are all optional, and only a clear yes spends money", () => {
    const local = { DATABASE_URL, APP_URL: "http://localhost:3000" };
    expect(parseEnv(envSchema, local)).not.toHaveProperty("HELPER_LIVE");
    expect(
      parseEnv(envSchema, {
        ...local,
        AI_GATEWAY_API_KEY: "",
        PARALLEL_API_KEY: "",
        HELPER_LIVE: "",
      }).HELPER_LIVE
    ).toBeUndefined();
    expect(() =>
      parseEnv(envSchema, { ...local, HELPER_LIVE: "true" })
    ).toThrow(/HELPER_LIVE/);
  });
});
