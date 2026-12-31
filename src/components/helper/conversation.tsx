import { clsx } from "clsx";
import {
  BookOpen,
  Ear,
  Globe,
  type LucideIcon,
  PawPrint,
  PencilLine,
  Square,
  ThumbsDown,
  ThumbsUp,
  UserRound,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { EMERGENCY_CARDS, matchEmergency } from "../../content/help/emergency";
import type {
  EmergencyTopic,
  HelperActivity,
  HelperCard,
  HelperOutcome,
  HelperTurn,
} from "../../lib/helper/protocol";
import { buttonStyles } from "../site/button-styles";
import { ReadAloud } from "../site/read-aloud";
import { AnswerLinks, EmergencyNotice } from "./answer-cards";
import { type Answering, chatStore } from "./chat-store";
import styles from "./helper.module.css";
import { fill, readAloudWords, words } from "./words";

/** One question and what came back, if anything has yet. */
export type Exchange = {
  question: string | null;
  text: string;
  lang?: string;
  cards: readonly HelperCard[];
  outcome?: HelperOutcome;
};

/** Pairs each question with its answer. */
export function exchangesOf(turns: readonly HelperTurn[]): Exchange[] {
  const exchanges: Exchange[] = [];
  for (const turn of turns) {
    const last = exchanges.at(-1);
    if (turn.role === "person")
      exchanges.push({ question: turn.text, text: "", cards: [] });
    else {
      const answer = { ...turn.answer, outcome: turn.outcome };
      if (last && last.outcome === undefined) Object.assign(last, answer);
      else exchanges.push({ question: null, ...answer });
    }
  }
  return exchanges;
}

/**
 * The dangers an exchange speaks of, the person's own words first: they need
 * no server, so the card is there at once and when the question fails.
 */
export function dangersOf(
  { question, cards }: Pick<Exchange, "question" | "cards">,
  match = matchEmergency
): EmergencyTopic[] {
  const typed = question === null ? null : match(question);
  return [
    ...new Set([
      ...(typed ? [typed] : []),
      ...cards.flatMap((card) => (card.kind === "emergency" ? card.topic : [])),
    ]),
  ];
}

const paragraphs = (text: string) =>
  text.split(/\n\s*\n/).filter((part) => part.trim() !== "");

/** Why an answer isn't all there. An empty one brings its own words. */
function outcomeNote(outcome: HelperOutcome | undefined, text: string) {
  if (outcome === "partial" || outcome === "stopped")
    return words.outcome[outcome];
  if ((outcome === "failed" || outcome === "empty") && text.trim() === "")
    return words.outcome[outcome];
  return null;
}

export function ExchangeView({
  exchange,
  onFollow,
  children,
}: {
  exchange: Exchange;
  onFollow: () => void;
  /** What comes after the answer: its state, or a question about it. */
  children?: ReactNode;
}) {
  const { question, text, lang, cards, outcome } = exchange;
  const readId = useId();
  const note = outcomeNote(outcome, text);
  const hasText = text.trim() !== "";
  const dangers = dangersOf(exchange).filter(
    (topic) => EMERGENCY_CARDS[topic].title
  );
  return (
    <>
      {question === null ? null : (
        <div className="border-s-4 border-border ps-3 text-ink-muted">
          <h3 className="text-sm font-bold">{words.panel.you}</h3>
          <p dir="auto" className="whitespace-pre-line wrap-anywhere">
            {question}
          </p>
        </div>
      )}
      <div id={readId}>
        {dangers.map((topic) => (
          <div key={topic} className="mt-4">
            <EmergencyNotice card={EMERGENCY_CARDS[topic]} />
          </div>
        ))}
        {hasText || note ? (
          <div className="mt-4">
            <h3 className="sr-only" data-noread>
              {words.panel.answer}
            </h3>
            <div lang={lang} className="space-y-3 text-lead">
              {paragraphs(text).map((part, index) => (
                <p
                  key={index}
                  dir="auto"
                  className="whitespace-pre-line wrap-anywhere"
                >
                  {part}
                </p>
              ))}
            </div>
            {note ? <p className="mt-3 text-ink-muted">{note}</p> : null}
          </div>
        ) : null}
      </div>
      {dangers.length > 0 || (outcome !== undefined && hasText) ? (
        <div className="mt-3">
          <ReadAloud
            targetId={readId}
            locale={lang ?? "en-IN"}
            labels={readAloudWords}
          />
        </div>
      ) : null}
      <AnswerLinks cards={cards} onFollow={onFollow} />
      {children}
    </>
  );
}

/**
 * When a part with the focus goes away, as Stop does once it has stopped,
 * the focus stays in the panel.
 */
export function useKeepFocus(part: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = part.current;
    return () => {
      if (el?.contains(document.activeElement))
        el.closest("dialog")?.focus({ preventScroll: true });
    };
  }, [part]);
}

const ACTIVITY_ICON: Record<HelperActivity, LucideIcon> = {
  thinking: Ear,
  checking_account: UserRound,
  reading_site: BookOpen,
  finding_help: PawPrint,
  searching_web: Globe,
  writing: PencilLine,
};

/** Quick answers need no clock. */
const CLOCK_AFTER_S = 8;

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  // The clock may have been changed since.
  const seconds = Math.max(0, Math.floor((now - since) / 1_000));
  if (seconds < CLOCK_AFTER_S) return null;
  return (
    <p className="text-sm text-ink-muted">
      {seconds < 60
        ? fill(words.working.seconds, { seconds })
        : fill(words.working.minutes, {
            minutes: Math.floor(seconds / 60),
            seconds: seconds % 60,
          })}
    </p>
  );
}

/** What the helper is doing now, for how long, and how to stop it. */
export function Working({
  answering,
  bird,
}: {
  answering: Answering;
  bird: ReactNode;
}) {
  const { activity, since, stopping, reconnecting } = answering;
  const Icon = ACTIVITY_ICON[activity];
  const part = useRef<HTMLDivElement>(null);
  useKeepFocus(part);
  return (
    <div
      ref={part}
      className="mt-4 rounded-2xl border-2 border-dashed border-border-strong bg-surface p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          data-pose={activity}
          className={clsx(styles.bird, "block w-16 shrink-0")}
        >
          {bird}
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <p className="flex items-center gap-2 font-hand text-lead leading-snug">
            <Icon aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              {words.activity[activity]}
            </span>
          </p>
          <Elapsed since={since} />
        </div>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        {reconnecting ? words.working.reconnecting : words.working.keepUsing}
      </p>
      <button
        type="button"
        aria-disabled={stopping}
        onClick={() => void chatStore.stop()}
        className={clsx(buttonStyles({ variant: "secondary" }), "mt-3")}
      >
        <Square aria-hidden="true" />
        {stopping ? words.working.stopping : words.working.stop}
      </button>
    </div>
  );
}

export function Rating() {
  const titleId = useId();
  const part = useRef<HTMLDivElement>(null);
  useKeepFocus(part);
  return (
    <div ref={part} className="mt-4 flex flex-wrap items-center gap-2">
      <p id={titleId} className="me-1 text-ink-muted">
        {words.panel.helpful}
      </p>
      {(
        [
          [true, words.panel.yes, ThumbsUp],
          [false, words.panel.no, ThumbsDown],
        ] as const
      ).map(([helpful, label, Icon]) => (
        <button
          key={label}
          type="button"
          aria-describedby={titleId}
          onClick={() => void chatStore.rate(helpful)}
          className={buttonStyles({ variant: "secondary" })}
        >
          <Icon aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}
