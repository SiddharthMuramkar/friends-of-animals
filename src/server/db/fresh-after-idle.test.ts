import { afterEach, describe, expect, it, vi } from "vitest";

import { freshAfterIdle } from "./fresh-after-idle";

type Client = { id: number; ended: boolean };

function setup(idleMs = 20_000) {
  let now = 1_000_000;
  let next = 0;
  const made: Client[] = [];
  const current = freshAfterIdle<Client>({
    create: () => {
      const client = { id: ++next, ended: false };
      made.push(client);
      return client;
    },
    end: (client) => {
      client.ended = true;
    },
    now: () => now,
    idleMs,
  });
  return { current, made, advance: (ms: number) => (now += ms) };
}

describe("freshAfterIdle", () => {
  it("creates the client on first use and keeps it while in use", () => {
    const { current, made, advance } = setup();
    expect(made).toHaveLength(0);
    const first = current();
    advance(19_000);
    expect(current()).toBe(first);
    advance(19_000);
    expect(current()).toBe(first);
    expect(made).toHaveLength(1);
  });

  it("starts a new client after a quiet spell and ends the old one", () => {
    // A frozen Vercel instance resumes with connections left mid-connect by
    // abandoned work; queries queued on them fail (#324).
    const { current, made, advance } = setup();
    const first = current();
    advance(5 * 60_000);
    const second = current();
    expect(second).not.toBe(first);
    expect(first.ended).toBe(true);
    expect(second.ended).toBe(false);
    expect(made).toHaveLength(2);
  });
});

describe("freshAfterIdle's default clock", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Next.js counts Date.now() in a prerender as request data and fails the
  // shell's revalidation (#324 round 2), so the default is performance.now(),
  // which also keeps running while a Vercel instance is frozen.
  it("never reads Date.now()", () => {
    const dateNow = vi.spyOn(Date, "now");
    const current = freshAfterIdle({
      create: () => ({}),
      end: () => {},
      idleMs: 20_000,
    });
    current();
    current();
    expect(dateNow).not.toHaveBeenCalled();
  });

  it("measures idleness with performance.now()", () => {
    let now = 5_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let made = 0;
    const current = freshAfterIdle({
      create: () => ({ id: ++made }),
      end: () => {},
      idleMs: 20_000,
    });
    const first = current();
    now += 20_001;
    expect(current()).not.toBe(first);
    expect(made).toBe(2);
  });
});
