import { clsx } from "clsx";

import { SITE } from "@/lib/site";

type LogoProps = {
  /** Classes for the image itself: size only. Never round or crop it. */
  className?: string;
  /** Classes for the wrapper: layout and spacing. */
  wrapperClassName?: string;
};

/**
 * The registered FOA logo (see public/brand/README.md): the full-colour master
 * in light mode, and its full-colour dark-mode variant (white wordmark over the
 * RGB tiles) on dark surfaces. Decorative (`alt=""`): name the organisation in
 * nearby text, such as a link label or a heading.
 */
export function Logo({ className, wrapperClassName }: LogoProps) {
  return (
    <span className={clsx("inline-block", wrapperClassName)}>
      {/* oxlint-disable-next-line nextjs/no-img-element -- SVG master, nothing to optimise */}
      <img
        src={SITE.logo.src}
        alt=""
        width={SITE.logo.width}
        height={SITE.logo.height}
        className={clsx("block dark:hidden print:block", className)}
      />
      {/* Lazy, so light mode never downloads it while it is hidden; React
          also skips the image preload it adds for eager images. */}
      {/* oxlint-disable-next-line nextjs/no-img-element -- SVG, nothing to optimise */}
      <img
        src={SITE.logo.darkSrc}
        alt=""
        width={SITE.logo.width}
        height={SITE.logo.height}
        loading="lazy"
        className={clsx("hidden dark:block print:hidden", className)}
      />
    </span>
  );
}
