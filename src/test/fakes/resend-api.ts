import type { Clock } from "@/server/ports/clock";
import {
  normaliseEmailAddress,
  type ReceivedEmail,
} from "@/server/ports/email";

/** One request the fake Resend API received, as JSON. */
export type ResendRequest = {
  headers: Record<string, string>;
  body: {
    from?: string;
    to?: string[];
    reply_to?: string[];
    subject?: string;
    text?: string;
    html?: string;
  };
};

/**
 * Resend's send endpoint (POST /emails) in memory, as a `fetch`. It checks
 * the bearer key, replays an idempotency key's first success for the same
 * body for 24 hours and answers 409 `invalid_idempotent_request` for a
 * different one, as Resend documents. `failNext` queues error answers.
 */
export class FakeResendApi {
  readonly #clock: Clock;
  readonly #apiKey: string;
  readonly #accepted: (ResendRequest & { id: string; sentAt: Date })[] = [];
  readonly #idempotent = new Map<string, { body: string; id: string }>();
  #failures: (Response | Error)[] = [];
  readonly requests: ResendRequest[] = [];

  constructor(clock: Clock, apiKey: string) {
    this.#clock = clock;
    this.#apiKey = apiKey;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    // The adapter always sends a JSON string.
    const raw = typeof init?.body === "string" ? init.body : "{}";
    const request = { headers, body: JSON.parse(raw) as ResendRequest["body"] };
    this.requests.push(request);
    const failure = this.#failures.shift();
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    if (init?.method !== "POST" || url !== "https://api.resend.com/emails") {
      return resendError(
        404,
        "not_found",
        "The requested endpoint does not exist."
      );
    }
    if (headers.authorization !== `Bearer ${this.#apiKey}`) {
      return resendError(401, "missing_api_key", "Missing API key.");
    }
    const key = headers["idempotency-key"];
    const replay = key === undefined ? undefined : this.#idempotent.get(key);
    if (replay) {
      return replay.body === raw
        ? Response.json(
            { id: replay.id },
            { headers: { "idempotent-replayed": "true" } }
          )
        : resendError(
            409,
            "invalid_idempotent_request",
            "This idempotency key has been used with a different body."
          );
    }
    const id = crypto.randomUUID();
    this.#accepted.push({ ...request, id, sentAt: this.#clock.now() });
    if (key !== undefined) this.#idempotent.set(key, { body: raw, id });
    return Response.json({ id });
  };

  /** Every message Resend accepted, oldest first. */
  get accepted(): readonly (ResendRequest & { id: string; sentAt: Date })[] {
    return this.#accepted;
  }

  /** One recipient's accepted messages, newest first. */
  inbox(to: string): ReceivedEmail[] {
    const address = normaliseEmailAddress(to);
    return this.#accepted
      .filter(({ body }) => body.to?.[0] === address)
      .map(({ body, sentAt }) => ({
        to: body.to![0]!,
        subject: body.subject ?? "",
        text: body.text ?? "",
        ...(body.html === undefined ? {} : { html: body.html }),
        sentAt,
      }))
      .reverse();
  }

  /** Answers the next request with `failure` (a Response, or a thrown error). */
  failNext(failure: Response | Error): void {
    this.#failures.push(failure);
  }
}

/** Resend's error body: `{ statusCode, name, message }`. */
export function resendError(
  status: number,
  name: string,
  message: string
): Response {
  return Response.json({ statusCode: status, name, message }, { status });
}
