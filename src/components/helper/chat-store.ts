import type { GuideTargetId } from "../../lib/guide-targets";
import {
  HELPER_API,
  type HelperActivity,
  type HelperAnswer,
  type HelperCard,
  type HelperChat,
  type HelperError,
  type HelperOutcome,
  type HelperQuestion,
  type HelperTurn,
  type InstantTopic,
  MESSAGE_MAX_LENGTH,
} from "../../lib/helper/protocol";
import { readEvents } from "./read-events";
import { words } from "./words";

// The conversation as this tab sees it. It lives outside React, so an answer
// keeps arriving while the person moves around the site: each frame (public,
// workspace) mounts its own helper. The server holds the real one; after a
// full page load or a dropped connection, `follow` reads it back.

/** Our server's refusals, plus the one it can't send. */
export type ChatProblem = HelperError | "offline";

export type Answering = {
  activity: HelperActivity;
  /** When it was asked, by this browser's clock. */
  since: number;
  text: string;
  cards: HelperCard[];
  /** Answered without the model: nothing to stop. */
  instant: boolean;
  stopping: boolean;
  /** The connection dropped, and we're asking for the answer again. */
  reconnecting: boolean;
};

/** A control being pointed at, on the page `href`. */
export type Pointing = {
  target: GuideTargetId;
  href: string;
  /** The page it was asked from. */
  from: string;
  /** When to stop waiting for the page. */
  until: number;
};

export type ChatState = {
  open: boolean;
  turns: readonly HelperTurn[];
  /** The question being answered, or the one that was refused. */
  question: string | null;
  answering: Answering | null;
  problem: ChatProblem | null;
  /** What is typed in the box. */
  draft: string;
  /** Something came while the panel was closed: an answer, or a problem. */
  ready: boolean;
  /** Whether the last answer helped: still to ask, or just told. */
  rating: "ask" | "thanks" | null;
  /** The last thing to read out, once it is whole. */
  said: { text: string; lang?: string } | null;
  point: Pointing | null;
};

const EMPTY: ChatState = {
  open: false,
  turns: [],
  question: null,
  answering: null,
  problem: null,
  draft: "",
  ready: false,
  rating: null,
  said: null,
  point: null,
};

/** What a full page load needs to know. No words from the conversation. */
type Kept = {
  answer?: "coming" | "ready";
  answerAt?: number;
  point?: Pointing;
  /** The quick question answered last: asked again, it costs nothing. */
  quick?: InstantTopic;
};

const STORAGE_KEY = "foa-helper";
/** The server forgets a conversation after this long. */
const CHAT_LIFE_MS = 30 * 60 * 1000;
const POLL_MS = 3_000;
const MAX_MISSES = 6;
/** Long enough for a page to load on a slow phone. */
const ARRIVE_MS = 45_000;
/**
 * How long the words stay once no helper is on the page. One frame gives way
 * to another in far less, and nobody signs out and in again this fast. The
 * server still has the conversation for whoever comes back to it.
 */
const FORGET_MS = 2_000;

class Refused extends Error {
  constructor(readonly problem: ChatProblem) {
    super(problem);
  }
}

const problemOf = (error: unknown): ChatProblem =>
  error instanceof Refused ? error.problem : "offline";

async function refusal(response: Response): Promise<HelperError> {
  const body: unknown = await response.json().catch(() => null);
  const error =
    typeof body === "object" && body !== null && "error" in body
      ? body.error
      : undefined;
  if (typeof error === "string" && Object.hasOwn(words.error, error))
    return error as HelperError;
  return response.status === 401 ? "signed_out" : "unavailable";
}

const textOf = (turn: HelperTurn | undefined) =>
  turn?.role === "helper" ? turn.answer.text : turn?.text;

type Env = {
  send: typeof fetch;
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  here: () => { pathname: string; search: string };
  now: () => number;
  /** Runs `listener` each time the person comes back to this tab. */
  onReturn: (listener: () => void) => () => void;
};

const browser: Env = {
  send: (...request) => fetch(...request),
  storage: () => window.sessionStorage,
  here: () => window.location,
  now: () => Date.now(),
  onReturn(listener) {
    const events = ["visibilitychange", "focus", "pageshow"];
    const back = () => {
      if (document.visibilityState === "visible") listener();
    };
    for (const event of events) window.addEventListener(event, back, true);
    return () => {
      for (const event of events) window.removeEventListener(event, back, true);
    };
  },
};

