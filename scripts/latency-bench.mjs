// The #324 latency gate's browser benchmark (docs/vps-exit/latency.md),
// grown from #313's research prototype. It drives real Chromium through the
// donation, sign-up and competition journeys of a DISPOSABLE deployment with
// synthetic data, capture email and the fallback test checkout, and writes
// one JSON line per timed step and per sample. Never point it at production.
//
//   BENCH_CONSENT=throwaway-only
//   BENCH_TARGETS        comma-separated "<label>=<https://...vercel.app>"; each
//                        target has its own database endpoint, so targets run
//                        side by side and sleep independently
//   CAPTURE_MAILBOX_TOKEN, VERCEL_AUTOMATION_BYPASS_SECRET (optional)
//   BENCH_SCENARIOS      donation,signup,competition (default all)
//   BENCH_WARM=10 BENCH_COLD=3 BENCH_COLD_OPEN=3
//   BENCH_THINK_MS       optional comma-separated think times, e.g. 3000,8000:
//                        BENCH_COLD_OPEN samples are then run for each, as
//                        mode "cold-open+3s" and so on (below)
//   BENCH_IDLE_DIR       cold samples write "need-<id>" here after the idle
//                        wait and continue only once "ok-<id>" appears: the
//                        operator creates it after the Neon CONTROL PLANE
//                        shows the target's compute idle (never a SQL ping),
//                        or "bad-<id>" to fail the sample
//   BENCH_RESULTS        output .jsonl
//
// Modes: "warm" reads the capture mailbox (a database read) just before the
// first timed step. "cold" (#313's method) opens and fills the form, waits
// for idle, then times the first submit. "cold-open" waits for idle first,
// then times opening the page and every step after it. "cold-open+<n>s"
// (#324 round 3, the visitor-driven wake) is cold-open with think time: the
// first submit is clicked <n> s after the page became usable, as a visitor
// who reads and fills the form; the fill and the wait are not timed.

import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../package.json", import.meta.url));
const { chromium, expect: baseExpect, request } = require("@playwright/test");
const expect = baseExpect.configure({ timeout: 60_000 });
const env = process.env;
const SCENARIOS = ["donation", "signup", "competition"];
const E2E_NAME = "Wayfinder Synthetic Adult";
const OPEN = {
  name: "Neighbours on My Street",
  slug: "neighbours-on-my-street",
};
const runId = randomUUID().slice(0, 8);

class BenchFailure extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.httpStatus = status;
  }
}
const check = (condition, code, status) => {
  if (!condition) throw new BenchFailure(code, status);
};
const iso = () => new Date().toISOString();

function safeError(err) {
  // Never write raw Playwright errors: they hold URLs, headers, codes and
  // synthetic addresses.
  if (err instanceof BenchFailure)
    return {
      error: err.code,
      ...(err.httpStatus ? { httpStatus: err.httpStatus } : {}),
    };
  if (err?.name === "TimeoutError") return { error: "playwright_timeout" };
  if (
    typeof err?.message === "string" &&
    /Timed out .*waiting|Timeout .*exceeded/i.test(err.message)
  )
    return { error: "playwright_timeout" };
  return { error: "unexpected_assertion_or_browser_error" };
}

function settingInt(name, fallback, min, max) {
  const value = env[name] === undefined ? fallback : Number(env[name]);
  check(
    Number.isInteger(value) && value >= min && value <= max,
    "invalid_" + name.toLowerCase(),
  );
  return value;
}

