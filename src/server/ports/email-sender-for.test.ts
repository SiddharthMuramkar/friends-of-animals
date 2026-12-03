import { describe, expect, it } from "vitest";

import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";
import { FakeSes } from "@/test/fakes/ses";

import { EmailNotConfiguredError } from "./email";
import { readCapturedEmail } from "./email-capture";
import { emailSenderFor, emailSenderReady } from "./email-sender-for";

const message = { to: "asha@example.test", subject: "Code", text: "123456" };

/** SES's variables as production sets them (src/env.schema.ts). */
const SES = {
  SES_REGION: "ap-south-1",
  SES_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
  SES_SECRET_ACCESS_KEY: "test-ses-secret-access-key",
  SES_FROM: "Friends of Animals <no-reply@friendsofanimals.dev>",
  SES_CONFIGURATION_SET: "foa-prod",
  SES_PRODUCTION_ACCESS: true,
};

async function setup() {
  const clock = new FakeClock();
  return {
    deps: { db: await createTestDb(), clock },
    ses: new FakeSes(clock),
  };
}

describe("emailSenderFor", () => {
  it.each(["local", "ci"] as const)(
    "captures email on %s and never calls SES, even with its keys",
    async (appEnv) => {
      const { deps, ses } = await setup();
      expect(emailSenderReady(appEnv, {})).toBe(true);
      expect(emailSenderReady(appEnv, SES)).toBe(true);
      await emailSenderFor(appEnv, deps, {}, ses.handler).send(message);
      await emailSenderFor(appEnv, deps, SES, ses.handler).send(message);

      const inbox = await readCapturedEmail(deps, { to: message.to });
      expect(inbox.map((received) => received.text)).toEqual([
        "123456",
        "123456",
      ]);
      expect(ses.requests).toEqual([]);
    }
  );

  it("sends through SES in production only when its keys, sender, configuration set and approval are set", async () => {
    const { deps, ses } = await setup();

    expect(emailSenderReady("production", SES)).toBe(true);
    await emailSenderFor("production", deps, SES, ses.handler).send(message);

    expect(ses.inbox(message.to).map((received) => received.text)).toEqual([
      "123456",
    ]);
    expect(ses.requests[0]?.hostname).toBe("email.ap-south-1.amazonaws.com");
    expect(ses.requests[0]?.body.FromEmailAddress).toBe(SES.SES_FROM);
    expect(ses.requests[0]?.body.ConfigurationSetName).toBe(
      SES.SES_CONFIGURATION_SET
    );
    expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
  });

  it("never captures or calls SES in production without complete approved configuration", async () => {
    const { deps, ses } = await setup();
    const { SES_FROM: _from, ...withoutSender } = SES;

    for (const config of [
      {},
      { SES_REGION: "ap-south-1" },
      { SES_PRODUCTION_ACCESS: true },
      withoutSender,
      { ...SES, SES_SECRET_ACCESS_KEY: undefined },
      { ...SES, SES_SECRET_ACCESS_KEY: "  " },
      { ...SES, SES_ACCESS_KEY_ID: undefined },
      { ...SES, SES_CONFIGURATION_SET: undefined },
      { ...SES, SES_PRODUCTION_ACCESS: undefined },
      { ...SES, SES_PRODUCTION_ACCESS: false },
    ]) {
      expect(emailSenderReady("production", config)).toBe(false);
      const sender = emailSenderFor("production", deps, config, ses.handler);

      await expect(sender.send(message)).rejects.toBeInstanceOf(
        EmailNotConfiguredError
      );
    }
    expect(ses.requests).toEqual([]);
    expect(await readCapturedEmail(deps, { to: message.to })).toEqual([]);
  });
});
