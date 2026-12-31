import { execFile } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  FILE_PROCESSING_STEPS,
  RESEND_VARIABLES,
  STORAGE_KEYS,
  envSchema,
  notificationJobEnvSchema,
  parseEnv,
  sandboxMediaEnvSchema,
  scanJobEnvSchemaFor,
} from "../src/env.schema";
import { CSP_MODES } from "../src/lib/csp";
import { R2_JURISDICTIONS } from "../src/lib/r2-origin";
import { SETTINGS } from "../src/server/modules/settings/catalogue";
import {
  PRODUCTION_EMAIL_FROM,
  RESEND_EMAIL_SCOPES,
} from "../src/server/ports/email-sender-for";
import { SANDBOX_REGIONS } from "../src/server/ports/sandbox-runner";

// The contest production launch wizard (scripts/launch-wizard.sh) pins
// production env vars, Resend scopes, R2 keys, sandbox settings, and staged
// /admin/settings switches against the app's real schemas and catalogues.

const WIZARD = fileURLToPath(new URL("./launch-wizard.sh", import.meta.url));
const PACKAGE_JSON = fileURLToPath(new URL("../package.json", import.meta.url));
const LAUNCH_RUNBOOK = fileURLToPath(
  new URL("../docs/launch-runbook.md", import.meta.url)
);

function wizard(): string {
  return readFileSync(WIZARD, "utf8");
}

/** The words of a bash array the wizard declares: NAME=(a b c). */
function bashArray(name: string): string[] {
  const match = new RegExp(`^${name}=\\(([^)]*)\\)$`, "m").exec(wizard());
  if (!match) throw new Error(`The wizard declares no ${name}`);
  return match[1]!.split(/\s+/).filter(Boolean);
}

/** The value of a plain bash assignment: NAME="value". */
function bashString(name: string): string {
  const match = new RegExp(`^${name}="([^"]*)"$`, "m").exec(wizard());
  if (!match) throw new Error(`The wizard declares no ${name}`);
  return match[1]!;
}

function bash(
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {}
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      "bash",
      args,
      { cwd: options.cwd, env: options.env },
      (error, stdout, stderr) => {
        resolve({
          code: error ? Number(error.code ?? 1) : 0,
          output: stdout + stderr,
        });
      }
    );
    child.stdin?.end(options.input ?? "");
  });
}

