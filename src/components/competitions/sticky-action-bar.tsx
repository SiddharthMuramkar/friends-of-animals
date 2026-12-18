"use client";

import { useEffect, useState } from "react";

import { ButtonLink } from "@/components/site/button-link";
import { cn } from "@/lib/utils";

const HERO_CTA_SELECTOR = "[data-competition-hero-cta]";
const TAKE_PART_SELECTOR = "#take-part";

/**
 * Slim mobile-only sticky bottom bar carrying the competition's primary
 * action while the visitor scrolls between the hero CTA and `#take-part`.
 * Hidden whenever either target is visible, and hidden completely from `sm`
 * upward so desktop layout is untouched.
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
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur-sm sm:hidden print:hidden",
        "motion-safe:transition-[translate,opacity] motion-safe:duration-200 motion-safe:ease-out",
        visible
          ? "visible translate-y-0 opacity-100"
          : "invisible pointer-events-none translate-y-full opacity-0"
      )}
    >
      <ButtonLink
        href={href}
        prefetch={prefetch}
        tabIndex={visible ? undefined : -1}
        className="min-h-12 w-full"
      >
        {label}
      </ButtonLink>
    </div>
  );
}
