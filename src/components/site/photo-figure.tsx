import type { ReactNode } from "react";

import { type SiteImageId, siteImage } from "@/lib/images";
import { cn } from "@/lib/utils";

// The figure around a site photo, shared by Photo and LcpPhoto. It imports
// nothing from next/image, so a page can show its LCP photo (LcpPhoto)
// without next/image's client code.

const TILE = {
  red: "bg-red-600",
  green: "bg-green-600",
  blue: "bg-blue-600",
} as const;

// A caption written on a coloured note, like the home hero's (ink on light
// tile colours only: never white on these).
const NOTE = {
  yellow: "bg-yellow-300",
  pink: "bg-pink-400",
  teal: "bg-teal-400",
} as const;

const CORNER = {
  "top-left": "-top-3 -left-3",
  "top-right": "-top-3 -right-3",
  "bottom-left": "-bottom-3 -left-3",
  "bottom-right": "-bottom-3 -right-3",
} as const;

export type PhotoProps = {
  id: SiteImageId;
  /** Required: how wide the image renders, e.g. "(min-width: 1024px) 40vw, 92vw". */
  sizes: string;
  /** One logo-tile-coloured rounded square peeking from a corner. */
  frame?: keyof typeof TILE;
  frameCorner?: keyof typeof CORNER;
  /** Translated caption. */
  caption?: string;
  /**
   * Show the caption as a handwritten note pinned over the photo's bottom
   * edge. Keep it to 5 words.
   */
  captionNote?: keyof typeof NOTE;
  /** Something on the photo's edge, inside the tilted figure; it places itself. */
  topper?: ReactNode;
  /** Classes for the image, e.g. "aspect-4/5" to crop with object-cover. */
  className?: string;
  /** Classes for the outer figure (width, margins). */
  figureClassName?: string;
};

/** The next/image props every site photo shares. */
export function photoImage({ id, sizes, className }: PhotoProps) {
  const { src, credit, focal } = siteImage(id);
  return {
    src,
    alt: credit.alt,
    sizes,
    style: { objectPosition: `${focal[0] * 100}% ${focal[1] * 100}%` },
    className: cn("h-auto w-full rounded-3xl object-cover", className),
  };
}

/**
 * A site photo's figure around `image`: the optional tile frame and caption.
 */
export function PhotoFigure({
  frame,
  frameCorner = "top-left",
  caption,
  captionNote,
  topper,
  figureClassName,
  image,
}: PhotoProps & { image: ReactNode }) {
  return (
    <figure className={cn("relative", figureClassName)}>
      <div className="relative isolate">
        {frame ? (
          <span
            aria-hidden="true"
            className={cn(
              "absolute -z-10 size-20 rounded-[22%] sm:size-28",
              TILE[frame],
              CORNER[frameCorner]
            )}
          />
        ) : null}
        {image}
        {topper}
      </div>
      {caption ? (
        <figcaption
          className={cn(
            "mt-2 text-sm text-foreground",
            captionNote &&
              "relative -mt-5 flex flex-col items-start px-3 max-sm:text-xs"
          )}
        >
          {captionNote ? (
            <span
              className={cn(
                "max-w-full -rotate-2 rounded-2xl px-3 py-1 font-hand text-base leading-snug text-neutral-900 shadow-warm sm:text-lead",
                NOTE[captionNote]
              )}
            >
              {caption}
            </span>
          ) : (
            caption
          )}
        </figcaption>
      ) : null}
    </figure>
  );
}
