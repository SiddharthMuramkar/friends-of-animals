// The checks behind the owner's open-donations wizard (#505,
// scripts/open-donations-wizard.sh). Each one looks at something the owner
// just set up (Razorpay's keys, the webhook secret on the deployment,
// Resend's DNS records, the Vercel variables, the live pages) and answers
// pass or fail with a reason. None of them prints or returns a secret.
//
// Loads under plain Node: relative imports only.

import { createHmac } from "node:crypto";

/** `test`: Razorpay test mode on a protected Preview. `live`: production. */
export type WizardMode = "test" | "live";

/** The result of one check: whether it passed and what to tell the owner. */
export type Check = { ok: boolean; detail: string };

const KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]{8,32}$/;

/** Why `keyId` is not a Razorpay key id for `mode`, or null when it is. */
export function razorpayKeyIdProblem(
  mode: WizardMode,
  keyId: string
): string | null {
  const match = KEY_ID.exec(keyId);
  if (!match) {
    return "That is not a Razorpay key id (rzp_test_ or rzp_live_ and its id).";
  }
  if (match[1] !== mode) {
    return `${mode} mode needs a rzp_${mode}_ key id.`;
  }
  return null;
}

/** Razorpay's API, where a key pair is checked by listing one order. */
export const RAZORPAY_ORDERS_URL = "https://api.razorpay.com/v1/orders?count=1";

