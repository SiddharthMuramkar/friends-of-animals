import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type HelperAnswer,
  type HelperChat,
  type HelperEvent,
  type HelperTurn,
  MESSAGE_MAX_LENGTH,
} from "../../lib/helper/protocol";
import { createChatStore } from "./chat-store";

const answer = (text: string): HelperAnswer => ({
  text,
  lang: "en-IN",
  cards: [],
});
const turnsOf = (question: string, text: string): HelperTurn[] => [
  { role: "person", text: question },
  { role: "helper", outcome: "answered", answer: answer(text) },
];
const idle = (...turns: HelperTurn[]): HelperChat => ({
  owner: "me",
  turns,
  answering: null,
});
const answering = (...turns: HelperTurn[]): HelperChat => ({
  owner: "me",
  turns,
  answering: { activity: "searching_web", startedAt: "2026-12-30T00:00:00Z" },
});

const lines = (...events: HelperEvent[]) =>
  new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
const refuse = (error: string, status: number) =>
  Response.json({ error }, { status });

type Reply = Response | "lost" | Promise<Response>;

/** One browser tab: its storage outlives the store, as a page load does. */
function tab() {
  const kept = new Map<string, string>();
  const calls: { method: string; path: string; body: unknown }[] = [];
  const replies: Record<string, Reply[]> = {};
  const here = { pathname: "/dashboard", search: "" };
  const returns = new Set<() => void>();
  const send: typeof fetch = async (input, init) => {
    const path = input as string;
    const key = `${init?.method} ${path}`;
    calls.push({
      method: init?.method ?? "GET",
      path,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    });
    const reply = await replies[key]?.shift();
    if (!reply || reply === "lost") throw new TypeError("Failed to fetch");
    return reply;
  };
  return {
    kept,
    calls,
    here,
    on(key: string, ...next: Reply[]) {
      (replies[key] ??= []).push(...next);
    },
    load: () =>
      createChatStore({
        send,
        storage: () => ({
          getItem: (name) => kept.get(name) ?? null,
          setItem: (name, value) => void kept.set(name, value),
          removeItem: (name) => void kept.delete(name),
        }),
        here: () => here,
        now: () => Date.now(),
        onReturn: (listener) => {
          returns.add(listener);
          return () => returns.delete(listener);
        },
      }),
    /** The person comes back to this tab. */
    comeBack: () => returns.forEach((listener) => listener()),
  };
}

const ASK = "POST /api/assistant";
const READ = "GET /api/assistant";

