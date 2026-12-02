import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  buildEnvSchema,
  envSchema,
  migrationEnvSchema,
  parseEnv,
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
    for (const appEnv of ["local", "preview", "staging", "production"]) {
      expect(
        parseEnv(buildEnvSchema, { APP_ENV: appEnv, APP_URL: SITE }).APP_ENV
      ).toBe(appEnv);
    }
    expect(() => parseEnv(buildEnvSchema, { APP_ENV: "prod" })).toThrow(
      /APP_ENV/
    );
  });

  it("requires APP_URL on every APP_ENV but local", () => {
    for (const appEnv of ["preview", "staging", "production"]) {
      expect(() => parseEnv(buildEnvSchema, { APP_ENV: appEnv })).toThrow(
        /APP_URL is not set[\s\S]*at APP_URL/
      );
    }
    expect(parseEnv(buildEnvSchema, { APP_ENV: "local" }).APP_URL).toBe(
      "http://localhost:3000"
    );
  });

  it("defaults a preview's APP_URL to its Vercel branch URL", () => {
    const vercel = {
      VERCEL: "1",
      APP_ENV: "preview",
      VERCEL_BRANCH_URL: "foa-git-map-foa.vercel.app",
      VERCEL_URL: "foa-abc123-foa.vercel.app",
    };
    expect(parseEnv(buildEnvSchema, vercel)).toEqual({
      NODE_ENV: "development",
      APP_ENV: "preview",
      APP_URL: "https://foa-git-map-foa.vercel.app",
    });
    expect(
      parseEnv(buildEnvSchema, { ...vercel, VERCEL_BRANCH_URL: "" }).APP_URL
    ).toBe("https://foa-abc123-foa.vercel.app");
    expect(parseEnv(buildEnvSchema, { ...vercel, APP_URL: SITE }).APP_URL).toBe(
      SITE
    );
  });

  it("says so when a preview has neither APP_URL nor a Vercel URL", () => {
    expect(() =>
      parseEnv(buildEnvSchema, { VERCEL: "1", APP_ENV: "preview" })
    ).toThrow(/APP_URL is not set[\s\S]*VERCEL_BRANCH_URL[\s\S]*at APP_URL/);
  });

  it("never defaults APP_URL on staging or production", () => {
    for (const appEnv of ["staging", "production"]) {
      expect(() =>
        parseEnv(buildEnvSchema, {
          VERCEL: "1",
          APP_ENV: appEnv,
          VERCEL_BRANCH_URL: "foa-git-main-foa.vercel.app",
          VERCEL_URL: "foa-abc123-foa.vercel.app",
        })
      ).toThrow(/APP_URL is not set/);
    }
  });

  it("requires APP_ENV on Vercel", () => {
    expect(() => parseEnv(buildEnvSchema, { VERCEL: "1" })).toThrow(
      /APP_ENV is not set[\s\S]*at APP_ENV/
    );
    const config = parseEnv(buildEnvSchema, {
      VERCEL: "1",
      APP_ENV: "production",
      APP_URL: SITE,
    });
    expect(config).toEqual({
      NODE_ENV: "development",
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

  it("reads the Umami website id and origin, which may be left out", () => {
    const umami = {
      NEXT_PUBLIC_UMAMI_WEBSITE_ID: "94db1cb1-74f4-4a40-ad6c-962362670409",
      UMAMI_ORIGIN: "https://stats.shipped-it.dev",
    };
    expect(parseEnv(buildEnvSchema, umami)).toMatchObject(umami);
    expect(parseEnv(buildEnvSchema, {})).not.toHaveProperty("UMAMI_ORIGIN");
  });

  it("refuses an Umami website id that isn't a UUID", () => {
    expect(() =>
      parseEnv(buildEnvSchema, { NEXT_PUBLIC_UMAMI_WEBSITE_ID: "shipped-it" })
    ).toThrow(/NEXT_PUBLIC_UMAMI_WEBSITE_ID/);
  });

  it("refuses an Umami origin that isn't https", () => {
    for (const origin of ["http://stats.shipped-it.dev", "stats.example"]) {
      expect(() => parseEnv(buildEnvSchema, { UMAMI_ORIGIN: origin })).toThrow(
        /UMAMI_ORIGIN/
      );
    }
  });

  // next.config.ts's rewrites refuse these too, but only once a build loads.
  it("refuses an Umami origin with a path, query or fragment", () => {
    for (const origin of [
      "https://shipped-it.dev/umami",
      "https://stats.shipped-it.dev/?site=1",
      "https://stats.shipped-it.dev/#top",
    ]) {
      expect(() => parseEnv(buildEnvSchema, { UMAMI_ORIGIN: origin })).toThrow(
        /UMAMI_ORIGIN/
      );
    }
    expect(
      parseEnv(buildEnvSchema, {
        UMAMI_ORIGIN: "https://stats.shipped-it.dev/",
      }).UMAMI_ORIGIN
    ).toBe("https://stats.shipped-it.dev/");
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
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, APP_ENV: "staging" })
    ).toThrow(/APP_URL is not set/);
    expect(() => parseEnv(envSchema, { DATABASE_URL, VERCEL: "1" })).toThrow(
      /APP_ENV is not set/
    );
  });

  it("reports a missing APP_ENV alongside a missing DATABASE_URL", () => {
    expect(() => parseEnv(envSchema, { VERCEL: "1" })).toThrow(
      /DATABASE_URL is not set[\s\S]*APP_ENV is not set/
    );
  });

  it("fails a preview that can't name its database", () => {
    const preview = { DATABASE_URL, APP_ENV: "preview", APP_URL: SITE };
    expect(() => parseEnv(envSchema, preview)).toThrow(
      /name its database[\s\S]*at VERCEL_GIT_COMMIT_REF/
    );
    expect(() =>
      parseEnv(envSchema, { ...preview, VERCEL_GIT_PULL_REQUEST_ID: "" })
    ).toThrow(/name its database/);
  });

  it("keeps the variables that name a preview's database", () => {
    const config = parseEnv(envSchema, {
      DATABASE_URL,
      APP_ENV: "preview",
      APP_URL: SITE,
      VERCEL_GIT_PULL_REQUEST_ID: "12",
      VERCEL_GIT_COMMIT_REF: "map",
    });
    expect(config.VERCEL_GIT_PULL_REQUEST_ID).toBe("12");
    expect(config.VERCEL_GIT_COMMIT_REF).toBe("map");
  });

  it("only needs them on previews", () => {
    expect(
      parseEnv(envSchema, {
        DATABASE_URL,
        APP_ENV: "staging",
        APP_URL: SITE,
        BETTER_AUTH_SECRET: SECRET,
        FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
      }).APP_ENV
    ).toBe("staging");
  });

  it.each(["staging", "production"])(
    "requires BETTER_AUTH_SECRET on %s",
    (APP_ENV) => {
      expect(() =>
        parseEnv(envSchema, { DATABASE_URL, APP_ENV, APP_URL: SITE })
      ).toThrow(/BETTER_AUTH_SECRET is not set[\s\S]*at BETTER_AUTH_SECRET/);
    }
  );

  it("lets a local run or a preview go without BETTER_AUTH_SECRET", () => {
    expect(parseEnv(envSchema, { DATABASE_URL }).BETTER_AUTH_SECRET).toBe(
      undefined
    );
  });

  it("refuses a BETTER_AUTH_SECRET shorter than 32 characters", () => {
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, BETTER_AUTH_SECRET: "short" })
    ).toThrow(/at least 32 characters[\s\S]*at BETTER_AUTH_SECRET/);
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

