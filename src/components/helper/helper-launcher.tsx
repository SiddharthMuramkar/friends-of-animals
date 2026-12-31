"use client";

import { clsx } from "clsx";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import { ROUTES } from "../../lib/routes";
import { chatStore } from "./chat-store";
import styles from "./helper.module.css";
import { helperStaysAway } from "./paths";
import { useChunk } from "./use-chunk";
import { words } from "./words";

const signLook = clsx(
  styles.sign,
  "flex min-h-12 flex-wrap items-center gap-1 rounded-xl border-2 border-border-strong bg-surface py-0.5 ps-1 pe-4 text-ink shadow-warm transition-[background-color,border-color,scale] duration-150 select-none hover:border-ink hover:bg-surface-muted active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.97]"
);

const loadPanel = () => import("./helper-panel");
const loadPointer = () => import("./helper-pointer");

/**
 * The helper's sign, bottom left. It opens only when pressed. The empty
 * strip it adds at the end of the page keeps it off the last lines there.
 */
export default function HelperLauncher({ bird }: { bird: ReactNode }) {
  const chat = useSyncExternalStore(
    chatStore.subscribe,
    chatStore.get,
    chatStore.getOnServer
  );
  const live = useSyncExternalStore(
    chatStore.subscribe,
    () => true,
    () => false
  );
  const sign = useRef<HTMLButtonElement>(null);
  const away = helperStaysAway(usePathname());
  const panel = useChunk(loadPanel, chat.open);
  const pointer = useChunk(loadPointer, chat.point !== null);
  useEffect(() => chatStore.mount(), []);
  useEffect(() => {
    if (away) chatStore.setOpen(false);
  }, [away]);
  if (away) return null;

  // The sign is hidden behind the panel and the pointer until this is drawn.
  function close() {
    flushSync(() => chatStore.setOpen(false));
    sign.current?.focus();
  }
  function endPoint() {
    flushSync(() => chatStore.endPoint());
    sign.current?.focus();
  }

  const news = chat.problem ? words.notReady : words.ready;
  const face = (
    <>
      <span className="-mt-3 block w-12 shrink-0">{bird}</span>
      <span className="font-hand text-h4 leading-none">{words.open}</span>
      {chat.ready ? (
        <span className="ms-1 rounded-full bg-accent-marigold px-2.5 py-1 text-sm font-bold text-accent-marigold-fg">
          {news}
        </span>
      ) : null}
    </>
  );
  return (
    <aside aria-label={words.label} className={styles.strip}>
      {live ? (
        <button
          ref={sign}
          type="button"
          aria-expanded={chat.open}
          onClick={() => chatStore.setOpen(true)}
          className={clsx(
            signLook,
            ((chat.open && panel.Part) || chat.point) && "invisible"
          )}
        >
          {face}
        </button>
      ) : (
        // Pressed while a slow phone is still loading, it isn't dead.
        <a href={ROUTES.help.path} className={signLook}>
          {face}
        </a>
      )}
      {chat.open && panel.failed ? (
        <p
          role="alert"
          className="fixed start-4 bottom-20 z-30 max-w-xs rounded-xl border-2 border-danger-border bg-danger-bg p-3 text-ink"
        >
          {words.openFailed}
        </p>
      ) : null}
      {chat.open || chat.answering || chat.ready ? (
        <Announcer chat={chat} />
      ) : null}
      {chat.open && panel.Part ? (
        <panel.Part chat={chat} bird={bird} onClose={close} />
      ) : null}
      {chat.point && pointer.Part ? (
        <pointer.Part
          key={chat.point.target + chat.point.href}
          point={chat.point}
          bird={bird}
          onLost={endPoint}
        />
      ) : null}
    </aside>
  );
}

/**
 * Reads out what happens, politely: each new thing the helper does and then
 * the whole answer, but never the words as they arrive one by one.
 */
function Announcer({ chat }: { chat: ReturnType<typeof chatStore.get> }) {
  let line: { text: string; lang?: string } | null = null;
  if (chat.open && chat.answering && !chat.answering.instant)
    line = {
      text: chat.answering.reconnecting
        ? words.working.reconnecting
        : words.activity[chat.answering.activity],
    };
  else if (chat.open || chat.problem) line = chat.said;
  else if (chat.ready) line = { text: words.working.ready };
  return (
    <output lang={line?.lang} className="sr-only">
      {line?.text}
    </output>
  );
}