function config() {
  check(env.BENCH_CONSENT === "throwaway-only", "throwaway_consent_required");
  const targets = (env.BENCH_TARGETS ?? "")
    .split(",")
    .filter(Boolean)
    .map((entry) => {
      const [label, url] = entry.split("=");
      check(/^[a-z0-9-]{1,20}$/.test(label ?? ""), "invalid_target_label");
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        throw new BenchFailure("invalid_target_url");
      }
      check(
        parsed.protocol === "https:" &&
          parsed.hostname.endsWith(".vercel.app") &&
          !/friends-?of-?animals/.test(parsed.hostname) &&
          parsed.pathname === "/" &&
          !parsed.username &&
          !parsed.search &&
          !parsed.port,
        "only_disposable_vercel_deployments",
      );
      return { label, baseURL: parsed.origin };
    });
  check(targets.length > 0, "target_required");
  check(env.CAPTURE_MAILBOX_TOKEN, "capture_mailbox_token_required");
  const scenarios = (env.BENCH_SCENARIOS ?? SCENARIOS.join(",")).split(",");
  check(
    scenarios.every((x) => SCENARIOS.includes(x)),
    "invalid_scenarios",
  );
  return {
    targets,
    scenarios,
    token: env.CAPTURE_MAILBOX_TOKEN,
    bypass: env.VERCEL_AUTOMATION_BYPASS_SECRET,
    warm: settingInt("BENCH_WARM", 10, 0, 100),
    cold: settingInt("BENCH_COLD", 3, 0, 20),
    coldOpen: settingInt("BENCH_COLD_OPEN", 3, 0, 20),
    thinkMs: (env.BENCH_THINK_MS ?? "")
      .split(",")
      .filter(Boolean)
      .map((value) => {
        const ms = Number(value);
        check(
          Number.isInteger(ms) && ms >= 0 && ms % 1000 === 0 && ms <= 120_000,
          "invalid_bench_think_ms",
        );
        return ms;
      }),
    coldWait: settingInt("BENCH_COLD_WAIT_MS", 330_000, 301_000, 1_800_000),
    idleDir: env.BENCH_IDLE_DIR,
    debugDir: env.BENCH_DEBUG_DIR,
    browserCache: env.BENCH_BROWSER_CACHE !== "off",
    timeout: settingInt("BENCH_TIMEOUT_MS", 60_000, 5000, 180_000),
    out: env.BENCH_RESULTS || "/tmp/foa-latency-bench.jsonl",
  };
}

const email = () =>
  "latency324+" + randomUUID().replaceAll("-", "") + "@example.test";
function phone() {
  const random =
    BigInt("0x" + randomUUID().replaceAll("-", "")) % 1_000_000_000n;
  return "9" + random.toString().padStart(9, "0");
}

function writeLine(cfg, row) {
  const line = JSON.stringify({ schema: 2, runId, timestamp: iso(), ...row });
  appendFileSync(cfg.out, line + "\n", { mode: 0o600 });
  process.stdout.write(line + "\n");
}

async function bypassState(cfg, target) {
  if (!cfg.bypass) return undefined;
  const api = await request.newContext({
    baseURL: target.baseURL,
    extraHTTPHeaders: {
      "x-vercel-protection-bypass": cfg.bypass,
      "x-vercel-set-bypass-cookie": "true",
    },
  });
  try {
    // Trade the secret for a same-origin cookie; never follow a redirect with it.
    await api.get("/", { maxRedirects: 0, timeout: 60_000 });
    return await api.storageState();
  } finally {
    await api.dispose();
  }
}

async function mailbox(context, cfg, address) {
  const response = await context.request.get("/api/capture-mailbox", {
    headers: {
      "x-capture-mailbox-token": cfg.token,
      "x-capture-mailbox-to": address,
    },
    maxRedirects: 0,
    timeout: 60_000,
  });
  try {
    check(
      response.status() === 200,
      "capture_mailbox_denied",
      response.status(),
    );
    const result = await response.json().catch(() => {
      throw new BenchFailure("capture_mailbox_bad_json");
    });
    check(Array.isArray(result.messages), "capture_mailbox_bad_shape");
    return result.messages;
  } finally {
    await response.dispose();
  }
}

async function readCode(context, cfg, address) {
  const end = performance.now() + 15_000;
  do {
    for (const message of await mailbox(context, cfg, address)) {
      const code = /\b(\d{6})\b/.exec(message.text ?? "")?.[1];
      if (code) return code;
    }
    await delay(150);
  } while (performance.now() < end);
  throw new BenchFailure("otp_not_captured");
}

