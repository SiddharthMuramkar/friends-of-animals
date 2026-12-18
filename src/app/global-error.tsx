"use client";

import { useEffect } from "react";

import { reportBoundaryError } from "@/lib/observability/boundary";
import { SITE } from "@/lib/site";

import messages from "../../messages/en-IN/error.json";

import "./globals.css";

const m = messages.error;

// Replaces the root layout when the layout itself fails, so it renders its
// own <html> and <body> and can't rely on the header, fonts or theme script.
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    reportBoundaryError(error);
  }, [error]);

  return (
    <html lang="en-IN">
      <head>
        <title>{m.pageTitle}</title>
        <link rel="icon" href="/brand/favicon.svg?v=6" type="image/svg+xml" />
        <link
          rel="icon"
          href="/favicon.ico?v=6"
          sizes="16x16 24x24 32x32 48x48"
        />
        <link rel="apple-touch-icon" href="/brand/apple-touch-icon.png?v=6" />
      </head>
      <body className="flex min-h-dvh items-center justify-center bg-background p-6 font-sans text-ink antialiased">
        <main className="max-w-xl text-center">
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages */}
          <a
            href="/"
            aria-label={SITE.name}
            className="mb-6 inline-block rounded-lg active:opacity-80"
          >
            {/* oxlint-disable-next-line nextjs/no-img-element -- SVG master, nothing to optimise */}
            <img
              src={SITE.logo.src}
              alt=""
              width={SITE.logo.width}
              height={SITE.logo.height}
              className="h-12 w-auto"
            />
          </a>
          <h1 className="text-h2">{m.title}</h1>
          <p className="mt-4 text-ink-muted">{m.body}</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => retry()}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-5 font-semibold text-primary-fg hover:bg-primary-hover active:bg-primary-hover active:brightness-95 dark:active:brightness-110 motion-safe:active:scale-[0.98]"
            >
              {m.retry}
            </button>
            {/* A full page load, since the app shell itself failed. */}
            {/* oxlint-disable-next-line nextjs/no-html-link-for-pages */}
            <a
              href="/"
              className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-border-strong px-5 font-semibold hover:border-ink active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.98]"
            >
              {m.home}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
