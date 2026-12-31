import { afterEach, describe, expect, it, vi } from "vitest";

import type { HelperEvent } from "../../lib/helper/protocol";
import { readEvents } from "./read-events";

function bodyOf(...chunks: (string | Uint8Array)[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(
          typeof chunk === "string" ? encoder.encode(chunk) : chunk
        );
      controller.close();
    },
  });
}

async function eventsOf(
  body: ReadableStream<Uint8Array>,
  quietMs?: number
): Promise<HelperEvent[]> {
  const events: HelperEvent[] = [];
  for await (const event of readEvents(body, quietMs)) events.push(event);
  return events;
}

describe("readEvents", () => {
  afterEach(() => vi.useRealTimers());

  it("reads one event a line, wherever the network cuts them", async () => {
    const events = await eventsOf(
      bodyOf(
        '{"type":"activity","activity":"thin',
        'king"}\n{"type":"text","delta":"Hello"}\n{"type":',
        '"ping"}\n'
      )
    );
    expect(events).toEqual([
      { type: "activity", activity: "thinking" },
      { type: "text", delta: "Hello" },
      { type: "ping" },
    ]);
  });

  it("keeps a Hindi letter whole when its bytes arrive apart", async () => {
    const bytes = new TextEncoder().encode('{"type":"text","delta":"नमस्ते"}\n');
    expect(await eventsOf(bodyOf(bytes.slice(0, 27), bytes.slice(27)))).toEqual(
      [{ type: "text", delta: "नमस्ते" }]
    );
  });

  it("reads a last line without its line break", async () => {
    expect(await eventsOf(bodyOf('{"type":"ping"}'))).toEqual([
      { type: "ping" },
    ]);
  });

  it("passes over lines that aren't events", async () => {
    expect(
      await eventsOf(
        bodyOf(
          '\n<html>\n42\nnull\n{"no":"type"}\n{"type":"ping"}\n{"type":"te'
        )
      )
    ).toEqual([{ type: "ping" }]);
  });

  it("gives up on a line that has gone silent", async () => {
    vi.useFakeTimers();
    const cancelled = vi.fn();
    const events = eventsOf(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"type":"ping"}\n'));
        },
        cancel: cancelled,
      }),
      1_000
    );
    await vi.advanceTimersByTimeAsync(1_100);
    expect(await events).toEqual([{ type: "ping" }]);
    expect(cancelled).toHaveBeenCalled();
  });
});
