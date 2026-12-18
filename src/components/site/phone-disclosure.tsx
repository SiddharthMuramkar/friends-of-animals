"use client";

import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Collapsible disclosure below `lg` (1024 px) that renders open and
 * non-interactive from `lg:` up via CSS (`lg:hidden` on the button,
 * `lg:block` on the panel). Desktop receives the open layout on the first
 * SSR byte with zero hydration flicker, while phone viewports stay compact.
 */
export function PhoneDisclosure({
  summary,
  defaultOpen = false,
  className,
  buttonClassName,
  panelClassName,
  desktopHeader,
  children,
}: {
  summary: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  buttonClassName?: string;
  panelClassName?: string;
  desktopHeader?: ReactNode;
  children: ReactNode;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(Boolean(defaultOpen));

  return (
    <div className={cn("min-w-0", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 rounded-3xl px-[min(1.25rem,8%)] py-3 text-start font-semibold text-ink select-none transition-[background-color,scale] duration-150 hover:bg-surface-muted active:bg-black/10 dark:active:bg-white/10 motion-safe:active:scale-[0.99] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus lg:hidden",
          buttonClassName
        )}
      >
        <span className="min-w-0">{summary}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-5 shrink-0 text-ink-muted transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>
      {desktopHeader ? (
        <div className="hidden lg:block">{desktopHeader}</div>
      ) : null}
      <div
        id={panelId}
        className={cn(open ? "block" : "hidden lg:block", panelClassName)}
      >
        {children}
      </div>
    </div>
  );
}
