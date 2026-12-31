"use client";

import { clsx } from "clsx";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";

import { buttonStyles } from "../site/button-styles";
import { chatStore, type Pointing } from "./chat-store";
import {
  findTarget,
  isRendered,
  type Opened,
  openTowards,
} from "./find-target";
import styles from "./helper.module.css";
import { arrowPath, type Box, ringPath } from "./ink";
import { useGiveWay } from "./use-give-way";
import { targetWords, words } from "./words";

const LOOK_EVERY_MS = 200;
/** How long to look for the control once its page is here. */
const FIND_MS = 8_000;
/** How long a page may take to redraw the control before we let go. */
const GONE_MS = 1_500;
/** Pixels between a control and the words about it, for the ring. */
const ROOM = 40;

type Found = { el: HTMLElement; several: boolean };

const endPointing = () => chatStore.endPoint();

/**
 * Whether the page has changed to the one asked for, or to another. The
 * address changes first: `shown` is the page React has drawn.
 */
function arrived({ href, from }: Pointing, shown: string | null): boolean {
  const { pathname, search, origin } = window.location;
  if (shown !== pathname) return false;
  return (
    pathname + search !== from || new URL(href, origin).pathname === pathname
  );
}

/**
 * Finds the control a "Show me" card names and stays on it until the person
 * uses it, presses Escape or goes elsewhere. It never presses anything the
 * person should press: it only opens what hides the control.
 */
function useTarget(point: Pointing): Found | "looking" | "missing" {
  const [found, setFound] = useState<Found | "looking" | "missing">("looking");
  const pathname = usePathname();
  const shown = useRef(pathname);
  useEffect(() => {
    shown.current = pathname;
  }, [pathname]);
  useEffect(() => {
    const opened: Opened = new Map();
    const { hash } = new URL(point.href, window.location.origin);
    /** The page the control is on, once it is found. */
    let page: string | null = null;
    let lookUntil: number | null = null;
    let seenAt = 0;
    let current: Found | null = null;

    function look() {
      const now = Date.now();
      if (page !== null && window.location.pathname !== page)
        return chatStore.endPoint();
      if (lookUntil === null) {
        if (arrived(point, shown.current)) lookUntil = now + FIND_MS;
        else if (now > point.until) return done();
        else return;
      }
      const next = findTarget(point.target, hash);
      if (next) {
        seenAt = now;
        page = window.location.pathname;
        if (next.el !== current?.el || next.several !== current.several) {
          current = next;
          setFound(next);
        }
      } else if (page !== null) {
        // It was there and went: they closed the menu, or it did its work.
        if (now - seenAt > GONE_MS) chatStore.endPoint();
      } else if (openTowards(point.target, opened)) {
        lookUntil = Math.max(lookUntil, now + 1_000);
      } else if (now > lookUntil) done();
    }
    function done() {
      clearInterval(timer);
      setFound("missing");
    }
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [point]);
  return found;
}

/** Points at a control, and says what to do with it in one line. */
export default function HelperPointer({
  point,
  bird,
  onLost,
}: {
  point: Pointing;
  bird: ReactNode;
  /** It ends with the focus on it and no control to give it to. */
  onLost: () => void;
}) {
  const found = useTarget(point);
  const el = typeof found === "object" ? found.el : null;
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // In the middle, or higher if the words below would cover it there.
    const below = (window.innerHeight - el.offsetHeight) / 2;
    el.scrollIntoView({
      block:
        below > (bar.current?.offsetHeight ?? 0) + ROOM ? "center" : "start",
      inline: "nearest",
      behavior: still ? "auto" : "smooth",
    });
    el.focus({ preventScroll: true });
    // Typing in a box is using it; pressing it only puts the cursor there.
    const used = el instanceof HTMLInputElement ? "input" : "click";
    const end = () => chatStore.endPoint();
    el.addEventListener(used, end);
    return () => el.removeEventListener(used, end);
  }, [el]);

  useEffect(() => {
    if (found === "missing") bar.current?.focus({ preventScroll: true });
  }, [found]);

  const end = useCallback(() => {
    if (!bar.current?.contains(document.activeElement))
      return chatStore.endPoint();
    if (!isRendered(el)) return onLost();
    el?.focus({ preventScroll: true });
    chatStore.endPoint();
  }, [el, onLost]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") end();
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [end]);

  useGiveWay(bar, endPointing, el);

  let line = words.point.going;
  if (found === "missing")
    line = `${words.point.missing} ${targetWords("directions", point.target)}`;
  else if (found !== "looking")
    line = [
      targetWords("targets", point.target),
      found.several ? words.point.several : "",
    ].join(" ");

  // An open menu is in the top layer: only what is inside it shows above it.
  const layer = el?.closest("dialog[open]") ?? document.body;
  return createPortal(
    <>
      {el ? <Ink el={el} /> : null}
      <Coach ref={bar} el={el} line={line} bird={bird} onDone={end} />
    </>,
    layer
  );
}

