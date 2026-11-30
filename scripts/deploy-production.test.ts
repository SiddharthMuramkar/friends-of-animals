import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";

// The production deploy's checks on the proxy (#291). Its function failed to
// load on Vercel, so every route src/proxy.ts matches answered 500, while the
// deploy stayed green: it only requested `/` and `/api/health`, which the
// proxy doesn't match.

const BUILD = "Build (migrates the production database first)";
const PROXY_FUNCTION = "Let the proxy function load as CommonJS";
const UPLOAD = "Deploy the prebuilt output, without the domains";
const SMOKE = "Smoke the unaliased deployment";
const PROMOTE = "Promote";
const LIVE = "Check the live site";

/** A page src/proxy.ts matches that needs no session and no database. */
const PROXIED_PAGE = "/verify";

function workflow(): string {
  return readFileSync(
    new URL("../.github/workflows/deploy-production.yml", import.meta.url),
    "utf8"
  );
}

/** The named steps, in the order they run. */
function stepNames(): string[] {
  return [...workflow().matchAll(/^ {6}(?:- | {2})name: ([^\n]+)$/gm)].map(
    (match) => match[1]
  );
}

/** The `run:` script of a step. */
function runScript(name: string): string {
  const block = workflow().split(`name: ${name}\n`)[1];
  if (block === undefined) throw new Error(`Missing step ${name}`);
  const step = block.split(/^ {6}- /m)[0];
  const run = step.match(/^ {8}run: ([^\n]+)\n((?: {10}[^\n]*\n|\n)*)/m);
  if (!run) throw new Error(`Missing run script for ${name}`);
  return run[1] === "|" ? run[2] : run[1];
}

function bashExitCode(
  command: string,
  env: Record<string, string> = {}
): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      "bash",
      ["-eo", "pipefail", "-c", command],
      {
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "test",
          NO_PROXY: "*",
          ...env,
        },
        timeout: 8000,
      },
      (error) => {
        if (!error) {
          resolve(0);
        } else if (typeof error.code === "number") {
          resolve(error.code);
        } else {
          reject(error);
        }
      }
    );
  });
}

type Seen = { path: string; bypass: string | undefined };

/** A stand-in deployment that answers each path with the status given. */
async function withDeployment<T>(
  statuses: Record<string, number>,
  use: (origin: string, seen: Seen[]) => Promise<T>
): Promise<T> {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    const bypass = request.headers["x-vercel-protection-bypass"];
    seen.push({ path, bypass: Array.isArray(bypass) ? bypass[0] : bypass });
    const status = statuses[path] ?? 200;
    if (status >= 300 && status < 400) {
      response.setHeader("Location", "/sign-in");
    }
    response.writeHead(status).end(status === 200 ? "{}" : "");
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Missing loopback server address");
    }
    return await use(`http://127.0.0.1:${address.port}`, seen);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** With a one-second wait between curl's retries (zero means its default backoff). */
const quickRetries = (script: string) =>
  script.replace(/--retry-delay \d+/g, "--retry-delay 1");

describe("the production deploy", () => {
  it("fixes and checks the proxy function between the build and the upload", () => {
    const names = stepNames();
    expect(names.indexOf(BUILD)).toBeGreaterThan(-1);
    expect(names.indexOf(PROXY_FUNCTION)).toBeGreaterThan(names.indexOf(BUILD));
    expect(names.indexOf(UPLOAD)).toBeGreaterThan(
      names.indexOf(PROXY_FUNCTION)
    );
    expect(runScript(PROXY_FUNCTION).trim()).toBe(
      "pnpm exec tsx scripts/check-vercel-output.ts"
    );
  });

  it("smokes the new deployment before promoting it, then checks the live site", () => {
    const names = stepNames();
    expect(names.indexOf(SMOKE)).toBeGreaterThan(names.indexOf(UPLOAD));
    expect(names.indexOf(PROMOTE)).toBeGreaterThan(names.indexOf(SMOKE));
    expect(names.indexOf(LIVE)).toBeGreaterThan(names.indexOf(PROMOTE));
  });
});

describe(SMOKE, () => {
  const smoke = (origin: string) =>
    bashExitCode(quickRetries(runScript(SMOKE)), {
      URL: origin,
      BYPASS: "bypass-token",
    });

  it("requests a page behind the proxy, with the protection bypass", async () => {
    await withDeployment({}, async (origin, seen) => {
      expect(await smoke(origin)).toBe(0);
      expect(seen).toEqual([
        { path: "/", bypass: "bypass-token" },
        { path: "/api/health", bypass: "bypass-token" },
        { path: PROXIED_PAGE, bypass: "bypass-token" },
      ]);
    });
  });

  it.each([
    // Asked three times: the first requests after a deploy can answer 5xx.
    { outcome: "HTTP 500, the proxy failing to load", status: 500, asked: 3 },
    { outcome: "a redirect, the page behind sign-in", status: 307, asked: 1 },
    { outcome: "HTTP 404", status: 404, asked: 1 },
  ])(
    "fails the deploy when that page answers $outcome",
    async ({ status, asked }) => {
      await withDeployment({ [PROXIED_PAGE]: status }, async (origin, seen) => {
        expect(await smoke(origin)).toBe(1);
        expect(seen.filter(({ path }) => path === PROXIED_PAGE)).toHaveLength(
          asked
        );
      });
    }
  );
});

describe(LIVE, () => {
  const live = (origin: string) =>
    bashExitCode(
      quickRetries(runScript(LIVE)).replaceAll(
        "https://friendsofanimals.dev",
        origin
      )
    );

  it("requests the health route and a page behind the proxy", async () => {
    const script = runScript(LIVE);
    expect(script.match(/https?:\/\/[^\s"'\\)]+/g)).toEqual([
      "https://friendsofanimals.dev/api/health",
      `https://friendsofanimals.dev${PROXIED_PAGE}`,
    ]);
    await withDeployment({}, async (origin, seen) => {
      expect(await live(origin)).toBe(0);
      expect(seen.map(({ path }) => path)).toEqual([
        "/api/health",
        PROXIED_PAGE,
      ]);
    });
  });

  it("goes red when the page behind the proxy answers HTTP 500", async () => {
    await withDeployment({ [PROXIED_PAGE]: 500 }, async (origin) => {
      expect(await live(origin)).toBe(1);
    });
  });
});
