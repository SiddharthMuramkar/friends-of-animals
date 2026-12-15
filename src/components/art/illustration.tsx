import { getImageProps } from "next/image";

import { type SiteArtId, siteArt } from "@/lib/art";
import { cn } from "@/lib/utils";

import styles from "./art.module.css";

// Line art keeps its ink edges crisper at the higher allowed quality.
const QUALITY = 85;

type Props = {
  id: SiteArtId;
  /** Required: how wide the drawing renders, e.g. "(min-width: 1024px) 240px, 40vw". */
  sizes: string;
  /**
   * Show as decoration (alt="") even when the registry gives alt text: for a
   * drawing beside words that already say the same thing.
   */
  decorative?: boolean;
  /** Pop in as it scrolls into view (motion allowed, supporting browsers). */
  pop?: boolean;
  /** Classes for the wrapper (size, position, rotation). */
  className?: string;
  /** Classes for the image itself. */
  imgClassName?: string;
};

/**
 * One of FOA's illustrations (src/assets/site-art): an optimized, lazy image
 * with the registry's alt text. A plain <img> built on the server with
 * getImageProps (the same markup next/image renders), so a drawing brings no
 * image script to a page.
 */
export function Illustration({
  id,
  sizes,
  decorative,
  pop = false,
  className,
  imgClassName,
}: Props) {
  // No blur placeholder, so the blur-free file: it rides in the RSC payload.
  const { plain, entry } = siteArt(id);
  const isDecorative = decorative ?? entry.decorative;
  const { props } = getImageProps({
    src: plain,
    alt: isDecorative ? "" : (entry.alt ?? ""),
    sizes,
    quality: QUALITY,
  });
  return (
    <span className={cn("relative block", pop && styles.pop, className)}>
      {/* oxlint-disable-next-line nextjs/no-img-element -- server-built with getImageProps: next/image's markup without its client script */}
      <img
        {...props}
        alt={props.alt}
        draggable={false}
        className={cn("block h-auto w-full select-none", imgClassName)}
      />
    </span>
  );
}