describe("envSchema: field encryption keys", () => {
  const KEYS = "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
  const HMAC = "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=";
  const deployed = {
    DATABASE_URL,
    APP_URL: SITE,
    BETTER_AUTH_SECRET: SECRET,
    // Production also needs error tracking (#66).
    NEXT_PUBLIC_SENTRY_DSN: "https://abc123@o1.ingest.us.sentry.io/4507",
  };

  it.each(["staging", "production"] as const)(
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

  it("lets a local run or a preview go without them", () => {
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
  const staging = {
    DATABASE_URL,
    APP_ENV: "staging",
    APP_URL: SITE,
    BETTER_AUTH_SECRET: SECRET,
    // Staging and production also need field keys (#58).
    FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
  };
  const production = { ...staging, APP_ENV: "production" };

  it("leaves NEXT_PUBLIC_SENTRY_DSN optional outside production", () => {
    for (const appEnv of ["local", "preview", "staging"]) {
      const config = parseEnv(envSchema, {
        ...staging,
        APP_ENV: appEnv,
        VERCEL_GIT_COMMIT_REF: "map",
      });
      expect(config).not.toHaveProperty("NEXT_PUBLIC_SENTRY_DSN");
    }
    expect(
      parseEnv(envSchema, { ...staging, NEXT_PUBLIC_SENTRY_DSN: DSN })
    ).toHaveProperty("NEXT_PUBLIC_SENTRY_DSN", DSN);
  });

  it("fails the start on a malformed DSN without repeating it", () => {
    const malformed = "https://secret-key-9f2c@o1.ingest.us.sentry.io/";
    let message = "";
    try {
      parseEnv(envSchema, { ...staging, NEXT_PUBLIC_SENTRY_DSN: malformed });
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
      parseEnv(envSchema, { ...staging, VERCEL_GIT_COMMIT_SHA: "6f97d80" })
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

describe("envSchema: SES email", () => {
  const SES = {
    SES_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
    SES_SECRET_ACCESS_KEY: "test-ses-secret-access-key",
    SES_FROM: "Friends of Animals <no-reply@friendsofanimals.dev>",
  };

  it("leaves SES unset by default, in ap-south-1 and the sandbox", () => {
    const config = parseEnv(envSchema, { DATABASE_URL });
    expect(config).toMatchObject({
      SES_REGION: "ap-south-1",
      SES_PRODUCTION_ACCESS: false,
    });
    expect(config.SES_ACCESS_KEY_ID).toBeUndefined();
    expect(config.SES_SECRET_ACCESS_KEY).toBeUndefined();
    expect(config.SES_FROM).toBeUndefined();
    expect(config.SES_CONFIGURATION_SET).toBeUndefined();
  });

  it("reads the key, the sender and the configuration set", () => {
    const config = parseEnv(envSchema, {
      DATABASE_URL,
      ...SES,
      SES_REGION: "eu-west-1",
      SES_CONFIGURATION_SET: "foa-prod",
    });
    expect(config).toMatchObject({
      ...SES,
      SES_REGION: "eu-west-1",
      SES_CONFIGURATION_SET: "foa-prod",
    });
  });

  it("refuses part of SES's key and sender, naming what is missing", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        SES_ACCESS_KEY_ID: SES.SES_ACCESS_KEY_ID,
      })
    ).toThrow(
      /SES_SECRET_ACCESS_KEY is not set[\s\S]*all three or none[\s\S]*SES_FROM is not set/
    );
  });

  it("never echoes the secret in its error", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        SES_SECRET_ACCESS_KEY: SES.SES_SECRET_ACCESS_KEY,
      })
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining("test-ses-secret-access-key"),
      })
    );
  });

  it('reads SES_PRODUCTION_ACCESS as "true" or "false", nothing else', () => {
    const read = (value: string) =>
      parseEnv(envSchema, {
        DATABASE_URL,
        ...SES,
        SES_PRODUCTION_ACCESS: value,
      }).SES_PRODUCTION_ACCESS;
    expect(read("true")).toBe(true);
    expect(read("false")).toBe(false);
    expect(() => read("yes")).toThrow(/SES_PRODUCTION_ACCESS/);
  });

  it("refuses a sender without an address, a key id with a space and a made-up region", () => {
    expect(() =>
      parseEnv(envSchema, {
        DATABASE_URL,
        ...SES,
        SES_FROM: "Friends of Animals",
        SES_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE ",
        SES_REGION: "mumbai",
      })
    ).toThrow(/at SES_REGION[\s\S]*at SES_ACCESS_KEY_ID[\s\S]*at SES_FROM/);
  });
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
        BETTER_AUTH_SECRET: SECRET,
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

  it("reads APP_ENV and the variables that name a preview's database", () => {
    const config = parseEnv(migrationEnvSchema, {
      DIRECT_URL: DATABASE_URL,
      APP_ENV: "preview",
      VERCEL_GIT_PULL_REQUEST_ID: "",
      VERCEL_GIT_COMMIT_REF: "feature/map",
    });
    expect(config).toEqual({
      DIRECT_URL: DATABASE_URL,
      APP_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "feature/map",
    });
  });

  it("fails a preview that can't name its database", () => {
    expect(() =>
      parseEnv(migrationEnvSchema, {
        DIRECT_URL: DATABASE_URL,
        APP_ENV: "preview",
      })
    ).toThrow(/name its database[\s\S]*at VERCEL_GIT_COMMIT_REF/);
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

  it("accepts a staging build from main without naming a preview database", () => {
    expect(
      parseEnv(migrationEnvSchema, {
        DIRECT_URL: DATABASE_URL,
        VERCEL: "1",
        APP_ENV: "staging",
        VERCEL_GIT_PULL_REQUEST_ID: "",
        VERCEL_GIT_COMMIT_REF: "main",
      }).APP_ENV
    ).toBe("staging");
  });
});

describe("envSchema storage", () => {
  const DSN = "https://abc123@o1.ingest.us.sentry.io/4507";
  const R2 = {
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret-access-key",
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
      BETTER_AUTH_SECRET: SECRET,
      NEXT_PUBLIC_SENTRY_DSN: DSN,
      // Production also needs field keys (#58).
      FIELD_ENCRYPTION_KEYS: "1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      FIELD_HMAC_KEY: "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
    });
    expect(production.R2_BUCKET).toBeUndefined();
  });

  it("refuses part of the R2 config, naming what is missing", () => {
    expect(() =>
      parseEnv(envSchema, { DATABASE_URL, R2_BUCKET: R2.R2_BUCKET })
    ).toThrow(
      /R2 is half configured[\s\S]*R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY/
    );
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
