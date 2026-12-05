// The Resend adapter against Resend itself. Not part of `pnpm test`: it
// needs a Resend API key (owner step, #505). Run it by hand with
//
//   RESEND_API_KEY=… pnpm test:live src/server/ports/email-resend.live.test.ts
//
// (the path matters: the other live files need R2 or B2 credentials and
// fail without them).
// It sends only to Resend's test inbox (delivered@resend.dev), from
// RESEND_LIVE_FROM (default Resend's own onboarding@resend.dev; set
// "Friends of Animals <receipts@friendsofanimals.dev>" once that domain is
// verified), then reads the message back through Resend's API.

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { EmailNotSentError } from "./email";
import { resendEmailSender } from "./email-resend";

const apiKey = process.env.RESEND_API_KEY;
if (!apiKey) {
  throw new Error(
    "RESEND_API_KEY is not set. The live Resend contract needs a key (#505)."
  );
}
if (process.env.APP_ENV === "production") {
  throw new Error("The live Resend contract runs outside production only");
}

const TEST_INBOX = "delivered@resend.dev";
const from = process.env.RESEND_LIVE_FROM ?? "onboarding@resend.dev";

/** `fetch` that remembers the id of each email Resend accepted. */
function recordingFetch() {
  const ids: string[] = [];
  const recording: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    const body = (await response.clone().json()) as { id?: string };
    if (response.ok && body.id) ids.push(body.id);
    return response;
  };
  return { ids, recording };
}

describe("resendEmailSender (live)", () => {
  it("delivers one message per delivery ID", async () => {
    const { ids, recording } = recordingFetch();
    const sender = resendEmailSender(
      { apiKey, from, replyTo: "reply@example.org" },
      recording
    );
    const deliveryId = randomUUID();
    const message = {
      to: TEST_INBOX,
      subject: `FOA live contract ${deliveryId}`,
      text: "A test message.",
      html: "<p>A test message.</p>",
    };

    await sender.send(message, { deliveryId });
    await sender.send(message, { deliveryId });

    expect(new Set(ids).size).toBe(1);
    const read = await fetch(`https://api.resend.com/emails/${ids[0]}`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    expect(await read.json()).toMatchObject({
      to: [TEST_INBOX],
      subject: message.subject,
      reply_to: ["reply@example.org"],
    });
  });

  it("definitely refuses a bad key", async () => {
    const sender = resendEmailSender({
      apiKey: "re_not_a_real_key",
      from,
      replyTo: "reply@example.org",
    });
    await expect(
      sender.send({ to: TEST_INBOX, subject: "S", text: "t" })
    ).rejects.toBeInstanceOf(EmailNotSentError);
  });
});
