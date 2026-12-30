import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  HELPER_API,
  type HelperEvent,
  type HelperError,
} from "@/lib/helper/protocol";
import type { Actor } from "@/server/actor";
import { assistantUsage } from "@/server/db/schema";
import { createHarness, type Harness } from "@/test/harness";

import {
  askRequest,
  chatRequest,
  feedbackRequest,
  forgetRequest,
  instantRequest,
  stopRequest,
  type Site,
} from "./helper-requests";

const ORIGIN = "https://foa.example.test";

let h: Harness;
let actor: Actor;
let work: Promise<void>[];

beforeEach(async () => {
  h = await createHarness();
  await h.settings.set("assistant.access", "everyone");
  actor = await h.signIn(await h.seed.member());
  work = [];
});

const site = (over: Partial<Site> = {}): Site => ({
  origin: ORIGIN,
  actor: async () => actor,
  as: (who) => h.as(who),
  ...over,
});

function request(
  method: "GET" | "POST" | "DELETE",
  body?: unknown,
  headers: Record<string, string> = {}
) {
  return new Request(`${ORIGIN}${HELPER_API}`, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

const QUESTION = { message: "Hello", path: "/" };
const ask = (body: unknown = QUESTION, headers = {}, at = site()) =>
  askRequest(at, request("POST", body, headers), (run) => work.push(run));

async function refusal(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  return [
    response.status,
    ((await response.json()) as { error: string }).error,
  ];
}

async function eventsOf(response: Response): Promise<HelperEvent[]> {
  return (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as HelperEvent);
}

describe("asking over HTTP", () => {
  it("streams what she does, then the whole answer", async () => {
    h.assistantModel.script({ text: "Namaste." });
    const response = await ask();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("ndjson");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await eventsOf(response)).toEqual([
      { type: "activity", activity: "thinking" },
      { type: "activity", activity: "writing" },
      {
        type: "done",
        outcome: "answered",
        answer: { text: "Namaste.", lang: "en-IN", cards: [] },
      },
    ]);
  });

  it("finishes and keeps the answer when the reader goes away", async () => {
    const { promise: until, resolve } = Promise.withResolvers<void>();
    h.assistantModel.script({ text: "Kept.", until });
    const response = await ask();
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    resolve();
    expect(work).toHaveLength(1);
    await work[0];

    const chat = await chatRequest(site(), request("GET"));
    expect(await chat.json()).toMatchObject({
      turns: [{ text: "Hello" }, { answer: { text: "Kept." } }],
      answering: null,
    });
    expect(await h.db.select().from(assistantUsage)).toMatchObject([
      { status: "settled", outcome: "answered" },
    ]);
  });

  it("keeps a quiet connection open", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { promise: until, resolve } = Promise.withResolvers<void>();
      h.assistantModel.script({ text: "Slow.", until });
      const events = eventsOf(await ask());
      await vi.waitFor(() => expect(h.assistantModel.calls).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(31_000);
      resolve();
      expect((await events).filter(({ type }) => type === "ping")).toHaveLength(
        2
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("refusals, in order, before any call", () => {
  const LONG = JSON.stringify({ message: "a".repeat(20_000), path: "/" });

  it("another site comes first, even signed out", async () => {
    const resolve = vi.fn(async () => h.visitor());
    const response = await ask(
      LONG,
      { origin: "https://evil.example" },
      site({ actor: resolve })
    );
    expect(await refusal(response)).toEqual([403, "closed"]);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("then signed out, then the switch, then the size, then the shape", async () => {
    expect(
      await refusal(
        await ask(LONG, {}, site({ actor: async () => h.visitor() }))
      )
    ).toEqual([401, "signed_out"]);

    await h.settings.set("assistant.access", "staff");
    expect(await refusal(await ask(LONG))).toEqual([403, "closed"]);

    await h.settings.set("assistant.access", "everyone");
    expect(await refusal(await ask(LONG))).toEqual([413, "too_long"]);
    for (const body of ["{", "[]", { message: "Hi" }, { ...QUESTION, x: 1 }]) {
      expect(await refusal(await ask(body))).toEqual([400, "invalid"]);
    }
    expect(
      await refusal(await ask(QUESTION, { "content-type": "text/plain" }))
    ).toEqual([400, "invalid"]);
    expect(h.assistantModel.runs).toEqual([]);
    expect(await h.db.select().from(assistantUsage)).toEqual([]);
  });

  it("does not trust a length that isn't given", async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(8 * 1024).fill(97));
      },
    });
    const endless = new Request(`${ORIGIN}${HELPER_API}`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(await refusal(await askRequest(site(), endless, () => {}))).toEqual([
      413,
      "too_long",
    ]);
  });

  it("then the limits", async () => {
    await h.settings.set("assistant.monthlyBudgetDollars", 0);
    expect(await refusal(await ask())).toEqual([429, "month_limit"]);
  });

  it("a broken database is said plainly, and nothing is called", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = site({
      as: (who) => ({
        ...h.as(who),
        canAskHelper: async () => {
          throw new Error("connection lost at db.internal");
        },
      }),
    });
    const response = await ask(QUESTION, {}, broken);
    expect(await refusal(response)).toEqual([503, "unavailable"]);
    expect(h.assistantModel.runs).toEqual([]);
  });
});

describe("the other requests", () => {
  it("answer at once, rate, stop and forget", async () => {
    const instant = await instantRequest(
      site(),
      request("POST", { topic: "which_model" })
    );
    expect(await instant.json()).toMatchObject({
      text: expect.stringContaining("Kimi"),
    });
    await (await ask()).text();
    const rated = await feedbackRequest(
      site(),
      request("POST", { helpful: true })
    );
    expect(rated.status).toBe(200);
    expect((await stopRequest(site(), request("POST"))).status).toBe(200);
    expect((await forgetRequest(site(), request("DELETE"))).status).toBe(200);
    const chat = await chatRequest(site(), request("GET"));
    expect(await chat.json()).toMatchObject({ turns: [], answering: null });
  });

  it.each([
    ["instant", instantRequest],
    ["feedback", feedbackRequest],
    ["stop", stopRequest],
    ["forget", forgetRequest],
    ["chat", chatRequest],
  ])("%s refuses other sites and signed-out people", async (_, handle) => {
    const evil = { origin: "https://evil.example" };
    const signedOut = site({ actor: async () => h.visitor() });
    const errors: HelperError[] = ["closed", "signed_out"];
    expect([
      (await refusal(await handle(site(), request("GET", undefined, evil))))[1],
      (await refusal(await handle(signedOut, request("POST", {}))))[1],
    ]).toEqual(errors);
  });
});
