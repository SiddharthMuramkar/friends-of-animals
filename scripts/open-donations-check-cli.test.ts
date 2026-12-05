import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// The wizard (scripts/open-donations-wizard.sh) runs each check as
// `tsx scripts/open-donations-check-cli.ts <check> [args]`, secrets in the
// environment, and moves on only on exit 0.

const CLI = fileURLToPath(
  new URL("./open-donations-check-cli.ts", import.meta.url)
);
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));

function run(
  args: string[],
  env: Record<string, string> = {},
  stdin = ""
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      TSX,
      [CLI, ...args],
      { env: { PATH: process.env.PATH, NODE_ENV: "test", ...env } },
      (error, stdout: string, stderr: string) => {
        resolve({
          code: error ? Number(error.code ?? 1) : 0,
          output: stdout + stderr,
        });
      }
    );
    child.stdin?.end(stdin);
  });
}

describe("open-donations-check-cli", () => {
  it("passes a key id that fits the mode", async () => {
    const result = await run(["key-id", "test"], {
      RAZORPAY_KEY_ID: "rzp_test_AbCdEf1234567890",
    });
    expect(result.code).toBe(0);
  });

  it("fails a live key id in test mode and says why", async () => {
    const result = await run(["key-id", "test"], {
      RAZORPAY_KEY_ID: "rzp_live_AbCdEf1234567890",
    });
    expect(result.code).toBe(1);
    expect(result.output).toContain("rzp_test_");
    expect(result.output).not.toContain("AbCdEf1234567890");
  });

  it("names the Vercel variables missing from the list on stdin", async () => {
    const result = await run(
      ["vercel-env", "RAZORPAY_KEY_ID", "RESEND_REPLY_TO"],
      {},
      " RAZORPAY_KEY_ID   Encrypted   Production   1m ago\n"
    );
    expect(result.code).toBe(1);
    expect(result.output).toContain("RESEND_REPLY_TO");
  });

  it("prints a deployment's origin, or fails on one that isn't https", async () => {
    expect(
      await run(["origin", "https://friendsofanimals.dev/donate"])
    ).toEqual({ code: 0, output: "https://friendsofanimals.dev\n" });
    expect((await run(["origin", "http://friendsofanimals.dev"])).code).toBe(1);
  });

  it("refuses an unknown check with usage", async () => {
    const result = await run(["deploy"]);
    expect(result.code).toBe(2);
    expect(result.output).toMatch(/Usage/);
  });
});
