import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { RAZORPAY_VARIABLES, RESEND_VARIABLES } from "../src/env.schema";
import { SETTINGS } from "../src/server/modules/settings/catalogue";
import { PRODUCTION_EMAIL_FROM } from "../src/server/ports/email-sender-for";
import { RAZORPAY_WEBHOOK_EVENTS } from "../src/server/ports/razorpay/webhook";
import { WEBHOOK_PATH } from "./open-donations-checks";

// The owner's wizard (#505) names the variables, the sender and the
// webhook the code uses. Its words drift from the code silently, so these
// pin them; the stages themselves need a human and are traced by hand.

const WIZARD = fileURLToPath(
  new URL("./open-donations-wizard.sh", import.meta.url)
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

const REHEARSAL_RESEND_KEY = "re_rehearsal_only_sending_key";

/**
 * Runs `wizard.sh test` from an empty checkout with fake `vercel` and
 * `pnpm` (every check passes) on PATH, answering with `answers`, one per
 * line, until stage 5 asks whether the domain is verified and gets "n".
 * Returns what the wizard printed and every `vercel` call (a call that
 * reads stdin logs it on the next line).
 */
async function rehearsalResendStage(resendInstalled: boolean) {
  const root = mkdtempSync(join(tmpdir(), "foa-wizard-"));
  const bin = join(root, "bin");
  const checkout = join(root, "checkout");
  const log = join(root, "vercel.log");
  mkdirSync(bin);
  mkdirSync(join(checkout, "scripts"), { recursive: true });
  writeFileSync(join(checkout, "scripts/open-donations-check-cli.ts"), "");
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake(
    "vercel",
    `printf '%s\\n' "$*" >> "$VERCEL_LOG"
if [[ "$1 $2" == "env add" ]]; then printf 'stdin=%s\\n' "$(cat)" >> "$VERCEL_LOG"; fi
exit 0`
  );
  // pnpm -s exec tsx scripts/open-donations-check-cli.ts <check> [args]
  fake(
    "pnpm",
    `case "$5" in origin) printf '%s\\n' "$6" ;; vercel-env) cat >/dev/null; echo listed ;; *) echo ok ;; esac`
  );
  fake("curl", "exit 0");
  fake("xdg-open", "exit 0");

  const answers = [
    "", // ready
    // 1: the rehearsal project, its address, no bypass secret
    "y",
    "https://rehearsal.example.test",
    "",
    "",
    // 2-3: Razorpay test keys and the webhook secret
    "rzp_test_1DP5mmOlF5G5ag",
    "key-secret",
    "",
    "webhook-secret",
    "",
    // 4: Resend
    ...(resendInstalled ? ["y"] : ["n", "ap-northeast-1", "y"]),
    REHEARSAL_RESEND_KEY,
    "y",
    "",
    // 5: not verified yet, so the wizard stops here
    "n",
  ];
  const run = await bash([WIZARD, "test"], {
    cwd: checkout,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      VERCEL_LOG: log,
    },
    input: answers.join("\n") + "\n",
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
  return { ...run, calls };
}

describe("open-donations wizard", () => {
  it("parses as bash", async () => {
    expect(await bash(["-n", WIZARD])).toEqual({ code: 0, output: "" });
  });

  it("asks for a mode before anything else", async () => {
    const result = await bash([WIZARD]);
    expect(result.code).toBe(2);
    expect(result.output).toMatch(/Usage: .* test\|live/);
  });

  it("sets exactly the Razorpay and Resend variables the app reads", () => {
    expect(bashArray("RAZORPAY_VARIABLES")).toEqual([...RAZORPAY_VARIABLES]);
    expect(bashArray("RESEND_VARIABLES")).toEqual([...RESEND_VARIABLES]);
  });

  it("names the sender production sends from", () => {
    expect(PRODUCTION_EMAIL_FROM).toContain(`<${bashString("SENDER")}>`);
    expect(bashString("SENDER")).toMatch(
      new RegExp(`@${bashString("SITE_DOMAIN").replace(".", "\\.")}$`)
    );
  });

  it("points Razorpay at the webhook route that exists", () => {
    expect(bashString("WEBHOOK_PATH")).toBe(WEBHOOK_PATH);
    expect(
      existsSync(
        fileURLToPath(
          new URL(`../src/app${WEBHOOK_PATH}/route.ts`, import.meta.url)
        )
      )
    ).toBe(true);
  });

  it("subscribes to exactly the events the webhook reads", () => {
    expect(bashArray("WEBHOOK_EVENTS")).toEqual([...RAZORPAY_WEBHOOK_EVENTS]);
  });

  it("lists the same webhook events in the README's go-live step", () => {
    const readme = readFileSync(
      fileURLToPath(new URL("../README.md", import.meta.url)),
      "utf8"
    );
    const step = readme
      .split("\n")
      .find((line) => line.startsWith("1. **Razorpay live**"));
    const named = [...(step ?? "").matchAll(/`([a-z]+\.[a-z_]+)`/g)].map(
      (match) => match[1]
    );
    expect(named).toEqual([...RAZORPAY_WEBHOOK_EVENTS]);
  });

  // ADR 0001: the rehearsal has its own provider credentials, so it never
  // gets the team's Marketplace Resend key, which production uses (c1).
  describe("test mode gives the rehearsal its own Resend key", () => {
    it("sets a sending key it asks for on the Preview, and connects nothing", async () => {
      const run = await rehearsalResendStage(true);

      expect(run.output).toContain("Sending access");
      expect(run.calls).toContain(
        "env add RESEND_API_KEY --environment preview --force --sensitive --yes\n" +
          `stdin=${REHEARSAL_RESEND_KEY}\n`
      );
      expect(run.calls).not.toContain("integration resource connect");
      expect(run.calls).not.toContain("integration add");
      expect(run.output).not.toContain(REHEARSAL_RESEND_KEY);
      expect(run.output).toContain("Re-run once Resend shows Verified.");
    });

    it("installs Resend on the team without connecting it to the rehearsal", async () => {
      const run = await rehearsalResendStage(false);

      expect(run.calls).toMatch(
        /^integration add resend\/resend-email .*--no-connect/m
      );
      expect(run.calls).not.toContain("integration resource connect");
      expect(run.calls).toContain(`stdin=${REHEARSAL_RESEND_KEY}\n`);
    });
  });

  // #504 asks for an expired pending donation on the rehearsal. Test mode
  // gets one with what exists: the shortest expiry the setting allows and
  // one run of the nightly schedule, which expires due donations.
  it("expires an unpaid donation in test mode with the real setting and schedule", () => {
    const text = wizard();
    const expiry = SETTINGS["donations.pendingExpiryHours"];
    const schedules = Object.keys(
      JSON.parse(
        readFileSync(
          fileURLToPath(new URL("../vercel.json", import.meta.url)),
          "utf8"
        )
      ).schedules
    );

    if (expiry.input.kind !== "integer") throw new Error("not an integer");
    expect(text).toContain(
      `donations.pendingExpiryHours → ${expiry.input.min}`
    );
    expect(text).toContain(`donations.pendingExpiryHours → ${expiry.default}`);
    expect(schedules).toContain(bashString("EXPIRY_SCHEDULE"));
    expect(text).toContain("vercel schedules invoke $EXPIRY_SCHEDULE --user");
  });
});
