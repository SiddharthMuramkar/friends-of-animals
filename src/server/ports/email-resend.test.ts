import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "@/test/fakes/clock";
import {
  EmailNotSentError,
  normaliseEmailAddress,
  type ReceivedEmail,
} from "./email";
import { emailSenderContract } from "./email.contract";
import { resendConfigOf, resendEmailSender } from "./email-resend";

const apiKey = "re_synthetic_only";
const from = "Friends of Animals <no-reply@friendsofanimals.dev>";
const providerId = "550e8400-e29b-41d4-a716-446655440000";
const deliveryId = "01938a00-0000-7000-8000-00000000abcd";
const message = {
  to: " Asha@example.test ",
  subject: "Your registration",
  text: "नमस्ते, ₹100. Private code: 482913.",
  html: "<p>नमस्ते</p>",
};

describe("Resend production approval", () => {
  const variables = {
    RESEND_API_KEY: apiKey,
    RESEND_FROM: from,
    RESEND_PRODUCTION_ACCESS: true,
  };
  it.each([
    {},
    { ...variables, RESEND_API_KEY: undefined },
    { ...variables, RESEND_API_KEY: "unrelated-provider-key" },
    { ...variables, RESEND_FROM: undefined },
    { ...variables, RESEND_FROM: "onboarding@resend.dev" },
    { ...variables, RESEND_FROM: "Injected\r\n <sender@example.test>" },
    { ...variables, RESEND_PRODUCTION_ACCESS: undefined },
    { ...variables, RESEND_PRODUCTION_ACCESS: false },
  ])(
    "fails closed with incomplete, malformed, or unapproved configuration",
    (env) => {
      expect(resendConfigOf(env)).toBeNull();
    }
  );

  it("accepts a verified owner-approved sender and scrubs surrounding whitespace", () => {
    expect(resendConfigOf({ ...variables, RESEND_FROM: ` ${from} ` })).toEqual({
      apiKey,
      from,
    });
    expect(
      resendConfigOf({
        ...variables,
        RESEND_FROM: "no-reply@friendsofanimals.dev",
      })
    ).toEqual({ apiKey, from: "no-reply@friendsofanimals.dev" });
  });
});

emailSenderContract("Resend REST adapter", async () => {
  const clock = new FakeClock();
  const inbox: ReceivedEmail[] = [];
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = await request.json();
    inbox.unshift({
      to: body.to[0],
      subject: body.subject,
      text: body.text,
      ...(body.html ? { html: body.html } : {}),
      sentAt: clock.now(),
    });
    return Response.json({ id: providerId });
  };
  return {
    sender: resendEmailSender({ apiKey, from }, transport),
    inbox: async (to) =>
      inbox.filter((email) => email.to === normaliseEmailAddress(to)),
    clock,
  };
});

describe("Resend general mail transport", () => {
  it("sends unicode mail once with the exact Delivery ID for idempotency and reconciliation", async () => {
    const transport = vi.fn<typeof fetch>(async () =>
      Response.json({ id: providerId })
    );
    await resendEmailSender({ apiKey, from }, transport).send(message, {
      deliveryId,
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const [input, init] = transport.mock.calls[0]!;
    const request = new Request(input, init);
    expect(request.url).toBe("https://api.resend.com/emails");
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(request.headers.get("Authorization")).toBe(`Bearer ${apiKey}`);
    expect(request.headers.get("Idempotency-Key")).toBe(deliveryId);
    expect(await request.json()).toEqual({
      from,
      to: ["asha@example.test"],
      subject: message.subject,
      text: message.text,
      html: message.html,
      tags: [{ name: "outbox_delivery_id", value: deliveryId }],
    });
  });

  it("sends untracked requests without a Delivery ID or correlation tag", async () => {
    const transport = vi.fn<typeof fetch>(async () =>
      Response.json({ id: providerId })
    );
    await resendEmailSender({ apiKey, from }, transport).send({
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
    const request = new Request(...transport.mock.calls[0]!);
    expect(request.headers.get("Idempotency-Key")).toBeNull();
    expect(await request.json()).toEqual({
      from,
      to: ["asha@example.test"],
      subject: message.subject,
      text: message.text,
    });
  });

  it.each([400, 401, 403, 404, 422, 429])(
    "classifies HTTP %i as a definite refusal and does not echo the body",
    async (status) => {
      const error = await attempt(async () =>
        Response.json(
          { message: `${apiKey} ${message.to} ${message.text}` },
          { status }
        )
      );
      expect(error).toBeInstanceOf(EmailNotSentError);
      expect(error.message).toBe(`Resend refused the email (HTTP ${status})`);
      expectRedacted(error);
    }
  );

  it.each([408, 409, 500, 503])(
    "classifies HTTP %i as uncertain without retrying",
    async (status) => {
      const error = await attempt(async () =>
        Response.json({ message: message.text }, { status })
      );
      expect(error).not.toBeInstanceOf(EmailNotSentError);
      expectRedacted(error);
    }
  );

  it("treats an abort or missing provider receipt as uncertain", async () => {
    for (const transport of [
      async () => {
        throw new DOMException(`Request timed out: ${apiKey}`, "TimeoutError");
      },
      async () => Response.json({ id: message.text }),
      async () => Response.json({}),
      async () => new Response("non-JSON response", { status: 200 }),
    ]) {
      const error = await attempt(transport);
      expect(error).not.toBeInstanceOf(EmailNotSentError);
      expectRedacted(error);
    }
  });

  it("locally rejects header injection before contacting the provider", async () => {
    const transport = vi.fn<typeof fetch>();
    const sender = resendEmailSender({ apiKey, from }, transport);
    await expect(
      sender.send({ ...message, subject: "Hello\r\nBcc: other@example.test" })
    ).rejects.toBeInstanceOf(EmailNotSentError);
    await expect(
      sender.send(message, { deliveryId: "bad\r\nheader" })
    ).rejects.toBeInstanceOf(EmailNotSentError);
    expect(transport).not.toHaveBeenCalled();
  });
});

async function attempt(makeResponse: () => Promise<Response>) {
  const transport = vi.fn<typeof fetch>(makeResponse);
  const attempt = resendEmailSender({ apiKey, from }, transport).send(message, {
    deliveryId,
  });
  const error = await attempt.catch((reason: unknown) => reason);
  expect(transport).toHaveBeenCalledTimes(1);
  if (!(error instanceof Error)) throw Error("Expected a safe transport error");
  return error;
}

function expectRedacted(error: Error) {
  const representation = inspect(error, { depth: 10, showHidden: true });
  for (const secret of [
    apiKey,
    "asha@example.test",
    "482913",
    message.subject,
  ]) {
    expect(representation).not.toContain(secret);
  }
}
