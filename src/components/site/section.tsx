import type { ReactNode } from "react";

import type { SectionHue } from "@/lib/routes";
import { cn } from "@/lib/utils";

// Static class strings so Tailwind sees every one. Each hue sets the section's
// band colour (faded at top/bottom by `.section-band`) and --section-heading,
// which headings and eyebrows use.
const TINT: Record<SectionHue, string> = {
  multi:
    "section-band [--band-colour:var(--surface-muted)] [--section-heading:var(--ink)]",
  neutral:
    "section-band [--band-colour:var(--surface-muted)] [--section-heading:var(--ink)]",
  red: "section-band [--band-colour:var(--section-red)] [--section-heading:var(--section-red-heading)]",
  green:
    "section-band [--band-colour:var(--section-green)] [--section-heading:var(--section-green-heading)]",
  blue: "section-band [--band-colour:var(--section-blue)] [--section-heading:var(--section-blue-heading)]",
  yellow:
    "section-band [--band-colour:var(--section-yellow)] [--section-heading:var(--section-yellow-heading)]",
  teal: "section-band [--band-colour:var(--section-teal)] [--section-heading:var(--section-teal-heading)]",
  pink: "section-band [--band-colour:var(--section-pink)] [--section-heading:var(--section-pink-heading)]",
};

const HEADING_ONLY: Record<SectionHue, string> = {
  multi: "[--section-heading:var(--ink)]",
  neutral: "[--section-heading:var(--ink)]",
  red: "[--section-heading:var(--section-red-heading)]",
  green: "[--section-heading:var(--section-green-heading)]",
  blue: "[--section-heading:var(--section-blue-heading)]",
  yellow: "[--section-heading:var(--section-yellow-heading)]",
  teal: "[--section-heading:var(--section-teal-heading)]",
  pink: "[--section-heading:var(--section-pink-heading)]",
};

const WIDTH = {
  prose: "max-w-3xl",
  default: "max-w-7xl",
  wide: "max-w-7xl",
} as const;

type SectionProps = {
  children: ReactNode;
  /** The page's section colour. */
  hue?: SectionHue;
  /** "tint" fills the band with the hue; "plain" keeps the paper. */
  tone?: "plain" | "tint";
  width?: keyof typeof WIDTH;
  id?: string;
  /** id of the heading that names this section. */
  labelledBy?: string;
  className?: string;
  innerClassName?: string;
};

/** A full-width band with a centred, padded container. */
export function Section({
  children,
  hue = "neutral",
  tone = "plain",
  width = "default",
  id,
  labelledBy,
  className,
  innerClassName,
}: SectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cn(
        "py-10 text-ink sm:py-14",
        tone === "tint" ? TINT[hue] : HEADING_ONLY[hue],
        className
      )}
    >
      <div className={cn("mx-auto px-4 sm:px-6", WIDTH[width], innerClassName)}>
        {children}
      </div>
    </section>
  );
}
