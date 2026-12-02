"use client";

import type { ReactNode } from "react";

import { isModifiedClick } from "@/lib/in-page";

import { jumpTo } from "./in-page-link";

/**
 * "Skip to main content". Focuses the shell's main landmark without adding a
 * history entry: a pushed #main entry has no router state, so Back would
 * break (#36), and Quick exit couldn't replace it (#35). Without
 * JavaScript, the href still works.
 */
export function SkipLink({
  children,
  targetId = "main",
}: {
  children: ReactNode;
  targetId?: string;
}) {
  return (
    <a
      href={`#${targetId}`}
      onClick={(e) => {
        if (e.defaultPrevented || isModifiedClick(e)) return;
        // Next may retain the previous shell in a hidden Activity. Each
        // shell owns its own id, and only a rendered landmark is a jump target.
        const main = document.getElementById(targetId);
        if (!main) return;
        e.preventDefault();
        jumpTo(main);
      }}
      className="sr-only rounded-full bg-primary px-5 py-3 font-semibold text-primary-fg focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
    >
      {children}
    </a>
  );
}
