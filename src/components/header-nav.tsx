"use client";

import { Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { Logo } from "@/components/logo";
import { buttonStyles } from "@/components/site/button-styles";
import { SiteLink } from "@/components/site/site-link";
import { clsx } from "clsx";

import styles from "./header-nav.module.css";
import { isCurrent, NavLink, PendingDot } from "./nav-link";
import { ThemeSwitch } from "./theme-toggle";

export type NavItem = { href: string; label: string };

/** One current destination even when links share a prefix. */
export function currentDestination(
  items: readonly NavItem[],
  pathname: string | null
): string | undefined {
  return items
    .filter((item) => isCurrent(item.href, pathname))
    .toSorted((a, b) => b.href.length - a.href.length)[0]?.href;
}

const DESKTOP_LINK =
  "relative inline-flex min-h-11 items-center whitespace-nowrap rounded-xl px-2 font-semibold text-ink liquid-glass-pill select-none transition-[color,background-color,box-shadow,opacity,scale] duration-150 active:bg-black/10 dark:active:bg-white/10 active:opacity-85 motion-safe:active:scale-[0.98] aria-[current=page]:text-link-hover aria-[current=page]:underline aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-6 xl:px-3";
const MENU_LINK =
  "relative flex min-h-11 w-full rounded-xl px-3 font-semibold wrap-anywhere liquid-glass-pill select-none transition-[color,background-color,box-shadow,opacity,scale] duration-150 active:bg-black/10 dark:active:bg-white/10 active:opacity-85 motion-safe:active:scale-[0.99] aria-[current=page]:bg-section-blue aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-2 aria-[current=page]:before:start-0 aria-[current=page]:before:w-1 aria-[current=page]:before:rounded-full aria-[current=page]:before:bg-section-blue-heading";

/** Flat desktop navigation: ordinary links, zero dropdowns or hover menus. */
export function DesktopNavView({
  items,
  label,
  pathname,
}: {
  items: readonly NavItem[];
  label: string;
  pathname: string | null;
}) {
  const active = currentDestination(items, pathname);
  return (
    <nav aria-label={label} data-desktop-nav className="hidden lg:block">
      <ul className="flex flex-wrap items-center gap-0.5">
        {items.map((item) => (
          <li key={item.href}>
            <SiteLink
              href={item.href}
              aria-current={active === item.href ? "page" : undefined}
              className={DESKTOP_LINK}
            >
              {item.label}
              <PendingDot className="absolute end-0.5 top-1/2 -translate-y-1/2 xl:end-1" />
            </SiteLink>
          </li>
        ))}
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

/** The links never wait for the URL: they are part of the static shell and
 * hydrate with it. Were they inside a Suspense boundary, its fallback copy
 * would show until React revealed the streamed one, and a key press or focus
 * in between would be lost with the replaced link. Only the current-page mark
 * arrives with the URL, on the same elements. */
export function DesktopNav(props: {
  items: readonly NavItem[];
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
  home: string;
  menu: string;
  close: string;
  nav: string;
  donate: string;
  theme: string;
};

const MENU_ID = "mobile-menu";
const DESKTOP_MEDIA = "(min-width: 64rem)";

type MenuLinksProps = {
  items: readonly NavItem[];
  donateHref: string;
  pathname: string | null;
  close: () => void;
};

export function MenuLinksView({ items, pathname, close }: MenuLinksProps) {
  const active = currentDestination(items, pathname);
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => (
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
}: Omit<MenuLinksProps, "items"> & { children: ReactNode }) {
  return (
    <SiteLink
      href={donateHref}
      aria-current={isCurrent(donateHref, pathname) ? "page" : undefined}
      onNavigate={donateHref === pathname ? close : undefined}
      className={clsx(buttonStyles({ size: "lg" }), "relative w-full")}
    >
      {children}
      <PendingDot className="absolute end-3 top-1/2 -translate-y-1/2" />
    </SiteLink>
  );
}

function DonateLink(
  props: Omit<MenuLinksProps, "items" | "pathname"> & { children: ReactNode }
) {
  return <DonateLinkView {...props} pathname={usePathname()} />;
}

/** Keep the native dialog and invoker outside every Suspense boundary: a
 * tap made before hydration is never dismissed by a streaming replacement.
 * Links alone read the pathname under Suspense. */
export function MobileMenu({
  items,
  labels,
  donateHref,
}: {
  items: readonly NavItem[];
  labels: MenuLabels;
  donateHref: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useCallback(() => dialog.current?.close(), []);
  const links = { items, donateHref, close };

  useEffect(() => {
    const mountedDialog = dialog.current;
    const desktop = window.matchMedia(DESKTOP_MEDIA);
    const closeOnDesktop = () => {
      const menu = dialog.current;
      if (!desktop.matches || !menu?.open) return;
      menu.close();
      const nav = menu.closest("header")?.querySelector("[data-desktop-nav]");
      const control =
        nav?.querySelector<HTMLAnchorElement>('a[aria-current="page"]') ??
        nav?.querySelector<HTMLAnchorElement>("a");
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
        className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 font-semibold text-ink liquid-glass-button select-none transition-[color,background-color,border-color,box-shadow,opacity,scale] duration-150 active:bg-black/10 dark:active:bg-white/10 active:opacity-85 motion-safe:active:scale-[0.97] lg:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
        <span className="max-[20rem]:sr-only">{labels.menu}</span>
      </button>
      <dialog
        ref={dialog}
        id={MENU_ID}
        aria-label={labels.menu}
        closedby="any"
        className="liquid-glass-drawer m-0 ms-auto h-dvh max-h-dvh w-[min(24rem,100%)] max-w-none overflow-hidden overscroll-contain p-0 text-ink backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[rgb(23_21_17/0.38)] open:flex open:flex-col"
      >
        <div
          className={clsx(
            styles.dialog,
            "flex h-full w-full flex-col overflow-y-auto overscroll-contain"
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-(--glass-border) px-3 py-3 sm:px-5">
            <SiteLink
              href="/"
              aria-label={labels.home}
              onClick={close}
              className="min-w-0 rounded-xl transition-[opacity,scale] duration-150 active:opacity-80 motion-safe:active:scale-[0.98]"
            >
              <Logo className="h-9 w-auto max-w-full object-contain object-left" />
            </SiteLink>
            <button
              type="button"
              {...({ command: "close", commandfor: MENU_ID } as object)}
              onClick={close}
              className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl px-3 text-start font-semibold liquid-glass-pill select-none transition-[color,background-color,box-shadow,opacity,scale] duration-150 active:bg-black/10 dark:active:bg-white/10 active:opacity-85 motion-safe:active:scale-[0.97] sm:px-4"
            >
              <X aria-hidden="true" className="size-5 shrink-0" />
              <span className="min-w-0 wrap-anywhere">{labels.close}</span>
            </button>
          </div>
          <nav
            aria-label={labels.nav}
            className={clsx(styles.nav, "px-3 py-3")}
          >
            <Suspense fallback={<MenuLinksView {...links} pathname={null} />}>
              <MenuLinks {...links} />
            </Suspense>
          </nav>
          <div className="shrink-0 border-t border-(--glass-border) p-3 sm:p-5">
            <ThemeSwitch
              label={labels.theme}
              surface="glass"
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
        </div>
      </dialog>
    </>
  );
}