// When a step's result is on screen, checked on every animation frame.
// Playwright's own waits (expect(...).toBeVisible(), locator.waitFor(),
// expect.poll) retry on a backoff of about 100, 250 and 500 ms, so they
// notice a page up to ~500 ms after it rendered: in round 1 a thank-you page
// that rendered ~0.4 s after the click was timed at ~0.85 s (#324 round 2,
// docs/vps-exit/latency.md). Each step waits for this first, then runs its
// Playwright assertions, which then pass on their first, immediate check.
//
// `want` (all optional, all must hold): `url`, a RegExp source tested on
// the path and query; `h1`, the exact text of a visible h1; `text`, a
// RegExp source tested on the page's visible text; `button`, the exact
// text of a visible button React has hydrated (it marks each hydrated
// element with a __reactProps$ key).
function onScreen(want) {
  const visible = (el) => el.getClientRects().length > 0;
  const label = (el) => el.textContent.replace(/\s+/g, " ").trim();
  if (
    want.url &&
    !new RegExp(want.url).test(location.pathname + location.search)
  )
    return false;
  if (
    want.h1 &&
    ![...document.querySelectorAll("h1")].some(
      (h) => visible(h) && label(h) === want.h1,
    )
  )
    return false;
  if (want.text && !new RegExp(want.text).test(document.body?.innerText ?? ""))
    return false;
  if (
    want.button &&
    ![...document.querySelectorAll("button")].some(
      (b) =>
        visible(b) &&
        label(b) === want.button &&
        Object.keys(b).some((k) => k.startsWith("__reactProps")),
    )
  )
    return false;
  return true;
}

async function seen(page, want) {
  const end = performance.now() + 60_000;
  for (;;) {
    try {
      await page.waitForFunction(onScreen, want, {
        polling: "raf",
        timeout: Math.max(1, Math.round(end - performance.now())),
      });
      return;
    } catch (err) {
      // A full page load replaces the document mid-wait: wait in the new one.
      if (
        performance.now() < end &&
        /context was destroyed|navigation|Target closed/i.test(
          String(err?.message),
        )
      )
        continue;
      throw err;
    }
  }
}

// A page is usable once React has hydrated its submit button. A visitor
// needs seconds to fill a form, so a click before hydration is not a real
// visit.
async function hydrated(page, name) {
  await seen(page, { button: name });
}

// Waits only for the response to start: a streamed page's
// DOMContentLoaded waits for its last streamed part, long after its form is
// on screen and usable (round 3; earlier rounds waited for it).
async function visit(page, path) {
  const answer = await page.goto(path, { waitUntil: "commit" });
  check(answer?.ok(), "visit_failed", answer?.status());
}

