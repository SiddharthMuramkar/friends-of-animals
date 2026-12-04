// One check of the owner's open-donations wizard (#505), run by
// scripts/open-donations-wizard.sh as
//   tsx scripts/open-donations-check-cli.ts <check> [args]
// Secrets come only from the environment, never the command line, and are
// never printed. Exit 0: passed. 1: failed (the reason is printed). 2: usage.
//
//   key-id <test|live>              RAZORPAY_KEY_ID fits the mode
//   razorpay-keys                   Razorpay accepts RAZORPAY_KEY_ID + _SECRET
//   origin <url>                    prints the https origin of <url>
//   health <origin>                 /api/health is ok
//   webhook <origin>                the deployment accepts RAZORPAY_WEBHOOK_SECRET
//   resend-dns <domain>             Resend's DNS records resolve
//   vercel-env <name>...            `vercel env ls` on stdin lists every name
//   mentions <origin> <path> <word>...  the page names every word
//
// health, webhook and mentions send VERCEL_AUTOMATION_BYPASS_SECRET, when
// set, to get past a protected Preview.

import { readFileSync } from "node:fs";
import { promises as dns } from "node:dns";

import {
  checkHealth,
  checkPageMentions,
  checkRazorpayKeys,
  checkResendDns,
  deploymentOrigin,
  missingVercelEnv,
  probeWebhook,
  razorpayKeyIdProblem,
  type Check,
  type Target,
} from "./open-donations-checks";

const USAGE =
  "Usage: tsx scripts/open-donations-check-cli.ts " +
  "key-id <test|live> | razorpay-keys | origin <url> | health <origin> | " +
  "webhook <origin> | resend-dns <domain> | vercel-env <name>... | " +
  "mentions <origin> <path> <word>...";

function usage(): never {
  console.error(USAGE);
  process.exit(2);
}

function secret(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is not set.`);
    process.exit(2);
  }
  return value;
}

function target(origin: string | undefined): Target {
  const checked = origin ? deploymentOrigin(origin) : null;
  if (!checked) usage();
  const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  return bypassSecret ? { origin: checked, bypassSecret } : { origin: checked };
}

async function runCheck(args: string[]): Promise<Check> {
  const [name, ...rest] = args;
  switch (name) {
    case "key-id": {
      const mode = rest[0];
      if (mode !== "test" && mode !== "live") usage();
      const problem = razorpayKeyIdProblem(mode, secret("RAZORPAY_KEY_ID"));
      return problem
        ? { ok: false, detail: problem }
        : { ok: true, detail: `A ${mode} key id.` };
    }
    case "razorpay-keys":
      return checkRazorpayKeys({
        keyId: secret("RAZORPAY_KEY_ID"),
        keySecret: secret("RAZORPAY_KEY_SECRET"),
      });
    case "origin": {
      const origin = rest[0] ? deploymentOrigin(rest[0]) : null;
      return origin
        ? { ok: true, detail: origin }
        : { ok: false, detail: "Give the deployment's https:// address." };
    }
    case "health":
      return checkHealth(target(rest[0]));
    case "webhook":
      return probeWebhook({
        ...target(rest[0]),
        webhookSecret: secret("RAZORPAY_WEBHOOK_SECRET"),
      });
    case "resend-dns":
      if (!rest[0]) usage();
      return checkResendDns(rest[0], dns);
    case "vercel-env": {
      if (rest.length === 0) usage();
      const missing = missingVercelEnv(readFileSync(0, "utf8"), rest);
      return missing.length === 0
        ? { ok: true, detail: "Every variable is set." }
        : { ok: false, detail: `Not set: ${missing.join(", ")}.` };
    }
    case "mentions": {
      const [origin, path, ...words] = rest;
      if (!path?.startsWith("/") || words.length === 0) usage();
      return checkPageMentions(target(origin), path, words);
    }
    default:
      usage();
  }
}

const check = await runCheck(process.argv.slice(2));
if (check.ok) {
  console.log(check.detail);
} else {
  console.error(check.detail);
  process.exitCode = 1;
}
