import { getImageProps } from "next/image";

import type { SiteArt } from "@/lib/art";
import { cn } from "@/lib/utils";

/**
 * An animal looking over the top edge of a card. It lies behind the card, so
 * the card's list item needs `relative isolate` and room above it. Decoration;
 * nothing at all until the drawing exists: pass siteArtIfMade(id).
 */
export function CardPeek({
  art,
  className,
}: {
  art: SiteArt | null;
  className?: string;
}) {
  if (!art) return null;
  const { props } = getImageProps({ src: art.plain, alt: "", sizes: "56px" });
  return (
    // oxlint-disable-next-line nextjs/no-img-element -- server-built with getImageProps: next/image's markup without its client script
    <img
      {...props}
      alt=""
      draggable={false}
      className={cn(
        "pointer-events-none absolute right-5 bottom-full -z-10 -mb-0.5 h-auto w-[44px] select-none sm:right-8 sm:w-[56px]",
        className
      )}
    />
  );
}
