import type { HelperEvent } from "../../lib/helper/protocol";

function parse(line: string): HelperEvent | null {
  try {
    const event: unknown = JSON.parse(line);
    return typeof event === "object" && event !== null && "type" in event
      ? (event as HelperEvent)
      : null;
  } catch {
    // An empty line, or one the connection cut in half.
    return null;
  }
}

/** The server sends a ping well within this, so silence is a dead line. */
const QUIET_MS = 45_000;

/**
 * The events of an answer as they arrive, one JSON object a line. Ends when
 * the connection does, or goes silent: without a `done` event, the answer is
 * still being written on the server.
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
  quietMs = QUIET_MS
): AsyncGenerator<HelperEvent, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    for (;;) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), quietMs);
        }),
      ]);
      clearTimeout(timer);
      if (!chunk) return;
      const { done, value } = chunk;
      rest += decoder.decode(value, { stream: !done });
      const lines = rest.split("\n");
      rest = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        const event = parse(line);
        if (event) yield event;
      }
      if (done) return;
    }
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
}