describe("the helper's conversation in a tab", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-30") }));
  afterEach(() => vi.useRealTimers());

  it("shows an answer as it arrives, then the whole of it", async () => {
    const browser = tab();
    browser.here.search = "?institution=secret";
    browser.on(
      ASK,
      lines(
        { type: "activity", activity: "reading_site" },
        { type: "text", delta: "Hel" },
        { type: "text", delta: "lo" },
        { type: "card", card: { kind: "page", href: "/schools", label: "S" } },
        { type: "done", outcome: "answered", answer: answer("Hello.") }
      )
    );
    const store = browser.load();
    const seen: string[] = [];
    store.subscribe(() => {
      const now = store.get().answering;
      if (now) seen.push(`${now.activity} ${now.text} ${now.cards.length}`);
    });
    store.setDraft("Hi");
    await store.ask("  Hi ");
    expect(seen).toEqual([
      "thinking  0",
      "reading_site  0",
      "reading_site Hel 0",
      "reading_site Hello 0",
      "reading_site Hello 1",
    ]);
    // Only the path goes along: the query can name a person or a school.
    expect(browser.calls).toEqual([
      {
        method: "POST",
        path: "/api/assistant",
        body: { message: "Hi", path: "/dashboard" },
      },
    ]);
    expect(store.get()).toMatchObject({
      turns: turnsOf("Hi", "Hello."),
      question: null,
      answering: null,
      draft: "",
      rating: "ask",
      said: answer("Hello."),
    });
  });

  it("shows it is ready when the panel is closed, until it is opened", async () => {
    const browser = tab();
    browser.on(
      ASK,
      lines({ type: "done", outcome: "answered", answer: answer("Yes.") })
    );
    browser.on(READ, Response.json(idle(...turnsOf("Hi", "Yes."))));
    const store = browser.load();
    await store.ask("Hi");
    expect(store.get().ready).toBe(true);
    store.setOpen(true);
    expect(store.get().ready).toBe(false);
    await vi.runAllTimersAsync();
    expect(store.get().turns).toHaveLength(2);
  });

  it("asks one question at a time", async () => {
    const browser = tab();
    const reply = Promise.withResolvers<Response>();
    browser.on(ASK, reply.promise);
    const store = browser.load();
    const first = store.ask("One");
    await store.ask("Two");
    await store.askInstant("dates", "Dates?");
    expect(browser.calls).toHaveLength(1);
    reply.resolve(
      lines({ type: "done", outcome: "answered", answer: answer("1") })
    );
    await first;
    expect(store.get().turns).toEqual(turnsOf("One", "1"));
  });

  it("doesn't send what is too long, and keeps it to be shortened", async () => {
    const browser = tab();
    const store = browser.load();
    const typed = "a".repeat(MESSAGE_MAX_LENGTH + 1);
    await store.ask(typed);
    expect(browser.calls).toEqual([]);
    expect(store.get()).toMatchObject({ problem: "too_long", draft: typed });
  });

  describe("when the question is refused", () => {
    it.each([
      ["person_limit", 429],
      ["closed", 403],
      ["unavailable", 503],
    ])("says why and gives the question back: %s", async (error, status) => {
      const browser = tab();
      browser.on(ASK, refuse(error, status));
      const store = browser.load();
      await store.ask("Is it open?");
      expect(store.get()).toMatchObject({
        problem: error,
        question: "Is it open?",
        draft: "Is it open?",
        answering: null,
      });
    });

    it("understands a refusal that isn't the helper's own", async () => {
      const browser = tab();
      browser.on(
        ASK,
        new Response("<h1>Bad gateway</h1>", { status: 502 }),
        new Response("", { status: 401 }),
        refuse("toString", 500)
      );
      const store = browser.load();
      await store.ask("One");
      expect(store.get().problem).toBe("unavailable");
      await store.ask("Two");
      expect(store.get().problem).toBe("signed_out");
      await store.ask("Three");
      expect(store.get().problem).toBe("unavailable");
    });

    it("clears the screen once they are signed out", async () => {
      const browser = tab();
      browser.on(
        ASK,
        lines({ type: "done", outcome: "answered", answer: answer("Mine") }),
        refuse("signed_out", 401)
      );
      const store = browser.load();
      await store.ask("One");
      await store.ask("Two");
      expect(store.get().turns).toEqual([]);
    });

    it("still answers the quick questions", async () => {
      const browser = tab();
      browser.on(ASK, refuse("month_limit", 429));
      browser.on(
        "POST /api/assistant/instant",
        Response.json(answer("12 March."))
      );
      const store = browser.load();
      await store.ask("One");
      await store.askInstant("dates", "Which dates?");
      expect(browser.calls.at(-1)?.body).toEqual({ topic: "dates" });
      expect(store.get()).toMatchObject({
        turns: turnsOf("Which dates?", "12 March."),
        problem: null,
        // Nothing to vote on: no model wrote it.
        rating: null,
        draft: "One",
      });
    });
  });

  describe("when the connection drops", () => {
    it("reads the answer back until it is whole", async () => {
      const browser = tab();
      browser.on(
        ASK,
        lines(
          { type: "activity", activity: "thinking" },
          { type: "text", delta: "Half" }
        )
      );
      browser.on(
        READ,
        Response.json(answering({ role: "person", text: "Hi" })),
        "lost",
        Response.json(idle(...turnsOf("Hi", "All of it.")))
      );
      const store = browser.load();
      const asked = store.ask("Hi");
      await vi.advanceTimersByTimeAsync(100);
      expect(store.get()).toMatchObject({
        question: "Hi",
        answering: { activity: "searching_web", text: "Half" },
      });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(store.get().answering).toMatchObject({ reconnecting: true });
      await vi.runAllTimersAsync();
      await asked;
      expect(store.get()).toMatchObject({
        turns: turnsOf("Hi", "All of it."),
        answering: null,
        ready: true,
      });
    });

    it("says so when the question never got there", async () => {
      const browser = tab();
      browser.on(ASK, "lost");
      browser.on(READ, Response.json(idle()));
      const store = browser.load();
      await store.ask("Hi");
      expect(store.get()).toMatchObject({ problem: "offline", draft: "Hi" });
    });

    it("doesn't take the last answer for a new one", async () => {
      const browser = tab();
      browser.on(
        ASK,
        lines({ type: "done", outcome: "answered", answer: answer("Old") }),
        "lost"
      );
      browser.on(READ, Response.json(idle(...turnsOf("One", "Old"))));
      const store = browser.load();
      await store.ask("One");
      await store.ask("Two");
      expect(store.get()).toMatchObject({ problem: "offline", draft: "Two" });
    });

    it("gives the question back when the server lost the answer", async () => {
      const browser = tab();
      browser.on(ASK, lines({ type: "ping" }));
      browser.on(READ, Response.json(idle({ role: "person", text: "Hi" })));
      const store = browser.load();
      await store.ask("Hi");
      expect(store.get()).toMatchObject({
        turns: [],
        question: "Hi",
        problem: "unavailable",
        draft: "Hi",
      });
    });

    it("stops trying after a while", async () => {
      const browser = tab();
      browser.on(ASK, "lost");
      const store = browser.load();
      const asked = store.ask("Hi");
      await vi.runAllTimersAsync();
      await asked;
      expect(store.get()).toMatchObject({ problem: "offline", draft: "Hi" });
      expect(browser.calls).toHaveLength(7);
    });
  });

  it("waits for the answer before, when that is still coming", async () => {
    const browser = tab();
    browser.on(ASK, refuse("busy", 409));
    browser.on(
      READ,
      Response.json(answering({ role: "person", text: "First" })),
      Response.json(idle(...turnsOf("First", "Done.")))
    );
    const store = browser.load();
    const asked = store.ask("Second");
    await vi.advanceTimersByTimeAsync(100);
    expect(store.get()).toMatchObject({
      question: "First",
      problem: "busy",
      draft: "Second",
    });
    await vi.runAllTimersAsync();
    await asked;
    expect(store.get()).toMatchObject({
      turns: turnsOf("First", "Done."),
      problem: null,
      draft: "Second",
    });
  });

  describe("after a full page load", () => {
    it("finds an answer that was still coming, without storing any words", async () => {
      const browser = tab();
      browser.on(ASK, new Promise<Response>(() => {}));
      void browser.load().ask("My private question");
      await vi.advanceTimersByTimeAsync(20_000);
      expect([...browser.kept.values()].join()).not.toContain("private");

      browser.on(
        READ,
        Response.json(answering({ role: "person", text: "Q" })),
        Response.json(idle(...turnsOf("Q", "A")))
      );
      const store = browser.load();
      store.mount();
      const since = store.get().answering?.since;
      expect(since).toBe(new Date("2026-12-30").getTime());
      await vi.runAllTimersAsync();
      expect(store.get()).toMatchObject({
        turns: turnsOf("Q", "A"),
        ready: true,
      });
      // The badge itself lasts through another load.
      const next = browser.load();
      next.mount();
      expect(next.get().ready).toBe(true);
    });

    it("asks nothing of the server when nothing was going on", () => {
      const browser = tab();
      browser.load().mount();
      expect(browser.calls).toEqual([]);
    });

    it("doesn't wait for an answer the server has long forgotten", () => {
      const browser = tab();
      browser.on(ASK, new Promise<Response>(() => {}));
      void browser.load().ask("Hi");
      vi.setSystemTime(Date.now() + 31 * 60_000);
      const store = browser.load();
      store.mount();
      expect(store.get().answering).toBeNull();
      expect(browser.calls).toHaveLength(1);
    });

    it("works when the browser keeps nothing", async () => {
      const store = createChatStore({
        send: async () =>
          lines({ type: "done", outcome: "answered", answer: answer("Ok") }),
        storage: () => {
          throw new DOMException("Blocked", "SecurityError");
        },
        here: () => ({ pathname: "/", search: "" }),
        now: () => 0,
        onReturn: () => () => {},
      });
      store.mount();
      await store.ask("Hi");
      expect(store.get().turns).toHaveLength(2);
    });

    it("goes on to a control it was taking them to, for a while", () => {
      const browser = tab();
      browser.load().pointAt("school.register", "/schools");
      expect(browser.load().get().point).toBeNull();
      const store = browser.load();
      store.mount();
      expect(store.get().point).toMatchObject({
        target: "school.register",
        href: "/schools",
        from: "",
      });
      browser.load().pointAt("school.register", "/schools");
      vi.setSystemTime(Date.now() + 60_000);
      const late = browser.load();
      late.mount();
      expect(late.get().point).toBeNull();
      expect(browser.kept.size).toBe(0);
    });
  });

  describe("on a computer that others use too", () => {
    async function talked() {
      const browser = tab();
      browser.on(
        ASK,
        lines({ type: "done", outcome: "answered", answer: answer("Private") })
      );
      const store = browser.load();
      store.mount();
      await store.ask("My secret");
      store.setDraft("Another secret");
      return { browser, store };
    }

    it("drops the words when they signed out in another tab", async () => {
      const { browser, store } = await talked();
      browser.on(READ, refuse("signed_out", 401));
      browser.comeBack();
      await vi.waitFor(() => expect(store.get().turns).toEqual([]));
      expect(store.get()).toMatchObject({ draft: "", problem: null });
    });

    it("shows the next person only their own", async () => {
      const { browser, store } = await talked();
      browser.on(READ, Response.json(idle(...turnsOf("My secret", "Private"))));
      store.setOpen(true);
      await vi.waitFor(() => expect(browser.calls).toHaveLength(2));
      expect(store.get().turns).toHaveLength(2);

      const theirs = turnsOf("Mine", "Yours");
      browser.on(READ, Response.json({ ...idle(...theirs), owner: "them" }));
      await vi.waitFor(() => {
        browser.comeBack();
        expect(store.get().turns).toEqual(theirs);
      });
      expect(store.get().draft).toBe("");
    });

    it("lets go of a conversation the server has ended", async () => {
      const { browser, store } = await talked();
      browser.on(READ, Response.json(idle()));
      browser.comeBack();
      await vi.waitFor(() => expect(store.get().turns).toEqual([]));
      expect(store.get().draft).toBe("Another secret");
    });

    it("asks for nothing while there is nothing to hide", () => {
      const browser = tab();
      browser.load().mount();
      browser.comeBack();
      expect(browser.calls).toEqual([]);
    });
  });

  it("brings a quick answer back after a full page load", async () => {
    const browser = tab();
    const quick = (text: string) =>
      browser.on("POST /api/assistant/instant", Response.json(answer(text)));
    quick("Stay safe first.");
    const store = browser.load();
    store.mount();
    await store.askInstant("hurt_animal", "An animal is hurt");
    store.pointAt("ngo.search", "/ngos");
    // Only which question it was: no words of theirs, and none of ours.
    expect([...browser.kept.values()].join()).not.toMatch(/safe|animal is/);

    browser.on(READ, Response.json(idle()));
    quick("Stay safe first.");
    const next = browser.load();
    next.mount();
    next.setOpen(true);
    await vi.waitFor(() => expect(next.get().turns).toHaveLength(2));
    next.setOpen(false);
    next.setOpen(true);
    expect(next.get().turns).toHaveLength(2);
  });

  it("forgets the conversation once no helper is on the page", async () => {
    const browser = tab();
    browser.on(
      ASK,
      lines({ type: "done", outcome: "answered", answer: answer("Mine") })
    );
    const store = browser.load();
    const leave = store.mount();
    await store.ask("Hi");
    // One frame gives way to another, as between the site and the workspace.
    leave();
    const leaveAgain = store.mount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.get().turns).toHaveLength(2);
    leaveAgain();
    // Less than it takes the next person to sign in.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(store.get().turns).toEqual([]);
    expect(browser.kept.size).toBe(0);
  });

  it("clears the conversation here and on the server", async () => {
    const browser = tab();
    browser.on(
      ASK,
      lines({ type: "done", outcome: "answered", answer: answer("A") })
    );
    browser.on("DELETE /api/assistant", Response.json({}));
    const store = browser.load();
    store.setOpen(true);
    await store.ask("Hi");
    await store.clear();
    expect(store.get()).toMatchObject({ open: true, turns: [], rating: null });
  });

  it("keeps it cleared when an older reading comes in late", async () => {
    const browser = tab();
    let arrive: (response: Response) => void = () => {};
    browser.on(
      ASK,
      lines({ type: "done", outcome: "answered", answer: answer("A") })
    );
    browser.on(READ, new Promise<Response>((resolve) => (arrive = resolve)));
    browser.on("DELETE /api/assistant", Response.json({}));
    const store = browser.load();
    store.mount();
    await store.ask("Hi");
    browser.comeBack();
    await store.clear();
    arrive(Response.json(idle(...turnsOf("Hi", "A"))));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().turns).toEqual([]);
  });

  it("keeps the conversation on screen when it couldn't be cleared", async () => {
    const browser = tab();
    browser.on(
      ASK,
      lines({ type: "done", outcome: "answered", answer: answer("A") })
    );
    browser.on("DELETE /api/assistant", "lost");
    const store = browser.load();
    await store.ask("Hi");
    await store.clear();
    expect(store.get()).toMatchObject({ problem: "offline" });
    expect(store.get().turns).toHaveLength(2);
  });

  it("stops an answer once, and can try again if that fails", async () => {
    const browser = tab();
    browser.on(ASK, new Response(new ReadableStream()));
    browser.on("POST /api/assistant/stop", "lost", Response.json({}));
    const store = browser.load();
    void store.ask("Hi");
    await vi.advanceTimersByTimeAsync(0);
    await store.stop();
    expect(store.get().answering?.stopping).toBe(false);
    const stopped = store.stop();
    await store.stop();
    await stopped;
    expect(
      browser.calls.filter(({ path }) => path.endsWith("/stop"))
    ).toHaveLength(2);
    expect(store.get().answering?.stopping).toBe(true);
  });

  it("keeps a Stop that comes before the server has the question", async () => {
    const browser = tab();
    let arrive: (response: Response) => void = () => {};
    browser.on(ASK, new Promise<Response>((resolve) => (arrive = resolve)));
    browser.on("POST /api/assistant/stop", Response.json({}));
    const store = browser.load();
    void store.ask("Hi");
    await store.stop();
    expect(store.get().answering?.stopping).toBe(true);
    expect(browser.calls).toHaveLength(1);

    arrive(new Response(new ReadableStream()));
    await vi.advanceTimersByTimeAsync(0);
    expect(browser.calls.at(-1)?.path).toBe("/api/assistant/stop");
    expect(browser.calls).toHaveLength(2);
  });

  it("sends a vote once and never complains about it", async () => {
    const browser = tab();
    browser.on(
      ASK,
      lines({ type: "done", outcome: "answered", answer: answer("A") })
    );
    const store = browser.load();
    await store.ask("Hi");
    await store.rate(false);
    expect(browser.calls.at(-1)?.body).toEqual({ helpful: false });
    expect(store.get()).toMatchObject({ rating: "thanks", problem: null });
  });
});
