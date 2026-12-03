import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";

const HTTP_PROBES = [
  // A page src/proxy.ts matches (#291): the proxy's function failing to load
  // answers 500 there while the routes it doesn't match stay healthy.
  { name: "Check a page behind the proxy", path: "/verify" },
];

function workflow(): string {
  return readFileSync(
    new URL("../.github/workflows/uptime.yml", import.meta.url),
    "utf8"
  );
}

function steps(): string[] {
  return workflow()
    .split(/^      - name: /m)
    .slice(1);
}

function step(name: string): string {
  const entry = steps().find((block) => block.startsWith(`${name}\n`));
  if (!entry) throw new Error(`Missing step ${name}`);
  return entry;
}

function runScript(name: string): string {
  const run = step(name).match(/^        run: ([^\n]+)\n((?: {10}[^\n]*\n)*)/m);
  if (!run) throw new Error(`Missing run script for ${name}`);
  return run[1] === "|" ? run[2] : run[1];
}

function probeCommand(name: string, path: string): string {
  const command = runScript(name);
  expect(command.match(/https?:\/\/[^\s"'\\]+/g)).toEqual([
    `https://friendsofanimals.dev${path}`,
  ]);
  return command;
}

function bashExitCode(command: string): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      "bash",
      ["-eo", "pipefail", "-c", command],
      {
        env: { PATH: process.env.PATH, NODE_ENV: "test", NO_PROXY: "*" },
        timeout: 4000,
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

describe("the production uptime workflow", () => {
  it("runs every five minutes or on demand with no token access", () => {
    const config = workflow();
    expect(config).toMatch(/^name: Uptime$/m);
    expect(config).toMatch(
      /^on:\n  schedule:\n    - cron: "\*\/5 \* \* \* \*"\n  workflow_dispatch:$/m
    );
    expect(config).toMatch(/^permissions: \{\}$/m);
    expect(config).toMatch(/^concurrency: uptime$/m);
    expect(config).toMatch(/^    timeout-minutes: [1-5]$/m);
    expect(config).not.toMatch(/\bsecrets\./);
  });

  it("probes only the DB-free dynamic page behind the proxy", () => {
    const config = workflow();
    for (const { name, path } of HTTP_PROBES) {
      expect(probeCommand(name, path)).toContain(
        "curl --disable -fsS --max-time 20 --retry 1 --retry-delay 30"
      );
    }
    expect(config).not.toMatch(/\bcontinue-on-error:/);
    expect(steps().map((block) => block.split("\n")[0])).toEqual([
      HTTP_PROBES[0].name,
    ]);
    expect(config).not.toMatch(/api\/health|db\.friendsofanimals|(?:\bnc -z)/);
  });
});

describe.each(HTTP_PROBES)("$name", ({ name, path }) => {
  it.each([
    { outcome: "HTTP 200", responses: [200], exitCode: 0 },
    { outcome: "HTTP 204", responses: [204], exitCode: 1 },
    { outcome: "a redirect to HTTP 200", responses: [302], exitCode: 1 },
    { outcome: "HTTP 404", responses: [404], exitCode: 22 },
    { outcome: "two HTTP 503 responses", responses: [503, 503], exitCode: 22 },
    { outcome: "HTTP 503 then 200", responses: [503, 200], exitCode: 0 },
    {
      outcome: "a truncated HTTP 200",
      responses: ["truncated" as const],
      exitCode: 18,
    },
  ])("exits $exitCode for $outcome", async ({ responses, exitCode }) => {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      const status = responses[requests.length] ?? 200;
      requests.push(request.url ?? "");
      if (status === "truncated") {
        response
          .writeHead(200, { "Content-Length": 100, Connection: "close" })
          .end("incomplete");
        return;
      }
      if (status === 302) response.setHeader("Location", "/redirect-target");
      response.writeHead(status).end();
    }).listen(0, "127.0.0.1");

    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Missing loopback server address");
      }
      const command = probeCommand(name, path)
        .replace(
          "https://friendsofanimals.dev",
          `http://127.0.0.1:${address.port}`
        )
        // Exercise curl's retry without a 30-second wait.
        .replace("--retry-delay 30", "--retry-delay 1");

      expect(await bashExitCode(command)).toBe(exitCode);
      expect(requests).toEqual(responses.map(() => path));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
