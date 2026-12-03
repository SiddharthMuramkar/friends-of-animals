import { describe, expect, it } from "vitest";

import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";

import { EmailNotConfiguredError, EmailNotSentError } from "./email";
import { readCapturedEmail } from "./email-capture";
import { emailSenderFor, emailSenderReady } from "./email-sender-for";

const message = { to: "asha@example.test", subject: "Notice", text: "Private" };

async function setup() {
  return { db: await createTestDb(), clock: new FakeClock() };
}

describe("emailSenderFor", () => {
  it.each(["local", "ci"] as const)(
    "captures application email on %s",
    async (appEnv) => {
      const deps = await setup();
      expect(emailSenderReady(appEnv)).toBe(true);
      await emailSenderFor(appEnv, deps).send(message);

      expect(await readCapturedEmail(deps, { to: message.to })).toMatchObject([
        message,
      ]);
    }
  );

  it("definitely refuses production application email without capturing it", async () => {
    const deps = await setup();
    const attempt = emailSenderFor("production", deps).send(message, {
      deliveryId: "test-delivery",
    });

    expect(emailSenderReady("production")).toBe(false);
    await expect(attempt).rejects.toBeInstanceOf(EmailNotConfiguredError);
    await expect(attempt).rejects.toBeInstanceOf(EmailNotSentError);
    await expect(attempt).rejects.not.toThrow(/asha@example\.test|Private/);
    expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
  });
});
