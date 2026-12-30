// The helper's API (src/lib/helper/protocol.ts) as plain functions, so it is
// tested over the harness; the route handlers only say who is asking.
//
// The checks run in one order, cheapest and most telling first: this site's
// own page, signed in, open to them, a small enough body, its shape, their
// limits, and only then the model. Anything unexpected, a database error
// above all, ends the request before the model is called.

import {
  isAllowedOrigin,
  isAllowedRead,
  isJsonContentType,
  NEVER_CACHED,
} from "@/app/api/_lib/request-checks";
import type { HelperError, HelperEvent } from "@/lib/helper/protocol";
import type { Actor } from "@/server/actor";
import type { UseCases } from "@/server/app";
import { DomainError, errorSummaryForLogs } from "@/server/errors";
import type { AskResult } from "@/server/modules/assistant";

export type HelperUseCases = Pick<
  UseCases,
  | "canAskHelper"
  | "askHelper"
  | "answerAtOnce"
  | "myHelperChat"
  | "forgetHelperChat"
  | "stopHelperAnswer"
  | "rateHelperAnswer"
>;

/** Where the request arrived: the site's address and who is signed in. */
export type Site = {
  origin: string;
  actor: () => Promise<Actor>;
  as: (actor: Actor) => HelperUseCases;
};

const STATUS_FOR: Readonly<Record<HelperError, number>> = {
  invalid: 400,
  signed_out: 401,
  closed: 403,
  busy: 409,
  too_long: 413,
  too_many: 429,
  crowded: 429,
  person_limit: 429,
  day_limit: 429,
  month_limit: 429,
  unavailable: 503,
};

const refusal = (error: HelperError): Response =>
  Response.json(
    { error },
    { status: STATUS_FOR[error], headers: NEVER_CACHED }
  );

const answer = (body: unknown): Response =>
  Response.json(body, { headers: NEVER_CACHED });

/** A full-length message in any script, with its path, fits in this. */
const BODY_BYTES = 16 * 1024;

type Body = { ok: true; value: unknown } | { ok: false; error: HelperError };

/** Reads no more of the body than a question can be. */
async function readBody(request: Request): Promise<Body> {
  if (Number(request.headers.get("content-length")) > BODY_BYTES) {
    return { ok: false, error: "too_long" };
  }
  if (!isJsonContentType(request) || !request.body) {
    return { ok: false, error: "invalid" };
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > BODY_BYTES) return { ok: false, error: "too_long" };
    text += decoder.decode(chunk, { stream: true });
  }
  try {
    return { ok: true, value: JSON.parse(text + decoder.decode()) };
  } catch {
    return { ok: false, error: "invalid" };
  }
}

async function admitted(
  site: Site,
  request: Request,
  work: (api: HelperUseCases) => Promise<Response>
): Promise<Response> {
  const fromHere = request.method === "GET" ? isAllowedRead : isAllowedOrigin;
  if (!fromHere(request, site.origin)) return refusal("closed");
  try {
    const actor = await site.actor();
    if (actor.kind !== "user") return refusal("signed_out");
    const api = site.as(actor);
    const access = await api.canAskHelper();
    return access.ok ? await work(api) : refusal(access.error);
  } catch (error) {
    if (error instanceof DomainError) return refusal("closed");
    console.error(`Helper: a request failed: ${errorSummaryForLogs(error)}`);
    return refusal("unavailable");
  }
}

async function withBody(
  request: Request,
  work: (body: unknown) => Promise<Response>
): Promise<Response> {
  const body = await readBody(request);
  return body.ok ? work(body.value) : refusal(body.error);
}

/** Keeps proxies from closing a connection that is only thinking. */
const PING_MS = 15_000;

/**
 * The answer's events, one JSON object a line. The answer doesn't depend on
 * this stream: when the reader goes, it is written to nobody and still ends
 * up in the conversation.
 */
function eventStream(
  run: Extract<AskResult, { ok: true }>["run"],
  keepAlive: (work: Promise<void>) => void
): Response {
  const encoder = new TextEncoder();
  let reading = true;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: HelperEvent) => {
        if (!reading) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      const ping = setInterval(() => send({ type: "ping" }), PING_MS);
      const finished = run(send)
        .catch((error: unknown) => {
          console.error(
            `Helper: an answer broke off: ${errorSummaryForLogs(error)}`
          );
        })
        .finally(() => {
          clearInterval(ping);
          if (reading) controller.close();
          reading = false;
        });
      keepAlive(finished);
    },
    cancel() {
      reading = false;
    },
  });
  return new Response(body, {
    headers: {
      ...NEVER_CACHED,
      // Compressing would hold the lines back.
      "Cache-Control": "no-store, no-transform",
      "Content-Type": "application/x-ndjson; charset=utf-8",
    },
  });
}

/** `keepAlive` holds the server until the answer is stored. */
export const askRequest = (
  site: Site,
  request: Request,
  keepAlive: (work: Promise<void>) => void
) =>
  admitted(site, request, (api) =>
    withBody(request, async (body) => {
      const asked = await api.askHelper(body);
      return asked.ok
        ? eventStream(asked.run, keepAlive)
        : refusal(asked.error);
    })
  );

export const chatRequest = (site: Site, request: Request) =>
  admitted(site, request, async (api) => {
    const read = await api.myHelperChat();
    return read.ok ? answer(read.chat) : refusal(read.error);
  });

export const forgetRequest = (site: Site, request: Request) =>
  admitted(site, request, async (api) => {
    const done = await api.forgetHelperChat();
    return done.ok ? answer(done) : refusal(done.error);
  });

export const stopRequest = (site: Site, request: Request) =>
  admitted(site, request, async (api) => {
    const done = await api.stopHelperAnswer();
    return done.ok ? answer(done) : refusal(done.error);
  });

export const instantRequest = (site: Site, request: Request) =>
  admitted(site, request, (api) =>
    withBody(request, async (body) => {
      const read = await api.answerAtOnce(body);
      return read.ok ? answer(read.answer) : refusal(read.error);
    })
  );

export const feedbackRequest = (site: Site, request: Request) =>
  admitted(site, request, (api) =>
    withBody(request, async (body) => {
      const done = await api.rateHelperAnswer(body);
      return done.ok ? answer(done) : refusal(done.error);
    })
  );
