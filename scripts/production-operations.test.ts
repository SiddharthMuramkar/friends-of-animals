import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const SCRIPT = fileURLToPath(
  new URL("./production-operations.ts", import.meta.url)
);
const TSX = createRequire(import.meta.url).resolve("tsx/cli");

async function reject(args: string[] = []) {
  const cli = spawn(process.execPath, [TSX, SCRIPT, ...args], {
    env: {
      NODE_ENV: process.env.NODE_ENV,
      APP_ENV: "production",
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: "refs/heads/main",
      PROD_OPS_DATABASE_URL:
        "postgres://foa_app:synthetic-not-printed@127.0.0.1:1/foa",
      FOA_PRODUCTION_TARGET: "private-target.example.test/foa",
      FOA_PRODUCTION_OPERATION: "bootstrap-first-admin",
      PROD_FIRST_ADMIN_EMAIL: "owner@example.test",
    },
  });
  onTestFinished(() => {
    cli.kill();
  });
  let output = "";
  cli.stdout.setEncoding("utf8").on("data", (part: string) => {
    output += part;
  });
  cli.stderr.setEncoding("utf8").on("data", (part: string) => {
    output += part;
  });
  const [code] = await once(cli, "close");
  expect(code).toBe(1);
  return output;
}

it("prints only a config failure when the protected connection is invalid", async () => {
  const output = await reject();
  expect(output).toBe(
    "Production database URL is invalid for protected operations.\n"
  );
});

it("refuses command-line arguments without echoing their values", async () => {
  expect(await reject(["--email", "address-not-printed@example.test"])).toBe(
    "Production operations accept only protected workflow inputs.\n"
  );
});
