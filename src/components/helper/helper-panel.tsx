"use client";

import { clsx } from "clsx";
import { RotateCcw, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { EMERGENCY_CARDS } from "../../content/help/emergency";
import { INSTANT_TOPICS } from "../../lib/helper/protocol";
import { ROUTES } from "../../lib/routes";
import { TextAreaField } from "../form/text-area-field";
import { buttonStyles } from "../site/button-styles";
import { inlineLink } from "../site/link-styles";
import styles from "./helper.module.css";
import { SiteLink } from "../site/site-link";
import { type ChatProblem, chatStore, type ChatState } from "./chat-store";
import {
  dangersOf,
  type Exchange,
  ExchangeView,
  exchangesOf,
  Rating,
  useKeepFocus,
  Working,
} from "./conversation";
import { useGiveWay } from "./use-give-way";
import { fill, words } from "./words";

const HELP_PATH = "/help";
/** What she is, what she keeps and who sees it. */
const ABOUT_PATH = `${ROUTES.privacy.path}#helper`;
/** The panel is a sheet over the page below this width (Tailwind's sm). */
const PHONE = "(max-width: 39.99rem)";

/** Another way forward for each problem. */
const WAYS_ON: Record<ChatProblem, readonly { href: string; label: string }[]> =
  (() => {
    const help = { href: HELP_PATH, label: words.helpPage };
    const contact = { href: ROUTES.contact.path, label: words.contactPage };
    const signIn = { href: ROUTES.signIn.path, label: words.signIn };
    return {
      signed_out: [signIn, help],
      closed: [help, contact],
      invalid: [help],
      too_long: [help],
      busy: [help],
      too_many: [help],
      crowded: [help],
      person_limit: [help, contact],
      day_limit: [help, contact],
      month_limit: [help, contact],
      unavailable: [help, contact],
      offline: [help],
    };
  })();

/** Keeps the panel above a phone's keyboard. */
function useKeyboardRoom(dialog: { current: HTMLElement | null }) {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    function fit() {
      if (!view || !dialog.current) return;
      const covered = window.innerHeight - view.height - view.offsetTop;
      // Pinch zoom shrinks it too, and then the panel shouldn't move.
      const keyboard = view.scale > 1 ? 0 : Math.max(0, Math.round(covered));
      dialog.current.style.setProperty("--keyboard", `${keyboard}px`);
    }
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [dialog]);
}

const closePanel = () => chatStore.setOpen(false);