async function reach(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<Response | null> {
  try {
    return await fetchImpl(url, { ...init, redirect: "manual" });
  } catch {
    return null;
  }
}

/** Whether Razorpay accepts the key pair (lists one order with it). */
export async function checkRazorpayKeys(
  keys: { keyId: string; keySecret: string },
  fetchImpl: typeof fetch = fetch
): Promise<Check> {
  const basic = Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString(
    "base64"
  );
  const response = await reach(fetchImpl, RAZORPAY_ORDERS_URL, {
    method: "GET",
    headers: { authorization: `Basic ${basic}` },
  });
  if (!response) {
    return { ok: false, detail: "Couldn't reach Razorpay's API; try again." };
  }
  if (response.ok)
    return { ok: true, detail: "Razorpay accepts the key pair." };
  if (response.status === 401) {
    return {
      ok: false,
      detail:
        "Razorpay refused the key pair: copy the key id and secret again " +
        "(regenerate the secret if it was lost).",
    };
  }
  return {
    ok: false,
    detail: `Razorpay answered ${response.status}; try again or check the dashboard.`,
  };
}

/** The https origin of `url` (no path, no trailing slash), or null. */
export function deploymentOrigin(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === "https:" ? parsed.origin : null;
}

/** Where Razorpay posts its webhooks (src/app/api/webhooks/razorpay). */
export const WEBHOOK_PATH = "/api/webhooks/razorpay";

/**
 * The probe's body: a genuine-looking event about no order, which the
 * webhook stores once as `ignored` and answers `duplicate` after that.
 */
export const WEBHOOK_PROBE_BODY = JSON.stringify({
  event: "foa.setup_probe",
  payload: {},
});

/** Vercel's header that lets a request past Deployment Protection. */
const BYPASS_HEADER = "x-vercel-protection-bypass";

function bypassHeaders(
  bypassSecret: string | undefined
): Record<string, string> {
  return bypassSecret ? { [BYPASS_HEADER]: bypassSecret } : {};
}

function protectedAnswer(status: number): Check | null {
  return status === 401 || status === 403
    ? {
        ok: false,
        detail:
          "The deployment is protected: give the Protection Bypass for " +
          "Automation secret (Vercel → Settings → Deployment Protection).",
      }
    : null;
}

/**
 * Posts the probe, signed with `webhookSecret` as Razorpay signs, to the
 * deployment's webhook. A 200 means the deployment has Razorpay keys and
 * the same webhook secret.
 */
export async function probeWebhook(
  target: { origin: string; webhookSecret: string; bypassSecret?: string },
  fetchImpl: typeof fetch = fetch
): Promise<Check> {
  const signature = createHmac("sha256", target.webhookSecret)
    .update(WEBHOOK_PROBE_BODY)
    .digest("hex");
  const response = await reach(fetchImpl, `${target.origin}${WEBHOOK_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-razorpay-signature": signature,
      ...bypassHeaders(target.bypassSecret),
    },
    body: WEBHOOK_PROBE_BODY,
  });
  if (!response) {
    return { ok: false, detail: `Couldn't reach ${target.origin}; try again.` };
  }
  if (response.status === 200) {
    return { ok: true, detail: "The deployment accepts the webhook secret." };
  }
  if (response.status === 400) {
    return {
      ok: false,
      detail:
        "The deployment refused the signed probe: its RAZORPAY_WEBHOOK_SECRET " +
        "differs from the one entered here, or it has no Razorpay keys yet " +
        "(set all three, then redeploy).",
    };
  }
  return (
    protectedAnswer(response.status) ?? {
      ok: false,
      detail: `The webhook answered ${response.status}; check the deployment's logs.`,
    }
  );
}

/**
 * Which of `names` the output of `vercel env ls <environment>` lacks. Only
 * names are read: the list shows no values.
 */
export function missingVercelEnv(
  listOutput: string,
  names: readonly string[]
): string[] {
  const listed = new Set(
    listOutput
      .split("\n")
      .map((line) => line.trim().split(/\s+/)[0])
      .filter((name): name is string => Boolean(name))
  );
  return names.filter((name) => !listed.has(name));
}

/** The two lookups the DNS check makes (node:dns/promises has both). */
export type DnsLookup = {
  resolveTxt(name: string): Promise<string[][]>;
  resolveMx(name: string): Promise<{ exchange: string; priority: number }[]>;
};

async function txtRecords(dns: DnsLookup, name: string): Promise<string[]> {
  try {
    return (await dns.resolveTxt(name)).map((chunks) => chunks.join(""));
  } catch {
    return [];
  }
}

async function mxHosts(dns: DnsLookup, name: string): Promise<string[]> {
  try {
    return (await dns.resolveMx(name)).map((record) => record.exchange);
  } catch {
    return [];
  }
}

/**
 * Whether the public DNS has the records Resend verifies a domain by: the
 * DKIM key, and the MX and SPF records of the default Return-Path `send`
 * (resend.com/docs/add-a-domain). DMARC is advised, not required.
 */
export async function checkResendDns(
  domain: string,
  dns: DnsLookup
): Promise<Check> {
  const [dkim, spf, mx, dmarc] = await Promise.all([
    txtRecords(dns, `resend._domainkey.${domain}`),
    txtRecords(dns, `send.${domain}`),
    mxHosts(dns, `send.${domain}`),
    txtRecords(dns, `_dmarc.${domain}`),
  ]);
  const missing = [
    dkim.some((value) => value.startsWith("p="))
      ? null
      : `TXT resend._domainkey.${domain} (DKIM)`,
    mx.some((host) => host.endsWith(".amazonses.com"))
      ? null
      : `MX send.${domain} (Return-Path)`,
    spf.some((value) => /^v=spf1 .*include:amazonses\.com/.test(value))
      ? null
      : `TXT send.${domain} (SPF)`,
  ].filter((record): record is string => record !== null);
  const dmarcAdvice = dmarc.some((value) => value.startsWith("v=DMARC1"))
    ? ""
    : ` No DMARC record at _dmarc.${domain} yet: Resend advises adding one.`;
  if (missing.length > 0) {
    return {
      ok: false,
      detail: `Not resolving yet: ${missing.join(", ")}.${dmarcAdvice}`,
    };
  }
  return { ok: true, detail: `Resend's DNS records resolve.${dmarcAdvice}` };
}

/** A deployment to check: its origin and, for a protected Preview, the bypass. */
export type Target = { origin: string; bypassSecret?: string };

async function getPage(
  target: Target,
  path: string,
  fetchImpl: typeof fetch
): Promise<{ status: number; body: string } | null> {
  const response = await reach(fetchImpl, `${target.origin}${path}`, {
    method: "GET",
    headers: bypassHeaders(target.bypassSecret),
  });
  if (!response) return null;
  return { status: response.status, body: await response.text() };
}

/** Whether the deployment's /api/health answers 200 with the database ready. */
export async function checkHealth(
  target: Target,
  fetchImpl: typeof fetch = fetch
): Promise<Check> {
  const page = await getPage(target, "/api/health", fetchImpl);
  if (!page) {
    return { ok: false, detail: `Couldn't reach ${target.origin}; try again.` };
  }
  const blocked = protectedAnswer(page.status);
  if (blocked) return blocked;
  let ready = false;
  try {
    const health = JSON.parse(page.body) as {
      status?: unknown;
      db?: { ok?: unknown };
    };
    ready = health.status === "ok" && health.db?.ok === true;
  } catch {
    ready = false;
  }
  return page.status === 200 && ready
    ? { ok: true, detail: `${target.origin} is up and its database ready.` }
    : {
        ok: false,
        detail: `/api/health answered ${page.status} without a ready database; check the deployment.`,
      };
}

/** Whether `path` on the deployment answers 200 and names every word. */
export async function checkPageMentions(
  target: Target,
  path: string,
  words: readonly string[],
  fetchImpl: typeof fetch = fetch
): Promise<Check> {
  const page = await getPage(target, path, fetchImpl);
  if (!page) {
    return { ok: false, detail: `Couldn't reach ${target.origin}; try again.` };
  }
  const blocked = protectedAnswer(page.status);
  if (blocked) return blocked;
  if (page.status !== 200) {
    return { ok: false, detail: `${path} answered ${page.status}.` };
  }
  const missing = words.filter((word) => !page.body.includes(word));
  return missing.length === 0
    ? { ok: true, detail: `${path} names ${words.join(" and ")}.` }
    : {
        ok: false,
        detail: `${path} doesn't name ${missing.join(" or ")} yet: publish the reviewed copy (#503) first.`,
      };
}