/** Calls `draw` whenever `el` may have moved. */
function useFollow(el: HTMLElement | null, draw: () => void) {
  useLayoutEffect(() => {
    if (!el) return;
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    draw();
    window.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    // Pictures load and sections open without either.
    const timer = setInterval(soon, 250);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon, { capture: true });
      window.removeEventListener("resize", soon);
      clearInterval(timer);
    };
  }, [el, draw]);
}

function Ink({ el }: { el: HTMLElement }) {
  const svg = useRef<SVGSVGElement>(null);
  const [shape, setShape] = useState<{ box: Box; width: number } | null>(null);
  const draw = useCallback(() => {
    if (!svg.current) return;
    // The layer isn't always the screen: some menus hold their own.
    const layer = svg.current.getBoundingClientRect();
    const { left, top, width, height } = el.getBoundingClientRect();
    const box = { x: left - layer.left, y: top - layer.top, width, height };
    setShape((old) =>
      old?.width === layer.width &&
      old.box.x === box.x &&
      old.box.y === box.y &&
      old.box.width === width &&
      old.box.height === height
        ? old
        : { box, width: layer.width }
    );
  }, [el]);
  useFollow(el, draw);
  const lines = shape
    ? [ringPath(shape.box), arrowPath(shape.box, shape.width)]
    : [];
  return (
    <svg
      ref={svg}
      aria-hidden="true"
      data-helper-ink
      className="pointer-events-none fixed inset-0 z-[60] size-full overflow-visible print:hidden"
    >
      {["paper", "ink"].map((pen) =>
        lines.map((d, index) => (
          <path
            key={pen + String(index)}
            d={d}
            pathLength={1}
            className={styles[pen]}
          />
        ))
      )}
    </svg>
  );
}

/** The panel, folded to one line, at the end of the screen away from `el`. */
function Coach({
  ref,
  el,
  line,
  bird,
  onDone,
}: {
  ref: { current: HTMLElement | null };
  el: HTMLElement | null;
  line: string;
  bird: ReactNode;
  onDone: () => void;
}) {
  const [atTop, setAtTop] = useState(false);
  const place = useCallback(() => {
    const bar = ref.current;
    if (!el || !bar) return;
    const { top, bottom } = el.getBoundingClientRect();
    const needs = bar.offsetHeight + ROOM;
    setAtTop(bottom > window.innerHeight - needs && top > needs);
  }, [el, ref]);
  useFollow(el, place);

  // Said once the focus has moved, or the control's own name would cut it off.
  const [said, setSaid] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSaid(line), 400);
    return () => clearTimeout(timer);
  }, [line]);

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={words.label}
      className={clsx(
        "fixed inset-x-2 z-[60] flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border-2 border-border-strong bg-surface p-2 text-ink shadow-warm outline-none sm:end-auto sm:start-4 sm:max-w-xl max-h-[50dvh] overflow-y-auto print:hidden",
        atTop ? "top-2" : "bottom-2"
      )}
    >
      <span className={styles.aside}>{bird}</span>
      <p className="min-w-0 flex-1 basis-40 leading-snug font-semibold wrap-anywhere">
        {line}
      </p>
      <output className="sr-only">{said}</output>
      <div className="ms-auto flex flex-wrap justify-end gap-1">
        <button
          type="button"
          onClick={() => {
            chatStore.endPoint();
            chatStore.setOpen(true);
          }}
          className={clsx(buttonStyles({ variant: "quiet" }), "px-3!")}
        >
          {words.point.back}
        </button>
        <button
          type="button"
          onClick={onDone}
          className={clsx(buttonStyles({ variant: "secondary" }), "px-4!")}
        >
          {words.point.done}
        </button>
      </div>
    </section>
  );
}
