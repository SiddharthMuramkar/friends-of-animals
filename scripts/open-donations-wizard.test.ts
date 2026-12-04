import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { RAZORPAY_VARIABLES, RESEND_VARIABLES } from "../src/env.schema";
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

function bash(args: string[]): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile("bash", args, (error, stdout, stderr) => {
      resolve({
        code: error ? Number(error.code ?? 1) : 0,
        output: stdout + stderr,
      });
    });
  });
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
});