export function createChatStore({
  send,
  storage,
  here,
  now,
  onReturn,
}: Env = browser) {
  let state = EMPTY;
  const listeners = new Set<() => void>();
  // Ends whatever is running when the conversation is forgotten.
  let life = new AbortController();
  let following: Promise<void> | null = null;
  /** When the last answer was asked for, or came. */
  let answerAt = 0;
  /** The words of the last turn the server has, as far as we know. */
  let onServer: string | undefined;
  /** Whose conversation this is, as the server names it. */
  let owner: string | undefined;
  /** The server has the question, so it can be asked to stop. */
  let stoppable = true;
  let checking = false;
  /** Counts what was asked or cleared, so no older reading replaces it. */
  let asks = 0;
  let stopWatching = () => {};
  let quick: InstantTopic | undefined;
  /** Its answer went with the last page. */
  let quickAgain = false;
  let resumed = false;
  let mounted = 0;
  let forgetting: ReturnType<typeof setTimeout> | undefined;
  /** The person just opened the panel, so it may take the focus. */
  let entering = false;

  function set(patch: Partial<ChatState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  /** Storage can be full or switched off: then a page load forgets. */
  function keep() {
    const kept: Kept = {};
    if (state.answering && !state.answering.instant) {
      kept.answer = "coming";
      kept.answerAt = answerAt;
    } else if (state.ready) {
      kept.answer = "ready";
      kept.answerAt = answerAt;
    }
    if (state.point) kept.point = state.point;
    if (quick) {
      kept.quick = quick;
      kept.answerAt = answerAt;
    }
    try {
      if (Object.keys(kept).length > 0)
        storage().setItem(STORAGE_KEY, JSON.stringify(kept));
      else storage().removeItem(STORAGE_KEY);
    } catch {}
  }

  function kept(): Kept {
    try {
      return JSON.parse(storage().getItem(STORAGE_KEY) ?? "{}") as Kept;
    } catch {
      return {};
    }
  }

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      });
    });

  async function call(
    path: "" | "/stop" | "/instant" | "/feedback",
    method: "GET" | "POST" | "DELETE",
    body?: unknown
  ): Promise<Response> {
    const response = await send(`${HELPER_API}${path}`, {
      method,
      cache: "no-store",
      signal: life.signal,
      ...(body === undefined
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    if (!response.ok) throw new Refused(await refusal(response));
    return response;
  }

  function begin(question: string, instant: boolean) {
    asks += 1;
    stoppable = instant;
    answerAt = now();
    if (!instant) quick = undefined;
    set({
      question,
      problem: null,
      ready: false,
      rating: null,
      said: null,
      draft: instant ? state.draft : "",
      answering: {
        activity: "thinking",
        since: answerAt,
        text: "",
        cards: [],
        instant,
        stopping: false,
        reconnecting: false,
      },
    });
    keep();
  }

  function progress(patch: Partial<Answering>) {
    if (state.answering) set({ answering: { ...state.answering, ...patch } });
  }

  async function askToStop() {
    try {
      await call("/stop", "POST");
    } catch {
      progress({ stopping: false });
    }
  }

  /** A Stop pressed before the server had the question would stop nothing. */
  async function nowStoppable() {
    stoppable = true;
    if (state.answering?.stopping) await askToStop();
  }

  /** The question wasn't answered. It goes back in the box, to try again. */
  function fail(problem: ChatProblem, draft = state.draft) {
    set({
      problem,
      draft,
      answering: null,
      ready: !state.open,
      said: { text: words.error[problem] },
      // The next person at this computer shouldn't read it.
      ...(problem === "signed_out" ? { turns: [] } : {}),
    });
    keep();
  }

  function finish(
    question: string,
    outcome: HelperOutcome,
    answer: HelperAnswer,
    instant = false
  ) {
    settle(
      [
        ...state.turns,
        { role: "person", text: question },
        { role: "helper", outcome, answer },
      ],
      instant
    );
    if (outcome === "failed" && state.draft === "") set({ draft: question });
  }

  function settle(turns: readonly HelperTurn[], instant = false) {
    const last = turns.at(-1);
    if (!instant) onServer = textOf(last);
    answerAt = now();
    set({
      turns,
      question: null,
      answering: null,
      problem: null,
      ready: !state.open && last !== undefined,
      rating: !instant && last !== undefined ? "ask" : null,
      said: last?.role === "helper" ? last.answer : null,
    });
    keep();
  }

  /** Reads the answer back until it is whole. One reader at a time. */
  function follow(): Promise<void> {
    following ??= poll(life.signal).finally(() => {
      following = null;
    });
    return following;
  }

  async function poll(signal: AbortSignal) {
    const asked = state.question;
    for (let misses = 0; misses < MAX_MISSES;) {
      let chat: HelperChat;
      try {
        chat = (await (await call("", "GET")).json()) as HelperChat;
      } catch (error) {
        if (signal.aborted) return;
        const problem = problemOf(error);
        if (problem !== "offline" && problem !== "unavailable")
          return fail(problem, asked ?? undefined);
        misses += 1;
        progress({ reconnecting: true });
        await wait(POLL_MS * misses, signal);
        if (signal.aborted) return;
        continue;
      }
      if (signal.aborted) return;
      misses = 0;
      owner = chat.owner;
      // The newest question has no answer of its own yet.
      const last = chat.turns.at(-1);
      const waiting = last?.role === "person" ? last.text : null;
      const turns = waiting === null ? chat.turns : chat.turns.slice(0, -1);
      if (chat.answering) {
        set({ turns, question: waiting ?? asked });
        progress({
          activity: chat.answering.activity,
          reconnecting: false,
        });
        await wait(POLL_MS, signal);
        if (signal.aborted) return;
        continue;
      }
      if (waiting !== null) {
        set({ turns, question: waiting });
        return fail("unavailable", waiting);
      }
      // Nothing new since we asked: the question never reached the server.
      if (asked !== null && textOf(last) === onServer)
        return fail("offline", asked);
      return settle(turns);
    }
    fail("offline", asked ?? undefined);
  }

  /** The answer went on without us: show it is coming, and wait for it. */
  function pickUp(since: number, activity: HelperActivity = "thinking") {
    answerAt = since;
    set({
      answering: {
        activity,
        since,
        text: "",
        cards: [],
        instant: false,
        stopping: false,
        reconnecting: false,
      },
    });
    keep();
    return follow();
  }

  /**
   * Holds this tab to what the server has. Someone may have signed out in
   * another tab, on a computer that others use too, or the conversation may
   * be over: then its words go from here as well.
   */
  async function check() {
    if (checking || state.answering) return;
    checking = true;
    const { signal } = life;
    const before = asks;
    try {
      const chat = (await (await call("", "GET")).json()) as HelperChat;
      if (signal.aborted || asks !== before) return;
      const newest = textOf(chat.turns.at(-1));
      if (owner !== undefined && chat.owner !== owner) {
        quick = undefined;
        set({ ...EMPTY, open: state.open, turns: chat.turns });
      } else if (newest !== onServer) set({ turns: chat.turns, rating: null });
      owner = chat.owner;
      onServer = newest;
      if (chat.answering) void pickUp(now(), chat.answering.activity);
    } catch (error) {
      if (signal.aborted || asks !== before) return;
      const problem = problemOf(error);
      if (problem !== "signed_out" && problem !== "closed") return;
      owner = undefined;
      onServer = undefined;
      quick = undefined;
      set({ ...EMPTY, open: state.open });
      keep();
      // Say so before they type a question that can't be answered.
      if (state.open) fail(problem);
    } finally {
      checking = false;
    }
  }

  /** Brings back the quick answer that a full page load took away. */
  async function askAgain() {
    if (!quickAgain || !quick || state.problem || state.answering) return;
    quickAgain = false;
    await askInstant(quick, words.instant[quick]);
  }

  async function askInstant(topic: InstantTopic, label: string) {
    if (state.answering) return;
    begin(label, true);
    quick = topic;
    const { signal } = life;
    try {
      const response = await call("/instant", "POST", { topic });
      const answer = (await response.json()) as HelperAnswer;
      finish(label, "answered", answer, true);
    } catch (error) {
      if (!signal.aborted) fail(problemOf(error));
    }
  }

  return {
    get: () => state,
    getOnServer: () => EMPTY,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * A helper is on the page. After a full page load, the first one picks up
     * what was going on; when none is left for a while, the conversation goes
     * from this tab's memory, as the next person may not be the same one.
     */
    mount() {
      mounted += 1;
      clearTimeout(forgetting);
      if (mounted === 1) {
        stopWatching = onReturn(() => {
          const { open, turns, question, draft } = state;
          if (open || turns.length > 0 || question !== null || draft !== "")
            void check();
        });
      }
      if (!resumed) {
        resumed = true;
        const { answer, answerAt: at = 0, point, quick: last } = kept();
        const fresh = now() - at < CHAT_LIFE_MS;
        answerAt = at;
        if (fresh && last && Object.hasOwn(words.instant, last)) {
          quick = last;
          quickAgain = true;
        }
        // It was a full page load, so there is no page left to wait on.
        if (point && point.until > now())
          set({ point: { ...point, from: "" } });
        if (answer === "ready" && fresh) set({ ready: true });
        if (answer === "coming" && fresh) void pickUp(at);
        else keep();
      }
      return () => {
        mounted -= 1;
        if (mounted > 0) return;
        stopWatching();
        forgetting = setTimeout(() => {
          life.abort();
          life = new AbortController();
          resumed = false;
          quick = undefined;
          owner = undefined;
          onServer = undefined;
          // An answer still on its way is found again by whoever asked for it.
          const coming = state.answering !== null;
          state = EMPTY;
          if (!coming) keep();
        }, FORGET_MS);
      };
    },

    setOpen(open: boolean) {
      if (open === state.open) return;
      entering = open;
      set({ open, ...(open ? { ready: false } : { said: null }) });
      keep();
      if (open) void check().then(askAgain);
    },

    /** True once for each time it is opened, not when a page change redraws it. */
    enter() {
      const entered = entering;
      entering = false;
      return entered;
    },

    setDraft(draft: string) {
      set({ draft });
    },

    async ask(typed: string) {
      const message = typed.trim();
      if (state.answering || message === "") return;
      begin(message, false);
      if (message.length > MESSAGE_MAX_LENGTH) return fail("too_long", typed);
      const { signal } = life;
      let text = "";
      let cards: HelperCard[] = [];
      let busy = false;
      try {
        const question: HelperQuestion = { message, path: here().pathname };
        const response = await call("", "POST", question);
        await nowStoppable();
        for await (const event of readEvents(response.body!)) {
          switch (event.type) {
            case "activity":
              progress({ activity: event.activity });
              break;
            case "text":
              text += event.delta;
              progress({ text });
              break;
            case "card":
              cards = [...cards, event.card];
              progress({ cards });
              break;
            case "done":
              return finish(message, event.outcome, event.answer);
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        const problem = problemOf(error);
        busy = problem === "busy";
        if (!busy && problem !== "offline") return fail(problem, typed);
      }
      if (busy) {
        // The answer to the question before is still coming: show that one.
        set({ question: null, draft: typed, problem: "busy" });
      }
      // The connection dropped. The answer goes on without us.
      await nowStoppable();
      await follow();
    },

    askInstant,

    async stop() {
      if (!state.answering || state.answering.stopping) return;
      progress({ stopping: true });
      if (stoppable) await askToStop();
    },

    async clear() {
      const { signal } = life;
      try {
        await call("", "DELETE");
        // A reading sent before this still has the old words: drop it.
        asks += 1;
        onServer = undefined;
        quick = undefined;
        set({ ...EMPTY, open: state.open });
      } catch (error) {
        if (!signal.aborted) fail(problemOf(error));
      }
      keep();
    },

    /** Thanks them at once: a lost vote isn't worth a message. */
    async rate(helpful: boolean) {
      set({ rating: "thanks", said: { text: words.panel.thanks } });
      await call("/feedback", "POST", { helpful }).catch(() => {});
    },

    pointAt(target: GuideTargetId, href: string) {
      const { pathname, search } = here();
      set({
        open: false,
        said: null,
        point: {
          target,
          href,
          from: pathname + search,
          until: now() + ARRIVE_MS,
        },
      });
      keep();
    },

    endPoint() {
      set({ point: null });
      keep();
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;

/** This tab's conversation. */
export const chatStore = createChatStore();
