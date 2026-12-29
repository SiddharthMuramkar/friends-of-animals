"use client";

import { clsx } from "clsx";
import { LoaderCircle } from "lucide-react";
import { type MouseEvent, useEffect, useState } from "react";

import { buttonStyles } from "@/components/site/button-styles";

function GoogleMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 48 48"
      fill="none"
      className="size-5 shrink-0"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function googleAuthHref(intent: "sign-in" | "sign-up", next?: string | null) {
  const params = new URLSearchParams();
  if (intent === "sign-up") params.set("intent", "sign-up");
  if (next) params.set("next", next);
  const query = params.toString();
  return query ? `/sign-in/google?${query}` : "/sign-in/google";
}

/**
 * Google sign-in / sign-up action. Uses a plain anchor to `/sign-in/google` so
 * cross-origin WorkOS redirects are not blocked by `form-action 'self'` even
 * before hydration, and shows a pending spinner on normal clicks without
 * preventing navigation.
 */
export function GoogleSignInButton({
  intent = "sign-in",
  label,
  pendingLabel,
  next,
  className,
}: {
  intent?: "sign-in" | "sign-up";
  label: string;
  pendingLabel: string;
  next?: string | null;
  className?: string;
}) {
  const [pending, setPending] = useState(false);
  const href = googleAuthHref(intent, next);

  // Restore the link if the visitor returns from Google via Back (bfcache).
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (pending) {
      event.preventDefault();
      return;
    }
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    setPending(true);
  }

  return (
    <div className={className}>
      <a
        href={href}
        onClick={handleClick}
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        className={clsx(
          buttonStyles({ variant: "secondary" }),
          "w-full border-border-strong bg-surface px-[min(1.25rem,5vw)] text-ink shadow-[0_1px_2px_oklch(25.4%_0.009_75.2/6%)] hover:border-ink hover:bg-surface-muted active:border-ink active:bg-surface-muted active:brightness-95 dark:bg-surface-raised dark:shadow-none dark:hover:border-ink-muted dark:hover:bg-neutral-800 dark:active:border-ink dark:active:bg-neutral-800 dark:active:brightness-110 aria-disabled:pointer-events-none aria-disabled:opacity-60"
        )}
      >
        <span className="inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {pending ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-5 shrink-0 motion-safe:animate-spin"
            />
          ) : (
            <GoogleMark />
          )}
          <span>{pending ? pendingLabel : label}</span>
        </span>
      </a>
      <span className="sr-only" aria-live="polite">
        {pending ? pendingLabel : ""}
      </span>
    </div>
  );
}
