"use client";

import { clsx } from "clsx";
import { useEffect, useState } from "react";

import { PendingDot } from "@/components/nav-link";
import { buttonStyles } from "@/components/site/button-styles";
import { SiteLink } from "@/components/site/site-link";

const HERO_CTA_SELECTOR = "[data-competition-hero-cta]";
const TAKE_PART_SELECTOR = "#take-part";
const FOOTER_SELECTOR = "footer";

/**
 * Slim mobile-only sticky bottom bar carrying the competition's primary
 * action while the visitor scrolls between the hero CTA and `#take-part`.
 * Hidden whenever the hero CTA, `#take-part`, or the page footer is visible,
 * and hidden completely from `sm` upward so desktop layout is untouched.
 *
 * Uses `SiteLink` + `buttonStyles` + `clsx` directly (all already in the
 * root layout client bundle) rather than `ButtonLink`/`cn` to avoid pulling
 * `tailwind-merge` into `/competitions/[slug]`.
 */
export function StickyActionBar({
  href,
  label,
  prefetch,
}: {
  href: string;
  label: string;
  prefetch?: false;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const targets = [
      document.querySelector(HERO_CTA_SELECTOR),
      document.querySelector(TAKE_PART_SELECTOR),
      document.querySelector(FOOTER_SELECTOR),
    ].filter((el): el is Element => el !== null);
    if (targets.length === 0) return;

    const intersecting = new Map<Element, boolean>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        intersecting.set(entry.target, entry.isIntersecting);
      }
      if (intersecting.size < targets.length) return;
      const anyVisible = targets.some((el) => intersecting.get(el) === true);
      setVisible(!anyVisible);
    });

    for (const target of targets) {
      observer.observe(target);
    }
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-competition-sticky-cta=""
      aria-hidden={visible ? undefined : true}
      inert={!visible}
      className={clsx(
        "fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur-sm sm:hidden print:hidden",
        "motion-safe:transition-[translate,opacity] motion-safe:duration-200 motion-safe:ease-out",
        visible
          ? "visible translate-y-0 opacity-100"
          : "invisible pointer-events-none translate-y-full opacity-0"
      )}
    >
      <SiteLink
        href={href}
        prefetch={prefetch}
        tabIndex={visible ? undefined : -1}
        className={clsx(
          buttonStyles({ variant: "primary", size: "md" }),
          "relative min-h-12 w-full"
        )}
      >
        {label}
        <PendingDot className="absolute end-2 top-1/2 -translate-y-1/2" />
      </SiteLink>
    </div>
  );
}
