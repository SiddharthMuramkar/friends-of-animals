"use client";

import { clsx } from "clsx";
import { Check, Link2, Share2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { buttonStyles } from "@/components/site/button-styles";

export type ShareButtonLabels = {
  /** Label shown when Web Share API is available, e.g. "Share". */
  share: string;
  /** Label shown when falling back to copying the URL, e.g. "Copy link". */
  copyLink: string;
  /** Accessible feedback after copying, e.g. "Link copied". */
  copied: string;
  /** Accessible feedback if sharing/copying fails, e.g. "Could not copy link". */
  failed: string;
};

export type ShareEnvironment = {
  share?: ((data: ShareData) => Promise<void>) | undefined;
  writeText?: ((text: string) => Promise<void>) | undefined;
  currentUrl?: string;
};

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

/** Resolves an explicit URL or relative path against the current page URL. */
export function resolveShareUrl(
  url: string | undefined,
  currentUrl: string
): string {
  if (!url) return currentUrl;
  try {
    return new URL(url, currentUrl).href;
  } catch {
    return url;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

/**
 * Shares a page via the Web Share API when available, falling back to
 * copying the page link to the clipboard.
 */
export async function shareLink(
  input: { title: string; text?: string; url?: string },
  env?: ShareEnvironment
): Promise<ShareOutcome> {
  const currentUrl =
    env?.currentUrl ??
    (typeof window !== "undefined" ? window.location.href : "");
  const targetUrl = resolveShareUrl(input.url, currentUrl);
  const webShare =
    env !== undefined
      ? env.share
      : typeof navigator !== "undefined" &&
          typeof navigator.share === "function"
        ? (data: ShareData) => navigator.share(data)
        : undefined;
  const writeText =
    env !== undefined
      ? env.writeText
      : typeof navigator !== "undefined" &&
          typeof navigator.clipboard?.writeText === "function"
        ? (text: string) => navigator.clipboard.writeText(text)
        : undefined;

  if (webShare) {
    try {
      await webShare({
        title: input.title,
        ...(input.text ? { text: input.text } : {}),
        url: targetUrl,
      });
      return "shared";
    } catch (error) {
      if (isAbortError(error)) return "cancelled";
      // Fall back to copying the link if Web Share fails or is restricted.
    }
  }

  if (writeText && targetUrl) {
    try {
      await writeText(targetUrl);
      return "copied";
    } catch {
      return "failed";
    }
  }

  return "failed";
}

export type ShareButtonProps = {
  /** Generic page title for Web Share; never personal data. */
  title: string;
  /** Optional generic description for Web Share; never personal data. */
  text?: string;
  /** Optional relative path or absolute URL; defaults to the current page URL. */
  url?: string;
  labels: ShareButtonLabels;
  variant?: "primary" | "secondary" | "quiet";
  className?: string;
};

const FEEDBACK_MS = 3_000;
const subscribeNoop = () => () => {};
const getCanWebShare = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function";
const getServerCanWebShare = () => false;

/**
 * Reusable share button: opens the native share sheet where supported and
 * falls back to copying the current page link with accessible feedback.
 */
export function ShareButton({
  title,
  text,
  url,
  labels,
  variant = "secondary",
  className,
}: ShareButtonProps) {
  const canWebShare = useSyncExternalStore(
    subscribeNoop,
    getCanWebShare,
    getServerCanWebShare
  );
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleShare() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const outcome = await shareLink({ title, text, url });
    if (outcome === "copied") {
      setStatus("copied");
      timerRef.current = setTimeout(() => setStatus("idle"), FEEDBACK_MS);
    } else if (outcome === "failed") {
      setStatus("failed");
      timerRef.current = setTimeout(() => setStatus("idle"), FEEDBACK_MS);
    } else {
      setStatus("idle");
    }
  }

  const label =
    status === "copied"
      ? labels.copied
      : canWebShare
        ? labels.share
        : labels.copyLink;
  const announcement =
    status === "copied"
      ? labels.copied
      : status === "failed"
        ? labels.failed
        : "";

  return (
    <span
      className={clsx("inline-flex flex-wrap items-center gap-2", className)}
    >
      <button
        type="button"
        onClick={() => void handleShare()}
        className={buttonStyles({ variant })}
      >
        {status === "copied" ? (
          <Check aria-hidden="true" />
        ) : canWebShare ? (
          <Share2 aria-hidden="true" />
        ) : (
          <Link2 aria-hidden="true" />
        )}
        {label}
      </button>
      {status === "failed" ? (
        <span className="text-sm text-danger">{labels.failed}</span>
      ) : null}
      <output aria-live="polite" className="sr-only">
        {announcement}
      </output>
    </span>
  );
}