describe("contest launch wizard", () => {
  it("exists, is executable, parses as bash, and is wired in package.json", async () => {
    expect(existsSync(WIZARD)).toBe(true);
    expect(() => accessSync(WIZARD, constants.X_OK)).not.toThrow();
    expect(await bash(["-n", WIZARD])).toEqual({ code: 0, output: "" });

    const pkg = JSON.parse(readFileSync(PACKAGE_JSON, "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.["owner:launch-wizard"]).toBe(
      "bash scripts/launch-wizard.sh"
    );
  });

  it("prints usage on --help and exits 2 on unknown arguments", async () => {
    const help = await bash([WIZARD, "--help"]);
    expect(help.code).toBe(0);
    expect(help.output).toMatch(/Usage:.*launch-wizard\.sh/);
    expect(help.output).toContain("--dry-run");

    const unknown = await bash([WIZARD, "--not-a-flag"]);
    expect(unknown.code).toBe(2);
    expect(unknown.output).toMatch(/Usage:.*launch-wizard\.sh/);
  });

  it("pins Resend variables, scopes, and default sender to the app contract", () => {
    const resendKeys = Object.keys(notificationJobEnvSchema.shape);

    expect(bashArray("RESEND_VARIABLES")).toEqual([...RESEND_VARIABLES]);
    expect(bashArray("RESEND_OPTIONAL_VARIABLES")).toEqual([
      "RESEND_FROM",
      "RESEND_EMAIL_SCOPE",
    ]);
    for (const variable of bashArray("RESEND_OPTIONAL_VARIABLES")) {
      expect(resendKeys).toContain(variable);
    }
    expect(bashArray("RESEND_EMAIL_SCOPES")).toEqual([...RESEND_EMAIL_SCOPES]);
    expect(PRODUCTION_EMAIL_FROM).toContain(
      `<${bashString("DEFAULT_SENDER")}>`
    );
    expect(bashString("DEFAULT_SENDER")).toMatch(
      new RegExp(`@${bashString("SITE_DOMAIN").replace(".", "\\.")}$`)
    );
  });

  it("pins R2 shared config, 3 scoped token pairs, jurisdictions, and public asset URL to env.schema", () => {
    const mediaKeys = Object.keys(scanJobEnvSchemaFor("media").shape);

    expect(bashArray("R2_WEB_VARIABLES")).toEqual([...STORAGE_KEYS.website]);
    expect(bashArray("R2_WORKER_VARIABLES")).toEqual([...STORAGE_KEYS.worker]);
    expect(bashArray("R2_MEDIA_VARIABLES")).toEqual([...STORAGE_KEYS.media]);
    expect(bashArray("R2_JURISDICTIONS")).toEqual([...R2_JURISDICTIONS]);

    for (const variable of [
      ...bashArray("R2_SHARED_VARIABLES"),
      ...bashArray("R2_OPTIONAL_VARIABLES"),
    ]) {
      expect(mediaKeys).toContain(variable);
    }
    expect(bashArray("R2_OPTIONAL_VARIABLES")).toContain(
      "PUBLIC_ASSET_BASE_URL"
    );
  });

  it("pins FILE_PROCESSING steps, sandbox vars/regions, and CSP modes without assuming closed FILE_PROCESSING_STEPS", () => {
    const wizardSteps = bashArray("FILE_PROCESSING_STEPS");
    const allowedSteps = new Set<string>(FILE_PROCESSING_STEPS);
    expect(wizardSteps.length).toBeGreaterThan(0);
    for (const step of wizardSteps) {
      expect(allowedSteps.has(step)).toBe(true);
    }
    for (const coreStep of ["scan", "images", "stamping", "consent_uploads"]) {
      expect(wizardSteps).toContain(coreStep);
    }

    expect(bashArray("SANDBOX_REGIONS")).toEqual([...SANDBOX_REGIONS]);
    const sandboxKeys = new Set(Object.keys(sandboxMediaEnvSchema.shape));
    for (const variable of bashArray("SANDBOX_VARIABLES")) {
      expect(sandboxKeys.has(variable)).toBe(true);
    }
    expect(bashArray("SANDBOX_VARIABLES")).toEqual(
      expect.arrayContaining([
        "SANDBOX_REGION",
        "SANDBOX_CLAMAV_SNAPSHOT_ID",
        "SANDBOX_CLAMAV_AUTO_REFRESH",
        "SANDBOX_CERTIFICATE_SNAPSHOT_ID",
      ])
    );

    expect(bashArray("CSP_MODES")).toEqual([...CSP_MODES]);
  });

  it("pins core Vercel production variables and never puts DIRECT_URL on Vercel", () => {
    const core = bashArray("CORE_PRODUCTION_VARIABLES");
    expect(core).not.toContain("DIRECT_URL");
    expect(core).not.toContain("PROD_DIRECT_URL");
    expect(core).toEqual(
      expect.arrayContaining([
        "APP_ENV",
        "APP_URL",
        "DATABASE_URL",
        "WORKER_DATABASE_URL",
        "FOA_AUTH_SECRET",
        "FIELD_ENCRYPTION_KEYS",
        "FIELD_HMAC_KEY",
        "WORKOS_API_KEY",
        "WORKOS_CLIENT_ID",
        "WORKOS_COOKIE_PASSWORD",
        "NEXT_PUBLIC_SENTRY_DSN",
      ])
    );

    // Every app-level variable named by the wizard must parse cleanly under envSchema.
    const parsed = parseEnv(envSchema, {
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
      APP_ENV: "production",
      APP_URL: "https://friendsofanimals.dev",
      DATABASE_URL:
        "postgres://foa_app:secret@ep-demo-pooler.ap-southeast-1.aws.neon.tech/foa?sslmode=verify-full",
      FOA_AUTH_SECRET: "a".repeat(64),
      FIELD_ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 1).toString("base64")}`,
      FIELD_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
      WORKOS_API_KEY: "sk_live_example_only",
      WORKOS_CLIENT_ID: "client_example_only",
      WORKOS_COOKIE_PASSWORD: "b".repeat(64),
      NEXT_PUBLIC_SENTRY_DSN: "https://public@o1.ingest.de.sentry.io/1",
      RESEND_API_KEY: "re_example_only",
      RESEND_REPLY_TO: "hello@friendsofanimals.dev",
      RESEND_FROM: "Friends of Animals <contests@friendsofanimals.dev>",
      RESEND_EMAIL_SCOPE: "contests",
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_BUCKET: "foa-prod-uploads",
      R2_WEB_ACCESS_KEY_ID: "web-key-id",
      R2_WEB_SECRET_ACCESS_KEY: "web-key-secret",
      PUBLIC_ASSET_BASE_URL: "https://assets.friendsofanimals.dev",
      FILE_PROCESSING: bashArray("FILE_PROCESSING_STEPS").join(","),
      CSP_MODE: "report-only",
    });
    expect(parsed.RESEND_EMAIL_SCOPE).toBe("contests");
    expect(parsed.PUBLIC_ASSET_BASE_URL).toBe(
      "https://assets.friendsofanimals.dev"
    );
    expect(parsed.FILE_PROCESSING).toEqual(
      expect.arrayContaining(["scan", "images", "stamping", "consent_uploads"])
    );
  });

  it("pins staged activation and pilot keep-off settings to SETTINGS", () => {
    const staged = bashArray("STAGED_SETTINGS");
    const keepOff = bashArray("KEEP_OFF_SETTINGS");

    for (const key of [...staged, ...keepOff]) {
      expect(SETTINGS).toHaveProperty(key);
    }
    expect(staged).toEqual(
      expect.arrayContaining([
        "children.schoolConsentEnabled",
        "children.individualEnabled",
        "auth.signupMode",
        "sms.enabled",
        "contact.formEnabled",
      ])
    );
    expect(keepOff).toEqual(
      expect.arrayContaining([
        "donations.enabled",
        "donations.recurringEnabled",
        "auctions.enabled",
        "clubs.enabled",
        "safeguarding.reportFormApproved",
        "ledger.accountantExport",
      ])
    );
  });

  it("refuses to run outside the repository root", async () => {
    const outside = mkdtempSync(join(tmpdir(), "foa-launch-outside-"));
    const result = await bash([WIZARD], { cwd: outside });
    expect(result.code).toBe(2);
    expect(result.output).toMatch(/repository root/i);
  });

  describe("stubbed-PATH execution, dry-run, and secret safety", () => {
    const SYNTHETIC_SECRETS = {
      resendApiKey: "re_prod_secret_9a8b7c6d5e4f3a2b1c",
      r2WebKeyId: "r2_web_id_synthetic_1111111111",
      r2WebSecret: "r2_web_secret_synthetic_2222222222",
      r2WorkerKeyId: "r2_worker_id_synthetic_3333333333",
      r2WorkerSecret: "r2_worker_secret_synthetic_4444444444",
      r2MediaKeyId: "r2_media_id_synthetic_5555555555",
      r2MediaSecret: "r2_media_secret_synthetic_6666666666",
      directUrl:
        "postgres://foa_migrator:super_secret_migrator_pw@ep-demo.ap-southeast-1.aws.neon.tech/foa?sslmode=verify-full",
      launchCheckDbUrl:
        "postgres://foa_app:super_secret_app_pw@ep-demo-pooler.ap-southeast-1.aws.neon.tech/foa?sslmode=verify-full",
    };

    const ALL_SECRET_VALUES = Object.values(SYNTHETIC_SECRETS);

    function createStubWorkspace(options?: { failFirstLaunchCheck?: boolean }) {
      const root = mkdtempSync(join(tmpdir(), "foa-launch-wizard-"));
      const bin = join(root, "bin");
      const checkout = join(root, "checkout");
      const vercelLog = join(root, "vercel.log");
      const pnpmLog = join(root, "pnpm.log");
      const ghLog = join(root, "gh.log");
      const launchCheckCount = join(root, "launch-check.count");

      mkdirSync(bin);
      mkdirSync(join(checkout, "scripts"), { recursive: true });
      mkdirSync(join(checkout, ".vercel"), { recursive: true });
      writeFileSync(join(checkout, "scripts/launch-check.ts"), "");
      writeFileSync(join(checkout, "scripts/open-donations-check-cli.ts"), "");
      writeFileSync(
        join(checkout, ".vercel/project.json"),
        JSON.stringify({
          projectId: "prj_test",
          projectName: "friends-of-animals",
        })
      );
      writeFileSync(
        join(checkout, "pincodes.csv"),
        "pincode,officename\n400001,Mumbai GPO\n"
      );

      const fake = (name: string, body: string) => {
        writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
        chmodSync(join(bin, name), 0o755);
      };

      fake(
        "vercel",
        `printf '%s\\n' "$*" >> "$VERCEL_LOG"
if [[ "$1 $2" == "env add" ]]; then
  printf 'stdin=%s\\n' "$(cat)" >> "$VERCEL_LOG"
elif [[ "$1" == "whoami" ]]; then
  printf 'foa-operator\\n'
elif [[ "$1 $2" == "env ls" ]]; then
  printf ' APP_ENV Encrypted Production\\n'
elif [[ "$1 $2" == "integration list" ]]; then
  printf ' resend-prod   Resend\\n'
fi
exit 0`
      );

      fake(
        "pnpm",
        `printf '%s\\n' "$*" >> "$PNPM_LOG"
if [[ "$1" == "owner:launch-check" ]]; then
  count=0
  [[ -f "$LAUNCH_CHECK_COUNT" ]] && count=$(cat "$LAUNCH_CHECK_COUNT")
  count=$((count + 1))
  printf '%s' "$count" > "$LAUNCH_CHECK_COUNT"
  printf 'launch-check-env-has-db=%s\\n' "$([[ -n "\${DATABASE_URL:-}" ]] && echo yes || echo no)" >> "$PNPM_LOG"
  printf 'launch-check-env-has-keys=%s\\n' "$([[ -n "\${RESEND_API_KEY:-}" && -n "\${R2_MEDIA_SECRET_ACCESS_KEY:-}" ]] && echo yes || echo no)" >> "$PNPM_LOG"
  if [[ "$FAIL_FIRST_LAUNCH_CHECK" == "1" && "$count" -eq 1 ]]; then
    printf 'BLOCKER: 1 launch blocker remaining\\n'
    exit 1
  fi
  printf 'READY: 0 blockers remaining\\n'
  exit 0
elif [[ "$1" == "directory:import-pincodes" ]]; then
  printf 'import-env-has-direct-url=%s\\n' "$([[ -n "\${DIRECT_URL:-}" ]] && echo yes || echo no)" >> "$PNPM_LOG"
  printf 'Read 1 post offices; saved 1 pin codes.\\n'
  exit 0
elif [[ "$1" == "-s" && "$2" == "exec" && "$3" == "tsx" ]]; then
  case "$5" in
    origin)
      if [[ "$6" == https://* ]]; then
        printf '%s\\n' "\${6%/}"
        exit 0
      fi
      printf 'Give the deployment https:// address.\\n' >&2
      exit 1
      ;;
    vercel-env)
      cat >/dev/null
      echo "Every variable is set."
      exit 0
      ;;
    *)
      echo "ok"
      exit 0
      ;;
  esac
fi
exit 0`
      );

      fake(
        "gh",
        `printf '%s\\n' "$*" >> "$GH_LOG"
exit 0`
      );
      fake("curl", "exit 0");
      fake("xdg-open", "exit 0");

      return {
        root,
        checkout,
        vercelLog,
        pnpmLog,
        ghLog,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          DATABASE_URL: "",
          DIRECT_URL: "",
          VERCEL_LOG: vercelLog,
          PNPM_LOG: pnpmLog,
          GH_LOG: ghLog,
          LAUNCH_CHECK_COUNT: launchCheckCount,
          FAIL_FIRST_LAUNCH_CHECK: options?.failFirstLaunchCheck ? "1" : "0",
        },
      };
    }

    function fullHappyPathAnswers(options?: {
      dryRun?: boolean;
      retryLaunchCheck?: boolean;
      invalidFileProcessingFirst?: boolean;
      declineVercelApply?: boolean;
    }): string[] {
      const dryRun = options?.dryRun ?? false;
      const answers: string[] = [
        "", // banner Ready to start?
        // Stage 1: Vercel project & preflight
        "y", // linked to friends-of-animals
        "friendsofanimals.dev", // SITE_DOMAIN
        "https://friendsofanimals.dev", // ORIGIN
        "", // stage 1 pause
        // Stage 2: Domain DNS & Resend verification
        "y", // Resend already installed on team
        "resend-prod", // RESEND_RESOURCE
        "y", // connect resource to production
        "y", // Resend shows domain as Verified
        "hello@friendsofanimals.dev", // RESEND_REPLY_TO
        "Friends of Animals <contests@friendsofanimals.dev>", // RESEND_FROM
        "contests", // RESEND_EMAIL_SCOPE
        "y", // set/rotate RESEND_API_KEY manually in Stage 6
        SYNTHETIC_SECRETS.resendApiKey,
        "", // stage 2 pause
        // Stage 3: WorkOS custom mail & production auth checks
        "", // created & copied key -> open WorkOS
        "y", // WorkOS test email delivered & credentials verified
        "", // stage 3 pause
        // Stage 4: Cloudflare R2 buckets + 3 scoped tokens + PUBLIC_ASSET_BASE_URL
        "0123456789abcdef0123456789abcdef", // R2_ACCOUNT_ID
        "foa-prod-uploads", // R2_BUCKET
        "", // R2_JURISDICTION (blank = default/APAC)
        "https://assets.friendsofanimals.dev", // PUBLIC_ASSET_BASE_URL
        "y", // enter 3 scoped R2 token pairs now
        SYNTHETIC_SECRETS.r2WebKeyId,
        SYNTHETIC_SECRETS.r2WebSecret,
        SYNTHETIC_SECRETS.r2WorkerKeyId,
        SYNTHETIC_SECRETS.r2WorkerSecret,
        SYNTHETIC_SECRETS.r2MediaKeyId,
        SYNTHETIC_SECRETS.r2MediaSecret,
        "", // stage 4 pause
        // Stage 5: Vercel Sandbox snapshots (ClamAV & Gotenberg)
        "sin1", // SANDBOX_REGION
        "snap_clamav_20261219", // SANDBOX_CLAMAV_SNAPSHOT_ID
        "true", // SANDBOX_CLAMAV_AUTO_REFRESH
        "snap_cert_gotenberg_20261219", // SANDBOX_CERTIFICATE_SNAPSHOT_ID
        "y", // snapshots verified in sin1
        "", // stage 5 pause
        // Stage 6: Vercel Production env vars & redeploy
        ...(options?.invalidFileProcessingFirst
          ? ["images", "scan,stamping"]
          : []),
        "scan,images,stamping,consent_uploads", // FILE_PROCESSING
        options?.declineVercelApply ? "n" : "y", // confirm setting Vercel env vars
      ];

      if (options?.declineVercelApply) {
        return answers;
      }

      answers.push(
        "y", // start Deploy production from main
        "", // stage 6 pause
        // Stage 7: India pincodes directory import
        "y", // import pincodes now
        "pincodes.csv", // PINCODES_CSV
        "ep-demo.ap-southeast-1.aws.neon.tech/foa", // PINCODES_TARGET
        ...(dryRun ? [] : [SYNTHETIC_SECRETS.directUrl]),
        "y", // confirm running directory:import-pincodes
        "", // stage 7 pause
        // Stage 8: Neon production readiness
        "y", // staff admins/2FA, site facts, legal reviews, consent docs, fees ready
        "", // stage 8 pause
        // Stage 9: pnpm owner:launch-check until 0 blockers remain
        ...(dryRun ? [] : [SYNTHETIC_SECRETS.launchCheckDbUrl]),
        ...(options?.retryLaunchCheck ? [""] : []), // press Enter to re-run after 1st failure
        "", // stage 9 pause
        // Stage 10: Staged /admin/settings activation & smoke test
        "y", // smoke test passed while auth.signupMode="listed"
        "y", // smoke-test entries cleaned up
        "", // stage 10 pause
        // Stage 11: Open public signups & optional post-launch switches
        "y", // confirm flipping auth.signupMode="open"
        "", // flipped -> open live site
        "y", // public homepage & /competitions clean
        "" // stage 11 pause
      );

      return answers;
    }

    it("walks all stages, pipes secrets via stdin/env only, retries launch-check, and never writes secrets to .env*", async () => {
      const ws = createStubWorkspace({ failFirstLaunchCheck: true });
      const run = await bash([WIZARD], {
        cwd: ws.checkout,
        env: ws.env,
        input:
          fullHappyPathAnswers({ retryLaunchCheck: true }).join("\n") + "\n",
      });

      expect(run.code).toBe(0);
      expect(run.output).toContain("Setup complete");

      const vercelCalls = readFileSync(ws.vercelLog, "utf8");
      const pnpmCalls = readFileSync(ws.pnpmLog, "utf8");
      const ghCalls = readFileSync(ws.ghLog, "utf8");

      // Sensitive variables go through stdin with --sensitive.
      expect(vercelCalls).toContain(
        "env add RESEND_API_KEY --environment production --force --sensitive --yes\n" +
          `stdin=${SYNTHETIC_SECRETS.resendApiKey}\n`
      );
      for (const [name, value] of [
        ["R2_WEB_ACCESS_KEY_ID", SYNTHETIC_SECRETS.r2WebKeyId],
        ["R2_WEB_SECRET_ACCESS_KEY", SYNTHETIC_SECRETS.r2WebSecret],
        ["R2_WORKER_ACCESS_KEY_ID", SYNTHETIC_SECRETS.r2WorkerKeyId],
        ["R2_WORKER_SECRET_ACCESS_KEY", SYNTHETIC_SECRETS.r2WorkerSecret],
        ["R2_MEDIA_ACCESS_KEY_ID", SYNTHETIC_SECRETS.r2MediaKeyId],
        ["R2_MEDIA_SECRET_ACCESS_KEY", SYNTHETIC_SECRETS.r2MediaSecret],
      ] as const) {
        expect(vercelCalls).toContain(
          `env add ${name} --environment production --force --sensitive --yes\nstdin=${value}\n`
        );
      }

      // Plain variables align with #545 & #546.
      for (const [name, value] of [
        ["RESEND_REPLY_TO", "hello@friendsofanimals.dev"],
        ["RESEND_FROM", "Friends of Animals <contests@friendsofanimals.dev>"],
        ["RESEND_EMAIL_SCOPE", "contests"],
        ["R2_ACCOUNT_ID", "0123456789abcdef0123456789abcdef"],
        ["R2_BUCKET", "foa-prod-uploads"],
        ["PUBLIC_ASSET_BASE_URL", "https://assets.friendsofanimals.dev"],
        ["FILE_PROCESSING", "scan,images,stamping,consent_uploads"],
        ["SANDBOX_REGION", "sin1"],
        ["SANDBOX_CLAMAV_SNAPSHOT_ID", "snap_clamav_20261219"],
        ["SANDBOX_CLAMAV_AUTO_REFRESH", "true"],
        ["SANDBOX_CERTIFICATE_SNAPSHOT_ID", "snap_cert_gotenberg_20261219"],
      ] as const) {
        expect(vercelCalls).toContain(
          `env add ${name} --environment production --force --no-sensitive --yes\nstdin=${value}\n`
        );
      }

      // Deploy production triggered via gh.
      expect(ghCalls).toContain("workflow run Deploy production --ref main");

      // Pincodes import ran with --target and received DIRECT_URL via env only.
      expect(pnpmCalls).toContain(
        "directory:import-pincodes pincodes.csv --target ep-demo.ap-southeast-1.aws.neon.tech/foa"
      );
      expect(pnpmCalls).toContain("import-env-has-direct-url=yes");

      // launch-check was retried until 0 blockers remained.
      const launchCheckRuns = pnpmCalls
        .split("\n")
        .filter((line) => line === "owner:launch-check");
      expect(launchCheckRuns).toHaveLength(2);
      expect(pnpmCalls).toContain("launch-check-env-has-db=yes");

      // Staged activation order: smoke test before auth.signupMode="open", includes contact.formEnabled.
      const smokeIdx = run.output.indexOf('auth.signupMode="listed"');
      const openIdx = run.output.indexOf('auth.signupMode="open"');
      expect(smokeIdx).toBeGreaterThan(-1);
      expect(openIdx).toBeGreaterThan(smokeIdx);
      expect(run.output).toContain("contact.formEnabled");

      // Never echoes secrets to stdout/stderr or command argv.
      for (const secret of ALL_SECRET_VALUES) {
        expect(run.output).not.toContain(secret);
        expect(pnpmCalls).not.toContain(secret);
        expect(ghCalls).not.toContain(secret);
        for (const line of vercelCalls.split("\n")) {
          if (!line.startsWith("stdin=")) {
            expect(line).not.toContain(secret);
          }
        }
      }

      // Never creates .env or .env.local, and never writes any secret to any .env* file.
      expect(existsSync(join(ws.checkout, ".env"))).toBe(false);
      expect(existsSync(join(ws.checkout, ".env.local"))).toBe(false);
      const envFiles = readdirSync(ws.checkout).filter((name) =>
        name.startsWith(".env")
      );
      expect(envFiles).toEqual([".env.launch-wizard"]);
      const stateFilePath = join(ws.checkout, ".env.launch-wizard");
      expect(statSync(stateFilePath).mode & 0o777).toBe(0o600);
      const stateContents = readFileSync(stateFilePath, "utf8");
      for (const secret of ALL_SECRET_VALUES) {
        expect(stateContents).not.toContain(secret);
      }
      expect(stateContents).toContain("RESEND_EMAIL_SCOPE='contests'");
      expect(stateContents).toContain(
        "PUBLIC_ASSET_BASE_URL='https://assets.friendsofanimals.dev'"
      );
      expect(stateContents).toContain(
        "FILE_PROCESSING='scan,images,stamping,consent_uploads'"
      );
    });

    it("stops before mutating Vercel when the operator declines confirmation", async () => {
      const ws = createStubWorkspace();
      const run = await bash([WIZARD], {
        cwd: ws.checkout,
        env: ws.env,
        input:
          fullHappyPathAnswers({ declineVercelApply: true }).join("\n") + "\n",
      });

      expect(run.code).toBe(1);
      const vercelCalls = existsSync(ws.vercelLog)
        ? readFileSync(ws.vercelLog, "utf8")
        : "";
      expect(vercelCalls).not.toContain("env add ");
      for (const secret of ALL_SECRET_VALUES) {
        expect(run.output).not.toContain(secret);
      }
    });

    it("supports --dry-run without mutating Vercel, GitHub, Neon, or writing any .env* file", async () => {
      const ws = createStubWorkspace();
      const run = await bash([WIZARD, "--dry-run"], {
        cwd: ws.checkout,
        env: ws.env,
        input: fullHappyPathAnswers({ dryRun: true }).join("\n") + "\n",
      });

      expect(run.code).toBe(0);
      expect(run.output).toContain("dry-run");
      expect(run.output).toContain("Setup complete");

      const vercelCalls = existsSync(ws.vercelLog)
        ? readFileSync(ws.vercelLog, "utf8")
        : "";
      const pnpmCalls = existsSync(ws.pnpmLog)
        ? readFileSync(ws.pnpmLog, "utf8")
        : "";
      const ghCalls = existsSync(ws.ghLog)
        ? readFileSync(ws.ghLog, "utf8")
        : "";

      expect(vercelCalls).not.toContain("env add ");
      expect(vercelCalls).not.toContain("integration add ");
      expect(vercelCalls).not.toContain("integration resource connect ");
      expect(ghCalls).not.toContain("workflow run");
      expect(pnpmCalls).not.toContain("directory:import-pincodes");

      const envFiles = readdirSync(ws.checkout).filter((name) =>
        name.startsWith(".env")
      );
      expect(envFiles).toEqual([]);

      for (const secret of ALL_SECRET_VALUES) {
        expect(run.output).not.toContain(secret);
      }
    });

    it("rejects invalid FILE_PROCESSING step dependencies and re-prompts", async () => {
      const ws = createStubWorkspace();
      const run = await bash([WIZARD, "--dry-run"], {
        cwd: ws.checkout,
        env: ws.env,
        input:
          fullHappyPathAnswers({
            dryRun: true,
            invalidFileProcessingFirst: true,
          }).join("\n") + "\n",
      });

      expect(run.code).toBe(0);
      expect(run.output).toContain("images requires scan");
      expect(run.output).toContain("stamping requires scan and images");
    });

    it("resumes cleanly from saved non-secret .env.launch-wizard answers without re-entering secrets", async () => {
      const ws = createStubWorkspace();
      const firstRun = await bash([WIZARD], {
        cwd: ws.checkout,
        env: ws.env,
        input: fullHappyPathAnswers().join("\n") + "\n",
      });
      expect(firstRun.code).toBe(0);

      // Clear logs so we only inspect the resumed second run.
      writeFileSync(ws.vercelLog, "");
      writeFileSync(ws.pnpmLog, "");
      writeFileSync(ws.ghLog, "");

      // Re-run pressing Enter on every remembered non-secret prompt and skipping
      // already-provisioned secrets and pincode import.
      const resumeAnswers = [
        "", // banner Ready to start?
        // Stage 1: Enter keeps SITE_DOMAIN and ORIGIN
        "y",
        "",
        "",
        "",
        // Stage 2: Enter keeps RESEND_RESOURCE, RESEND_REPLY_TO, RESEND_FROM, RESEND_EMAIL_SCOPE; N skips rotating RESEND_API_KEY
        "y",
        "",
        "y",
        "y",
        "",
        "",
        "",
        "n",
        "",
        // Stage 3
        "",
        "y",
        "",
        // Stage 4: Enter keeps R2_ACCOUNT_ID, R2_BUCKET, R2_JURISDICTION, PUBLIC_ASSET_BASE_URL; N skips re-entering R2 tokens
        "",
        "",
        "",
        "",
        "n",
        "",
        // Stage 5: Enter keeps SANDBOX_*
        "",
        "",
        "",
        "",
        "y",
        "",
        // Stage 6: Enter keeps FILE_PROCESSING; confirm Vercel apply & deploy
        "",
        "y",
        "y",
        "",
        // Stage 7: N skips already-imported pincodes
        "n",
        "",
        // Stage 8
        "y",
        "",
        // Stage 9: DB URL for read-only launch-check
        SYNTHETIC_SECRETS.launchCheckDbUrl,
        "",
        // Stage 10
        "y",
        "y",
        "",
        // Stage 11
        "y",
        "",
        "y",
        "",
      ];

      const secondRun = await bash([WIZARD], {
        cwd: ws.checkout,
        env: ws.env,
        input: resumeAnswers.join("\n") + "\n",
      });

      expect(secondRun.code).toBe(0);
      expect(secondRun.output).toContain("Setup complete");

      const vercelCalls = readFileSync(ws.vercelLog, "utf8");
      expect(vercelCalls).toContain(
        "env add RESEND_EMAIL_SCOPE --environment production --force --no-sensitive --yes\nstdin=contests\n"
      );
      expect(vercelCalls).toContain(
        "env add FILE_PROCESSING --environment production --force --no-sensitive --yes\nstdin=scan,images,stamping,consent_uploads\n"
      );
      expect(vercelCalls).not.toContain("--sensitive");
      // Keys left on Vercel count as set, or the launch check could never pass.
      expect(readFileSync(ws.pnpmLog, "utf8")).toContain(
        "launch-check-env-has-keys=yes"
      );

      const stateContents = readFileSync(
        join(ws.checkout, ".env.launch-wizard"),
        "utf8"
      );
      for (const secret of ALL_SECRET_VALUES) {
        expect(secondRun.output).not.toContain(secret);
        expect(stateContents).not.toContain(secret);
      }
    });
  });

  it("is documented in docs/launch-runbook.md", () => {
    const runbook = readFileSync(LAUNCH_RUNBOOK, "utf8");
    expect(runbook).toContain("pnpm owner:launch-wizard");
    expect(runbook).toContain("scripts/launch-wizard.sh");
  });
});
