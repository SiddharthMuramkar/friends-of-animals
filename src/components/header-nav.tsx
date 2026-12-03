"use client";

import { ChevronDown, Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { buttonStyles } from "@/components/site/button-styles";
import { clsx } from "clsx";

import styles from "./header-nav.module.css";
import { isCurrent, NavLink } from "./nav-link";
import { ThemeSwitch } from "./theme-toggle";

type Item = { href: string; label: string };
export type NavigationGroup = { id: string; label: string; items: Item[] };

/** One current destination even when a group contains nested paths. */
export function currentDestination(
  items: readonly Item[],
  pathname: string | null
): string | undefined {
  return items
    .filter((item) => isCurrent(item.href, pathname))
    .toSorted((a, b) => b.href.length - a.href.length)[0]?.href;
}

const DESKTOP_TRIGGER =
  "inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 font-semibold text-ink-muted hover:bg-surface-muted hover:text-ink aria-expanded:bg-surface-muted data-[active=true]:text-link data-[active=true]:underline data-[active=true]:decoration-2 data-[active=true]:underline-offset-6";
const MENU_LINK =
  "relative flex min-h-11 w-full rounded-xl px-3 font-semibold wrap-anywhere hover:bg-surface-muted aria-[current=page]:bg-section-blue aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-2 aria-[current=page]:before:start-0 aria-[current=page]:before:w-1 aria-[current=page]:before:rounded-full aria-[current=page]:before:bg-section-blue-heading";

function GroupLinks({
  group,
  pathname,
  close,
}: {
  group: NavigationGroup;
  pathname: string | null;
  close?: () => void;
}) {
  const active = currentDestination(group.items, pathname);
  return group.items.map((item) => (
    <li key={item.href}>
      <NavLink
        href={item.href}
        pathname={pathname}
        aria-current={active === item.href ? "page" : undefined}
        onNavigate={item.href === pathname ? close : undefined}
        className={MENU_LINK}
      >
        {item.label}
      </NavLink>
    </li>
  ));
}

/** Desktop disclosure navigation: ordinary links, not an ARIA application
 * menu. Buttons reveal their lists for keyboard, touch and mouse alike.
 * The absolutely positioned list and native button work on Safari 16 too.
 */
export function DesktopNavView({
  groups,
  label,
  pathname,
}: {
  groups: NavigationGroup[];
  label: string;
  pathname: string | null;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [shownAt, setShownAt] = useState(pathname);
  const nav = useRef<HTMLElement>(null);
  const prefix = useId();
  const close = useCallback(() => setOpen(null), []);

  // A new route closes the open disclosure; learning the first URL does not,
  // so a disclosure opened before then stays open.
  if (shownAt !== pathname) {
    setShownAt(pathname);
    if (shownAt !== null) setOpen(null);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !nav.current?.contains(event.target)
      ) {
        close();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  return (
    <nav
      ref={nav}
      aria-label={label}
      data-desktop-nav
      className="hidden lg:block"
    >
      <ul className="flex items-center gap-0.5">
        {groups.map((group) => {
          const panel = `${prefix}-${group.id}`;
          return (
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- delegate focus and Escape from the contained interactive links and button
            <li
              key={group.id}
              className="relative"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setOpen((current) => (current === group.id ? null : current));
                }
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || open !== group.id) return;
                event.preventDefault();
                event.currentTarget.querySelector("button")?.focus();
                close();
              }}
            >
              <button
                type="button"
                aria-expanded={open === group.id}
                aria-controls={panel}
                data-active={!!currentDestination(group.items, pathname)}
                onClick={() =>
                  setOpen((current) => (current === group.id ? null : group.id))
                }
                className={DESKTOP_TRIGGER}
              >
                {group.label}
                <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
              </button>
              <ul
                id={panel}
                hidden={open !== group.id}
                className="absolute start-0 top-full z-10 mt-2 min-w-56 rounded-2xl border border-border bg-surface p-2 shadow-warm"
              >
                <GroupLinks group={group} pathname={pathname} close={close} />
              </ul>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Report the URL from inside a Suspense boundary: `usePathname` suspends
 * while the URL is unknown (a prerendered shell, a fallback param). */
function PathnameReporter({
  onPathname,
}: {
  onPathname: (pathname: string) => void;
}) {
  const pathname = usePathname();
  useEffect(() => onPathname(pathname), [pathname, onPathname]);
  return null;
}

/** The disclosures never wait for the URL: they are part of the static
 * shell and hydrate with it. Were they inside a Suspense boundary, its
 * fallback copy would show until React revealed the streamed one, and a
 * key press or focus in between would be lost with the replaced button.
 * Only the current-page marks arrive with the URL, on the same elements. */
export function DesktopNav(props: {
  groups: NavigationGroup[];
  label: string;
}) {
  const [pathname, setPathname] = useState<string | null>(null);
  return (
    <>
      <DesktopNavView {...props} pathname={pathname} />
      <Suspense fallback={null}>
        <PathnameReporter onPathname={setPathname} />
      </Suspense>
    </>
  );
}

type MenuLabels = {
  menu: string;
  title: string;
  close: string;
  nav: string;
  donate: string;
  theme: string;
};

const MENU_ID = "mobile-menu";
const DESKTOP_MEDIA = "(min-width: 64rem)";

type MenuLinksProps = {
  groups: NavigationGroup[];
  donateHref: string;
  pathname: string | null;
  close: () => void;
};

export function MenuLinksView({ groups, pathname, close }: MenuLinksProps) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {groups.map((group) => (
        <li key={group.id} className="py-3 first:pt-0 last:pb-0">
          <p className="px-3 pb-1 text-sm font-bold tracking-wide text-ink-muted">
            {group.label}
          </p>
          <ul className="flex flex-col gap-0.5">
            <GroupLinks group={group} pathname={pathname} close={close} />
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** Close after the new route appears, including Back and Forward. */
function MenuLinks(props: Omit<MenuLinksProps, "pathname">) {
  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  const { close } = props;
  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    close();
  }, [pathname, close]);
  return <MenuLinksView {...props} pathname={pathname} />;
}

function DonateLinkView({
  donateHref,
  pathname,
  close,
  children,
}: Omit<MenuLinksProps, "groups"> & { children: ReactNode }) {
  return (
    <NavLink
      href={donateHref}
      pathname={pathname}
      onNavigate={donateHref === pathname ? close : undefined}
      className={clsx(buttonStyles({ size: "lg" }), "w-full")}
    >
      {children}
    </NavLink>
  );
}

function DonateLink(
  props: Omit<MenuLinksProps, "groups" | "pathname"> & { children: ReactNode }
) {
  return <DonateLinkView {...props} pathname={usePathname()} />;
}

/** Keep the native dialog and invoker outside every Suspense boundary: a
 * tap made before hydration is never dismissed by a streaming replacement.
 * Links alone read the pathname under Suspense. */
export function MobileMenu({
  groups,
  labels,
  donateHref,
}: {
  groups: NavigationGroup[];
  labels: MenuLabels;
  donateHref: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useCallback(() => dialog.current?.close(), []);
  const links = { groups, donateHref, close };

  useEffect(() => {
    const mountedDialog = dialog.current;
    const desktop = window.matchMedia(DESKTOP_MEDIA);
    const closeOnDesktop = () => {
      const menu = dialog.current;
      if (!desktop.matches || !menu?.open) return;
      menu.close();
      const nav = menu.closest("header")?.querySelector("[data-desktop-nav]");
      const control =
        nav?.querySelector<HTMLButtonElement>('button[data-active="true"]') ??
        nav?.querySelector<HTMLButtonElement>("button");
      control?.focus({ preventScroll: true });
    };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      // Next can hide a previous route group without removing its DOM. A
      // hidden native modal still makes the current document inert. Wait
      // for the display change, but keep a visible pre-hydration menu open
      // across development Strict Mode effect replay.
      if (mountedDialog?.open) {
        queueMicrotask(() => {
          if (mountedDialog.open && mountedDialog.getClientRects().length === 0)
            mountedDialog.close();
        });
      }
    };
  }, []);

  return (
    <>
      {/* Native on supported browsers before hydration; onClick for Safari 16. */}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-controls={MENU_ID}
        {...({ command: "show-modal", commandfor: MENU_ID } as object)}
        onClick={() => dialog.current?.showModal()}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border-strong px-3 font-semibold text-ink hover:bg-surface-muted lg:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
        <span className="max-[20rem]:sr-only">{labels.menu}</span>
      </button>
      <dialog
        ref={dialog}
        id={MENU_ID}
        aria-labelledby="mobile-menu-title"
        closedby="any"
        className={clsx(
          styles.dialog,
          "m-0 ms-auto h-dvh max-h-dvh w-[min(24rem,100%)] max-w-none overflow-y-auto overscroll-contain border-s border-border bg-background p-0 text-ink backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[rgb(23_21_17/0.5)] open:flex open:flex-col"
        )}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 py-3 sm:px-5">
          <p
            id="mobile-menu-title"
            className="font-display text-h4 font-bold wrap-anywhere"
          >
            {labels.title}
          </p>
          <button
            type="button"
            {...({ command: "close", commandfor: MENU_ID } as object)}
            onClick={close}
            className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl px-3 text-start font-semibold hover:bg-surface-muted sm:px-4"
          >
            <X aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{labels.close}</span>
          </button>
        </div>
        <nav aria-label={labels.nav} className={clsx(styles.nav, "px-3 py-3")}>
          <Suspense fallback={<MenuLinksView {...links} pathname={null} />}>
            <MenuLinks {...links} />
          </Suspense>
        </nav>
        <div className="shrink-0 border-t border-border p-3 sm:p-5">
          <ThemeSwitch
            label={labels.theme}
            className="mb-3 max-[22rem]:gap-2 max-[22rem]:px-2 max-[22rem]:[&_svg]:hidden sm:hidden"
          />
          <Suspense
            fallback={
              <DonateLinkView {...links} pathname={null}>
                {labels.donate}
              </DonateLinkView>
            }
          >
            <DonateLink {...links}>{labels.donate}</DonateLink>
          </Suspense>
        </div>
      </dialog>
    </>
  );
}
