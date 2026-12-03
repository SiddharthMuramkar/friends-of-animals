import { describe, expect, it, vi } from "vitest";

import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";

import { EmailNotConfiguredError } from "./email";
import { readCapturedEmail } from "./email-capture";
import { emailSenderFor, emailSenderReady } from "./email-sender-for";

const message = { to: "asha@example.test", subject: "Code", text: "123456" };

const RESEND = {
  RESEND_API_KEY: "re_synthetic_for_tests",
  RESEND_FROM: "Friends of Animals <no-reply@friendsofanimals.dev>",
  RESEND_PRODUCTION_ACCESS: true,
};

async function setup() {
  const clock = new FakeClock();
  return {
    deps: { db: await createTestDb(), clock },
    transport: vi.fn<typeof fetch>(async () =>
      Response.json({ id: "550e8400-e29b-41d4-a716-446655440000" })
    ),
  };
}

describe("emailSenderFor", () => {
  it.each(["local", "ci"] as const)(
    "captures email on %s and never calls Resend, even with its keys",
    async (appEnv) => {
      const { deps, transport } = await setup();
      expect(emailSenderReady(appEnv, {})).toBe(true);
      expect(emailSenderReady(appEnv, RESEND)).toBe(true);
      await emailSenderFor(appEnv, deps, {}, transport).send(message);
      await emailSenderFor(appEnv, deps, RESEND, transport).send(message);

      const inbox = await readCapturedEmail(deps, { to: message.to });
      expect(inbox.map((received) => received.text)).toEqual([
        "123456",
        "123456",
      ]);
      expect(transport).not.toHaveBeenCalled();
      await deps.db.$client.close();
    }
  );

  it("sends through Resend in production once the key, sender, and approval are set", async () => {
    const { deps, transport } = await setup();

    expect(emailSenderReady("production", RESEND)).toBe(true);
    await emailSenderFor("production", deps, RESEND, transport).send(message);
    expect(transport).toHaveBeenCalledTimes(1);
    const request = new Request(...transport.mock.calls[0]!);
    expect(request.url).toBe("https://api.resend.com/emails");
    expect(await request.json()).toMatchObject({
      text: message.text,
      from: RESEND.RESEND_FROM,
    });
    expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
    await deps.db.$client.close();
  });

  it("never captures or calls Resend in production without complete approved configuration", async () => {
    const { deps, transport } = await setup();

    for (const config of [
      {},
      { RESEND_PRODUCTION_ACCESS: true },
      { ...RESEND, RESEND_API_KEY: undefined },
      { ...RESEND, RESEND_API_KEY: "  " },
      { ...RESEND, RESEND_FROM: undefined },
      { ...RESEND, RESEND_FROM: "onboarding@resend.dev" },
      { ...RESEND, RESEND_PRODUCTION_ACCESS: undefined },
      { ...RESEND, RESEND_PRODUCTION_ACCESS: false },
    ]) {
      expect(emailSenderReady("production", config)).toBe(false);
      const sender = emailSenderFor("production", deps, config, transport);

      await expect(sender.send(message)).rejects.toBeInstanceOf(
        EmailNotConfiguredError
      );
    }
    expect(transport).not.toHaveBeenCalled();
    expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
    await deps.db.$client.close();
  });
});
