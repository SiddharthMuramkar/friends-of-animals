import { cva } from "class-variance-authority";

/**
 * Consistent rounded action buttons. Primary is the logo blue; one
 * primary action per screen. Sizes keep targets ≥ 48 px. Long labels wrap,
 * centred, rather than widen the page on phones.
 */
export const buttonStyles = cva(
  "inline-flex max-w-full items-center justify-center gap-2 rounded-xl text-center font-semibold text-balance wrap-anywhere transition-[color,background-color,border-color,filter,scale] duration-150 select-none motion-safe:active:scale-[0.98] [&_svg]:size-5 [&_svg]:shrink-0 disabled:pointer-events-none disabled:opacity-60",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-fg hover:bg-primary-hover active:bg-primary-hover active:brightness-95 dark:active:brightness-110",
        secondary:
          "border border-border-strong bg-surface text-ink hover:border-ink hover:bg-surface-muted active:border-ink active:bg-surface-muted",
        quiet:
          "text-link underline decoration-2 underline-offset-4 hover:bg-surface-muted hover:text-link-hover active:bg-surface-muted active:text-link-hover",
      },
      size: {
        // The vertical padding only shows once a label wraps.
        md: "min-h-12 px-5 py-2 text-body",
        lg: "min-h-13 px-6 py-2.5 text-lead",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  }
);
