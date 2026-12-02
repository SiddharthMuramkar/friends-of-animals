import { ViewTransition, type ReactNode } from "react";
import { clsx } from "clsx";

import { PAGE_TRANSITION_CLASS } from "@/lib/page-transition";

/** Every site shell has one main landmark; only the page content transitions. */
export function PageMain({
  children,
  className,
  id = "main",
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <main
      id={id}
      tabIndex={-1}
      className={clsx("min-w-0 flex-1 text-ink focus:outline-none", className)}
    >
      <ViewTransition default={PAGE_TRANSITION_CLASS}>
        {children}
      </ViewTransition>
    </main>
  );
}
