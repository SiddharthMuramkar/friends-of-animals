"use client";

import { Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  Suspense,
  type ReactNode,
} from "react";

import { NavLink } from "@/components/nav-link";
import { APP_ROUTES } from "@/lib/app-routes";
import { cn } from "@/lib/utils";

import { activeLink, type WorkspaceGroup } from "./active-link";

const DESKTOP_MEDIA = "(min-width: 64rem)";

export function WorkspaceNavView({
  groups,
  label,
  pathname,
  close,
}: {
  groups: WorkspaceGroup[];
  label: string;
  pathname: string | null;
  close?: () => void;
}) {
  const active = activeLink(groups, pathname);
  return (
    <nav aria-label={label} className="space-y-5">
      {groups.map((group) => (
        <div className="min-w-0" key={group.title}>
          <p className="mb-1.5 px-3 text-xs font-bold tracking-wide text-ink-muted uppercase wrap-anywhere">
            {group.title}
          </p>
          <ul className="space-y-0.5">
            {group.items.map((link) => (
              <li key={link.href} className="min-w-0">
                <NavLink
                  href={link.href}
                  pathname={active === link.href ? link.href : null}
                  prefetch={false}
                  onNavigate={close}
                  data-guide={
                    link.href === APP_ROUTES.dashboard
                      ? "menu.dashboard"
                      : undefined
                  }
                  className={cn(
                    "relative flex min-h-11 w-full justify-between rounded-lg border-s-3 border-transparent px-3 py-2 text-sm leading-snug font-semibold text-ink-muted wrap-anywhere select-none transition-[color,background-color,opacity,scale] duration-150 hover:bg-surface-muted hover:text-ink active:bg-surface-muted active:text-ink active:opacity-85 dark:active:bg-surface-raised motion-safe:active:scale-[0.99]",
                    "aria-[current=page]:border-primary aria-[current=page]:bg-section-blue aria-[current=page]:text-ink"
                  )}
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function WorkspaceNav({
  groups,
  label,
  close,
}: {
  groups: WorkspaceGroup[];
  label: string;
  close?: () => void;
}) {
  const pathname = usePathname();
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    close?.();
  }, [pathname, close]);
  return (
    <WorkspaceNavView
      groups={groups}
      label={label}
      pathname={pathname}
      close={close}
    />
  );
}

export function DesktopWorkspaceNav({
  groups,
  label,
  children,
}: {
  groups: WorkspaceGroup[];
  label: string;
  children?: ReactNode;
}) {
  return (
    <aside
      data-workspace-sidebar
      className="sticky top-(--header-sticky-height) hidden max-h-[calc(100dvh-var(--header-sticky-height))] w-60 shrink-0 self-start overflow-y-auto overscroll-contain border-e border-border bg-surface px-3 py-5 lg:block"
    >
      <Suspense
        fallback={
          <WorkspaceNavView groups={groups} label={label} pathname={null} />
        }
      >
        <WorkspaceNav groups={groups} label={label} />
      </Suspense>
      {children ? (
        <div className="mt-5 border-t border-border pt-4">{children}</div>
      ) : null}
    </aside>
  );
}

/** Native modal has built-in inertness, focus management and Escape handling.
 * The trigger/dialog sit outside the pathname Suspense boundary so an open
 * menu isn't swapped out during hydration or RSC streaming. */
export function MobileWorkspaceNav({
  groups,
  label,
  menu,
  closeMenu,
  children,
}: {
  groups: WorkspaceGroup[];
  label: string;
  menu: string;
  closeMenu: string;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const menuId = useId();
  const close = useCallback(() => dialog.current?.close(), []);
  useEffect(() => {
    const mountedDialog = dialog.current;
    const desktop = window.matchMedia(DESKTOP_MEDIA);
    function closeOnDesktop() {
      if (!desktop.matches || !dialog.current?.open) return;
      close();
      const sidebar = dialog.current
        .closest("header")
        ?.parentElement?.querySelector("[data-workspace-sidebar]");
      const link =
        sidebar?.querySelector<HTMLAnchorElement>('[aria-current="page"]') ??
        sidebar?.querySelector<HTMLAnchorElement>("a");
      link?.focus({ preventScroll: true });
    }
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
  }, [close]);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        {...({ command: "show-modal", commandfor: menuId } as object)}
        onClick={() => dialog.current?.showModal()}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-border-strong px-3 font-semibold text-ink select-none transition-[background-color,border-color,scale] duration-150 hover:bg-surface-muted active:border-ink active:bg-surface-muted dark:active:bg-surface-raised motion-safe:active:scale-[0.97] lg:hidden"
      >
        <Menu aria-hidden="true" className="size-5 shrink-0" />
        <span className="max-sm:sr-only">{menu}</span>
      </button>
      <dialog
        id={menuId}
        ref={dialog}
        aria-label={menu}
        // Sign-out submits before a server-action redirect can hide this shell.
        onSubmitCapture={close}
        className="fixed inset-y-0 start-0 m-0 h-dvh max-h-dvh w-[min(22rem,100%)] max-w-full flex-col overflow-hidden border-e border-border bg-surface p-0 text-ink shadow-xl backdrop:bg-black/50 open:flex"
      >
        <div className="flex min-h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2">
          <span className="font-bold wrap-anywhere">{label}</span>
          <button
            type="button"
            aria-label={closeMenu}
            onClick={close}
            {...({ command: "close", commandfor: menuId } as object)}
            className="grid size-11 shrink-0 place-items-center rounded-lg select-none transition-[background-color,scale] duration-150 hover:bg-surface-muted active:bg-surface-muted dark:active:bg-surface-raised motion-safe:active:scale-[0.95]"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-5">
          <Suspense
            fallback={
              <WorkspaceNavView
                groups={groups}
                label={label}
                pathname={null}
                close={close}
              />
            }
          >
            <WorkspaceNav groups={groups} label={label} close={close} />
          </Suspense>
          {children ? (
            <div className="mt-5 border-t border-border pt-4">{children}</div>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