// Each journey: how to open its first page (timed in cold-open mode), how
// to fill it (never timed: think time), and its timed actions.
const JOURNEYS = {
  donation: {
    async open(page) {
      await visit(page, "/donate");
      await hydrated(page, "Continue to payment");
      await expect(
        page.getByRole("heading", { level: 2, name: "Give once" }),
      ).toBeVisible();
    },
    async fill(page, { address }) {
      await page.getByRole("radio", { name: "₹500" }).check();
      await page.getByRole("radio", { name: "Me, as a person" }).check();
      await page
        .getByRole("textbox", { name: "Your full name" })
        .fill(E2E_NAME);
      await page.getByRole("textbox", { name: "Email" }).fill(address);
      await page.getByRole("checkbox", { name: "I am 18 or over." }).check();
      await page
        .getByRole("checkbox", {
          name: /This is my own money, paid from India/,
        })
        .check();
      await expect(
        page.getByRole("button", { name: "Continue to payment" }),
      ).toBeEnabled();
    },
    async act(page, { step }) {
      await step("start_donation", async () => {
        await page.getByRole("button", { name: "Continue to payment" }).click();
        await seen(page, {
          url: "^/donate/checkout/[0-9a-f-]{36}\\?t=",
          h1: "Pay ₹500.00",
        });
        await expect(page).toHaveURL(/\/donate\/checkout\/[0-9a-f-]{36}\?t=/);
        await expect(
          page.getByRole("heading", { level: 1, name: "Pay ₹500.00" }),
        ).toBeVisible();
      });
      await step("open_test_checkout", async () => {
        await page.getByRole("button", { name: "Pay ₹500.00" }).click();
        await seen(page, { button: "Pay (test)" });
        await expect(
          page.getByRole("region", { name: "Test checkout" }),
        ).toBeVisible();
      });
      await step("confirm_test_payment", async () => {
        await page
          .getByRole("region", { name: "Test checkout" })
          .getByRole("button", { name: "Pay (test)" })
          .click();
        await seen(page, {
          url: "^/donate/thank-you\\?d=",
          h1: "Thank you for giving ₹500.00",
          text: "FOA-RCPT-\\d{4}-\\d{6}",
        });
        await expect(page).toHaveURL(/\/donate\/thank-you\?d=/);
        await expect(
          page.getByRole("heading", {
            level: 1,
            name: "Thank you for giving ₹500.00",
          }),
        ).toBeVisible();
        await expect(page.getByText(/FOA-RCPT-\d{4}-\d{6}/)).toBeVisible();
      });
    },
  },
  signup: {
    async open(page) {
      await visit(page, "/sign-up");
      await hydrated(page, "Email me a code");
      await expect(
        page.getByRole("button", { name: "Email me a code" }),
      ).toBeVisible();
    },
    async fill(page, { address }) {
      await page.getByRole("textbox", { name: "Your name" }).fill(E2E_NAME);
      await page.getByRole("textbox", { name: "Email address" }).fill(address);
      await expect(
        page.getByRole("button", { name: "Email me a code" }),
      ).toBeEnabled();
    },
    async act(page, { step, context, cfg, address, untimed }) {
      await step("request_email_code", () => requestCode(page, address));
      await untimed("read_test_code_excluded", async () => {
        const code = await readCode(context, cfg, address);
        await page.getByRole("textbox", { name: "6-digit code" }).fill(code);
      });
      await step("create_account", () => enterSignupCode(page));
    },
  },
  competition: {
    // Signing up first is setup, never timed.
    async before(page, { context, cfg, address }) {
      await JOURNEYS.signup.open(page);
      await JOURNEYS.signup.fill(page, { address });
      await requestCode(page, address);
      await page
        .getByRole("textbox", { name: "6-digit code" })
        .fill(await readCode(context, cfg, address));
      await enterSignupCode(page);
    },
    async open(page) {
      await visit(page, "/participant/register/" + OPEN.slug);
      await seen(page, { h1: "Register for " + OPEN.name, button: "Register" });
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Register for " + OPEN.name,
        }),
      ).toBeVisible();
    },
    async fill(page) {
      const fill = (name, value) =>
        page.getByRole("textbox", { name, exact: true }).fill(value);
      await fill("Full name", E2E_NAME);
      await page.getByLabel("Date of birth").fill("1993-09-17");
      await fill("Mobile number", phone());
      await fill("PIN code", "411 038");
      await fill("City", "Pune");
      await fill("State", "Maharashtra");
      for (const box of await page.getByRole("checkbox").all())
        await box.check();
      await expect(
        page.getByRole("button", { name: "Register", exact: true }),
      ).toBeEnabled();
    },
    async act(page, { step }) {
      await step("register_competition", async () => {
        await page
          .getByRole("button", { name: "Register", exact: true })
          .click();
        await seen(page, {
          url: "^/participant/registrations/[^/]+/pay$",
          h1: "Pay for " + OPEN.name,
          text: "Fee: ₹100\\.00",
        });
        await expect(page).toHaveURL(
          /\/participant\/registrations\/[^/]+\/pay$/,
        );
        await expect(
          page.getByRole("heading", { level: 1, name: "Pay for " + OPEN.name }),
        ).toBeVisible();
        await expect(
          page.getByText("Fee: ₹100.00").filter({ visible: true }),
        ).toBeVisible();
      });
      await step("open_test_checkout", async () => {
        await page.getByRole("button", { name: "Pay ₹100.00" }).click();
        await seen(page, { button: "Pay (test)" });
        await expect(
          page.getByRole("region", { name: "Test checkout" }),
        ).toBeVisible();
      });
      await step("confirm_test_payment", async () => {
        await page
          .getByRole("region", { name: "Test checkout" })
          .getByRole("button", { name: "Pay (test)" })
          .click();
        await seen(page, {
          text: "You're registered\\. Your registration number is NEIGH27-R-",
        });
        await expect(
          page
            .getByText(
              /^You're registered\. Your registration number is NEIGH27-R-[0-9A-HJKMNP-TV-Z]{6}\.$/,
            )
            .filter({ visible: true }),
        ).toBeVisible();
      });
    },
  },
};