/** The helper's panel. Beside the page, never over all of it. */
export default function HelperPanel({
  chat,
  bird,
  onClose,
}: {
  chat: ChatState;
  bird: ReactNode;
  /** Closes it and goes back to the sign. */
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLLIElement>(null);
  const { turns, question, answering, problem, rating } = chat;

  const exchanges = exchangesOf(turns);
  if (question !== null)
    exchanges.push({
      question,
      text: answering?.text ?? "",
      cards: answering?.cards ?? [],
    } satisfies Exchange);
  const started = exchanges.length > 0;

  useLayoutEffect(() => {
    const panel = dialog.current;
    const before = document.activeElement;
    panel?.show();
    // The panel itself, so a phone's keyboard stays down.
    if (chatStore.enter()) panel?.focus();
    else if (before instanceof HTMLElement && before !== document.body)
      before.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    // Next hides old pages without removing them, and a dialog left open
    // there would still count as open.
    return () => panel?.close();
  }, []);

  // A new question goes to the top, as far as there is room, and its answer
  // grows below it. Once they scroll themselves, it stays where they are.
  const count = exchanges.length;
  const since = answering?.since;
  const placed = useRef<number | null>(null);
  useLayoutEffect(() => {
    placed.current = null;
  }, [count, since]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !latest.current) return;
    if (placed.current !== null && Math.abs(box.scrollTop - placed.current) > 2)
      return;
    box.scrollTop = latest.current.offsetTop - box.offsetTop - 12;
    placed.current = box.scrollTop;
  });

  useKeyboardRoom(dialog);
  useGiveWay(dialog, closePanel);

  // Quick answers come at once.
  const working =
    answering && !answering.instant ? (
      <Working answering={answering} bird={bird} />
    ) : null;

  function onFollow() {
    if (window.matchMedia(PHONE).matches) chatStore.setOpen(false);
  }

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
      className={clsx(
        "fixed inset-x-0 z-50 top-auto bottom-(--keyboard,0px) m-0 max-h-[min(85dvh,calc(100dvh-var(--keyboard,0px)-1rem))] w-full max-w-none flex-col overflow-hidden rounded-t-3xl border-2 border-border-strong bg-background p-0 text-ink shadow-warm outline-none open:flex",
        "sm:inset-x-auto sm:start-4 sm:bottom-[calc(1rem+var(--keyboard,0px))] sm:max-h-[min(44rem,calc(100dvh-2rem-var(--keyboard,0px)))] sm:w-[min(27rem,calc(100vw-2rem))] sm:rounded-3xl"
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b-2 border-border bg-surface ps-3 pe-1">
        <span className={styles.aside}>{bird}</span>
        <h2
          id={`${id}-title`}
          className="font-hand text-h4 leading-tight whitespace-nowrap"
        >
          {words.panel.title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className={clsx(
            buttonStyles({ variant: "quiet" }),
            "ms-auto px-2! whitespace-nowrap"
          )}
        >
          <X aria-hidden="true" />
          {words.close}
        </button>
      </div>
      <DangerAlert
        exchange={question !== null || chat.said ? exchanges.at(-1) : undefined}
        count={count}
      />
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {started ? (
          <ol className="space-y-6">
            {exchanges.map((exchange, index) => {
              const last = index === count - 1;
              return (
                <li key={index} ref={last ? latest : undefined}>
                  <ExchangeView exchange={exchange} onFollow={onFollow}>
                    {last ? working : null}
                    {last && rating === "ask" ? <Rating /> : null}
                    {last && rating === "thanks" ? (
                      <p className="mt-4 text-ink-muted">
                        {words.panel.thanks}
                      </p>
                    ) : null}
                  </ExchangeView>
                </li>
              );
            })}
          </ol>
        ) : (
          <>
            <p className="text-lead">{words.panel.hello}</p>
            {working}
          </>
        )}
        {problem ? <Problem problem={problem} /> : null}
        {started || working ? null : <QuickQuestions className="mt-4" />}
        <Ask
          id={id}
          chat={chat}
          first={!started}
          onAsked={() => {
            // A phone's keyboard would hide the answer.
            if (window.matchMedia("(pointer: coarse)").matches)
              dialog.current?.focus({ preventScroll: true });
          }}
        />
        {started && !working ? (
          <>
            <QuickQuestions className="mt-6" />
            <Restart />
          </>
        ) : null}
      </div>
    </dialog>
  );
}

/** Tells people who can't see it that a card with numbers to call is there. */
function DangerAlert({
  exchange,
  count,
}: {
  exchange: Exchange | undefined;
  count: number;
}) {
  const [topic] = exchange ? dangersOf(exchange) : [];
  const card = topic ? EMERGENCY_CARDS[topic] : null;
  return (
    <p role="alert" className="sr-only">
      {card ? (
        <span key={count}>
          {fill(words.card.alert, {
            title: card.title,
            numbers: card.lines.map(({ number }) => number).join(", "),
          })}
        </span>
      ) : null}
    </p>
  );
}

function Problem({ problem }: { problem: ChatProblem }) {
  return (
    <div className="mt-4 rounded-2xl border-2 border-warning-border bg-warning-bg p-4">
      <p>{words.error[problem]}</p>
      <ul className="mt-1 flex flex-wrap gap-x-5">
        {WAYS_ON[problem].map(({ href, label }) => (
          <li key={href}>
            <SiteLink href={href} className={inlineLink}>
              {label}
            </SiteLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Restart() {
  const part = useRef<HTMLDivElement>(null);
  useKeepFocus(part);
  return (
    <div
      ref={part}
      className="mt-6 flex flex-wrap items-center gap-x-3 border-t-2 border-border pt-3"
    >
      <button
        type="button"
        onClick={() => void chatStore.clear()}
        className={buttonStyles({ variant: "quiet" })}
      >
        <RotateCcw aria-hidden="true" />
        {words.panel.restart}
      </button>
      <p className="text-sm text-ink-muted">{words.panel.restartHint}</p>
    </div>
  );
}

function QuickQuestions({ className }: { className?: string }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={className}>
      <h3 id={titleId} className="text-body font-semibold">
        {words.panel.quick}
      </h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {INSTANT_TOPICS.map((topic) => (
          <li key={topic} className="max-w-full">
            <button
              type="button"
              onClick={() =>
                void chatStore.askInstant(topic, words.instant[topic])
              }
              className={clsx(
                buttonStyles({ variant: "secondary" }),
                "text-start"
              )}
            >
              {words.instant[topic]}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Ask({
  id,
  chat,
  first,
  onAsked,
}: {
  id: string;
  chat: ChatState;
  /** Nothing has been asked yet: say what the helper is. */
  first: boolean;
  onAsked: () => void;
}) {
  const [empty, setEmpty] = useState(false);
  const busy = chat.answering !== null;

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    if (chat.draft.trim() === "") return setEmpty(true);
    setEmpty(false);
    void chatStore.ask(chat.draft);
    onAsked();
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter also ends a word on Hindi keyboards; Safari tells only by 229.
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return;
    event.preventDefault();
    send();
  }

  return (
    <form onSubmit={send} className="mt-5">
      <TextAreaField
        id={`${id}-question`}
        name="question"
        rows={3}
        label={first ? words.panel.box : words.panel.boxAgain}
        hint={first ? words.panel.notice : undefined}
        error={empty ? words.panel.boxEmpty : undefined}
        value={chat.draft}
        enterKeyHint="send"
        onChange={(event) => {
          setEmpty(false);
          chatStore.setDraft(event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
        <button
          type="submit"
          aria-disabled={busy}
          className={clsx(buttonStyles(), busy && "opacity-60")}
        >
          {words.panel.send}
        </button>
        {first ? (
          <SiteLink href={ABOUT_PATH} className={inlineLink}>
            {words.panel.noticeLink}
          </SiteLink>
        ) : null}
      </div>
    </form>
  );
}