async function requestCode(page, address) {
  await page.getByRole("button", { name: "Email me a code" }).click();
  await seen(page, { text: "We've sent a code to" });
  await expect(page.getByRole("status")).toContainText(
    `We've sent a code to ${address}.`,
  );
}

async function enterSignupCode(page) {
  await page.getByRole("button", { name: "Create account" }).click();
  // Signed in: the member dashboard (tests/e2e/57-email-otp.spec.ts).
  await seen(page, { url: "^/dashboard$", h1: "Your dashboard" });
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Your dashboard" }),
  ).toBeVisible();
}

async function browserContext(browser, target, state, timeout, cache) {
  const context = await browser.newContext({
    baseURL: target.baseURL,
    storageState: state,
    viewport: { width: 1280, height: 720 },
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(timeout);
  context.setDefaultNavigationTimeout(timeout);
  // #313 routed every request, which also turns the browser cache off, so
  // every page load re-downloaded the scripts. BENCH_BROWSER_CACHE=off
  // repeats that; by default the browser keeps its cache within a sample,
  // as a real visitor's does, and other hosts are blocked by name (launch()).
  if (!cache)
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === target.baseURL
        ? route.continue()
        : route.abort(),
    );
  return context;
}

// BENCH_DEBUG_DIR (local operator use only, never published): the raw
// error and a screenshot of a failed step, which may show synthetic data.
async function debugCapture(cfg, page, name, err) {
  if (!cfg.debugDir) return;
  writeFileSync(join(cfg.debugDir, name + ".txt"), String(err?.stack ?? err), {
    mode: 0o600,
  });
  await page
    .screenshot({ path: join(cfg.debugDir, name + ".png"), fullPage: true })
    .catch(() => {});
}

async function waitForIdle(cfg, target, id) {
  writeLine(cfg, {
    target: target.label,
    id,
    event: "idle_wait_started",
    waitMs: cfg.coldWait,
  });
  await delay(cfg.coldWait);
  if (!cfg.idleDir) return "elapsed_only";
  writeFileSync(join(cfg.idleDir, "need-" + id), target.label + "\n");
  writeLine(cfg, { target: target.label, id, event: "idle_check_requested" });
  const end = performance.now() + 15 * 60_000;
  while (performance.now() < end) {
    if (existsSync(join(cfg.idleDir, "ok-" + id))) return "control_plane_idle";
    if (existsSync(join(cfg.idleDir, "bad-" + id)))
      throw new BenchFailure("not_idle");
    await delay(1000);
  }
  throw new BenchFailure("idle_check_timeout");
}

async function runOne(browser, cfg, target, state, scenario, mode, sample) {
  const id = [runId, target.label, scenario, mode, sample].join("-");
  const identity = { target: target.label, scenario, mode, sample, id };
  const journey = JOURNEYS[scenario];
  let context;
  let stage = "preflight";
  let current = null;
  const measured = [];
  let idleVerified = "not_applicable";
  try {
    context = await browserContext(
      browser,
      target,
      state,
      cfg.timeout,
      cfg.browserCache,
    );
    const page = await context.newPage();
    page.on("response", (response) => {
      if (!current) return;
      const url = new URL(response.url());
      if (url.origin !== target.baseURL) return;
      const type = response.request().resourceType();
      if (!["document", "xhr", "fetch"].includes(type)) return;
      const status = response.status();
      current.statuses[status] = (current.statuses[status] || 0) + 1;
      // Routing regions and request IDs (to find the function's logs), never
      // URLs, bodies or tokens.
      const vercelId = response.headers()["x-vercel-id"];
      if (vercelId) {
        for (const region of vercelId.split("::").slice(0, -1))
          if (/^[a-z]{3}\d$/.test(region)) current.regions.add(region);
        current.requests.push({
          type,
          method: response.request().method(),
          id: vercelId.split("::").at(-1),
        });
      }
    });
    if (cfg.debugDir) {
      // Local diagnosis only: every same-origin request of a timed step.
      page.on("requestfinished", (req) => {
        if (!current || new URL(req.url()).origin !== target.baseURL) return;
        const t = req.timing();
        current.debug.push({
          type: req.resourceType(),
          method: req.method(),
          path: new URL(req.url()).pathname.slice(0, 80),
          rsc: req.headers()["rsc"] === "1" || undefined,
          prefetch: req.headers()["next-router-prefetch"] === "1" || undefined,
          start: Math.round(t.startTime - current.epoch),
          ttfb: Math.round(t.responseStart),
          end: Math.round(t.responseEnd),
        });
      });
    }
    // When each POST (a Server Action) left, in ms after the step began: a
    // confirm step's first POST is the fallback's test checkout, standing in
    // for the gateway's own checkout (third-party time), and its second is
    // the app's confirmation.
    page.on("request", (req) => {
      if (
        current &&
        req.method() === "POST" &&
        new URL(req.url()).origin === target.baseURL
      )
        current.postStarts.push(Math.round(performance.now() - current.start));
    });
    page.on("requestfailed", (req) => {
      if (
        current &&
        new URL(req.url()).origin === target.baseURL &&
        ["document", "xhr", "fetch"].includes(req.resourceType())
      )
        current.failures++;
    });
    const address = email();
    const shared = { context, cfg, address };
    stage = "preflight_mailbox";
    await mailbox(context, cfg, address);

    async function step(name, fn) {
      stage = name;
      current = {
        statuses: {},
        regions: new Set(),
        failures: 0,
        requests: [],
        debug: [],
        postStarts: [],
        epoch: Date.now(),
        start: performance.now(),
      };
      const startedAt = iso();
      const { start } = current;
      let problem;
      try {
        await fn();
      } catch (err) {
        problem = safeError(err);
        await debugCapture(cfg, page, id + "-" + name, err);
      }
      const elapsedMs = Math.round(performance.now() - start);
      const { statuses, regions, failures, requests, debug, postStarts } =
        current;
      if (cfg.debugDir)
        appendFileSync(
          join(cfg.debugDir, "requests.jsonl"),
          JSON.stringify({
            id,
            step: name,
            elapsedMs: Math.round(performance.now() - start),
            debug,
          }) + "\n",
        );
      current = null;
      if (!problem && Object.keys(statuses).some((s) => Number(s) >= 500))
        problem = { error: "application_5xx" };
      writeLine(cfg, {
        ...identity,
        event: "step",
        step: name,
        startedAt,
        endedAt: iso(),
        elapsedMs,
        idleVerified,
        httpStatuses: statuses,
        requestFailures: failures,
        vercelRoutingRegions: [...regions].toSorted((a, b) =>
          a.localeCompare(b),
        ),
        requests,
        postStarts,
        status: problem ? "failed" : "passed",
        ...problem,
      });
      measured.push({ name, elapsedMs });
      if (problem) throw new BenchFailure("failed_timed_step");
    }
    async function untimed(name, fn) {
      stage = name;
      await fn();
    }
    const ctx = { ...shared, step, untimed };

    stage = "scenario_prepare";
    if (journey.before) await journey.before(page, shared);
    if (mode.startsWith("cold-open")) {
      idleVerified = await waitForIdle(cfg, target, id);
      writeLine(cfg, { ...identity, event: "idle_confirmed", idleVerified });
      await step("open_page", () => journey.open(page));
      const usable = performance.now();
      await untimed("fill_excluded", () => journey.fill(page, shared));
      const think = /\+(\d+)s$/.exec(mode);
      if (think)
        await untimed("think_excluded", () =>
          delay(
            Math.max(0, usable + Number(think[1]) * 1000 - performance.now()),
          ),
        );
    } else {
      // Warm and cold samples still time opening the page, but warm.
      if (mode === "warm") {
        await mailbox(context, cfg, address);
        idleVerified = "explicit_db_read_before_open";
        await step("open_page", () => journey.open(page));
      } else {
        await untimed("open_untimed", () => journey.open(page));
      }
      await untimed("fill_excluded", () => journey.fill(page, shared));
      if (mode === "cold") {
        idleVerified = await waitForIdle(cfg, target, id);
        writeLine(cfg, { ...identity, event: "idle_confirmed", idleVerified });
      } else {
        await mailbox(context, cfg, address);
      }
    }
    await journey.act(page, ctx);
    writeLine(cfg, {
      ...identity,
      event: "sample",
      status: "passed",
      idleVerified,
      totalVisibleWaitMs: measured.reduce((sum, s) => sum + s.elapsedMs, 0),
      actionWaitMs: measured
        .filter((s) => s.name !== "open_page")
        .reduce((sum, s) => sum + s.elapsedMs, 0),
      measuredSteps: measured.length,
    });
    return true;
  } catch (err) {
    writeLine(cfg, {
      ...identity,
      event: "sample",
      status: "failed",
      failedAt: stage,
      ...safeError(err),
      idleVerified,
      measuredSteps: measured.length,
    });
    return false;
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

async function runTarget(browser, cfg, target) {
  const state = await bypassState(cfg, target);
  writeLine(cfg, {
    event: "manifest",
    target: target.label,
    host: new URL(target.baseURL).hostname,
    scenarios: cfg.scenarios,
    warm: cfg.warm,
    cold: cfg.cold,
    coldOpen: cfg.coldOpen,
    coldWaitMs: cfg.coldWait,
    idleCheck: cfg.idleDir ? "control_plane_marker" : "elapsed_only",
    browserCache: cfg.browserCache,
    externalBrowserRequestsBlocked: true,
  });
  let failed = 0;
  let count = 0;
  const coldOpenModes = cfg.thinkMs.length
    ? cfg.thinkMs.map((ms) => [`cold-open+${ms / 1000}s`, cfg.coldOpen])
    : [["cold-open", cfg.coldOpen]];
  for (const [mode, n] of [
    ["warm", cfg.warm],
    ["cold", cfg.cold],
    ...coldOpenModes,
  ])
    for (let sample = 1; sample <= n; sample++)
      for (const scenario of cfg.scenarios) {
        count++;
        if (
          !(await runOne(browser, cfg, target, state, scenario, mode, sample))
        )
          failed++;
      }
  return { count, failed };
}

async function main() {
  const cfg = config();
  // Never contact a third party: every other host fails to resolve.
  const hosts = cfg.targets
    .map((t) => "EXCLUDE " + new URL(t.baseURL).hostname)
    .join(", ");
  const browser = await chromium.launch({
    headless: true,
    args: [`--host-resolver-rules=MAP * ~NOTFOUND, ${hosts}`],
  });
  let results;
  try {
    // Targets run side by side; each has its own database endpoint.
    results = await Promise.all(
      cfg.targets.map((target) => runTarget(browser, cfg, target)),
    );
  } finally {
    await browser.close();
  }
  const failed = results.reduce((sum, r) => sum + r.failed, 0);
  writeLine(cfg, {
    event: "run_complete",
    sampleCount: results.reduce((sum, r) => sum + r.count, 0),
    failed,
  });
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  process.stderr.write(
    JSON.stringify({ schema: 2, runId, event: "fatal", ...safeError(err) }) +
      "\n",
  );
  process.exitCode = 1;
});
