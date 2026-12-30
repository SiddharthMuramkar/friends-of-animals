import { getImageProps } from "next/image";
import type { CSSProperties, ReactNode } from "react";

import type { SiteArt } from "@/lib/art";
import { cn } from "@/lib/utils";

import styles from "./living.module.css";

/** A decorative strip, as made, lazily and at low priority: see LivingIllustration. */
function Strip({ art }: { art: SiteArt }) {
  const { props } = getImageProps({
    src: art.plain,
    alt: "",
    unoptimized: true,
    fetchPriority: "low",
  });
  return (
    // oxlint-disable-next-line nextjs/no-img-element -- server-built with getImageProps: next/image's markup without its client script
    <img {...props} alt="" draggable={false} className={styles.strip} />
  );
}

/** What living.module.css needs to know about a strip that plays by itself. */
export function reelStyle({ entry }: SiteArt) {
  return {
    "--reel-frames": entry.frames,
    "--repeat-from": entry.repeatFrom,
    "--ratio": `${entry.width} / ${entry.height}`,
  } as CSSProperties;
}

/** A strip that plays by itself, inside a .stage. */
function Reel({ art, className }: { art: SiteArt; className?: string }) {
  return (
    <span className={cn(styles.reel, className)}>
      <Strip art={art} />
    </span>
  );
}

/**
 * `first`, and over it a strip that plays once `first` is awake and goes back
 * to its last frame. Just `first` while the second isn't made.
 */
export function WithEncore({
  first,
  encore,
}: {
  first: ReactNode;
  encore?: SiteArt | null;
}) {
  if (!encore) return first;
  return (
    <span className={styles.stage}>
      <span className={styles.first}>{first}</span>
      <Reel art={encore} className={styles.encore} />
    </span>
  );
}

/**
 * A living illustration that plays by itself, once, when it comes on screen:
 * its opening frames, then the part from `repeatFrom` three times. It rests
 * on its last frame, which is all that reduced-motion users and older
 * browsers see. Adds no JavaScript.
 *
 * Nothing at all until the drawing exists: pass siteArtIfMade(id).
 */
export function LivingBurst({
  art,
  peek = false,
  className,
}: {
  art: SiteArt | null;
  /** Rises from behind the edge below it, and ducks as it nears the header. */
  peek?: boolean;
  /** Size and position; the height follows one frame's aspect ratio. */
  className?: string;
}) {
  if (!art) return null;
  const { width, height } = art.entry;
  return (
    <span
      aria-hidden="true"
      className={cn(
        styles.frame,
        styles.burst,
        peek && styles.peek,
        "pointer-events-none",
        className
      )}
      style={{ ...reelStyle(art), aspectRatio: `${width} / ${height}` }}
    >
      <span className={styles.stage}>
        <Reel art={art} />
      </span>
    </span>
  );
}

/**
 * One drawing out of a strip of poses: the one numbered --pose (from 0) in
 * the CSS of any element around it. It changes pose, and never moves.
 */
export function PoseStrip({
  art,
  className,
}: {
  art: SiteArt;
  /** Size; the height follows one pose's aspect ratio. */
  className?: string;
}) {
  const { width, height, frames } = art.entry;
  return (
    <span
      aria-hidden="true"
      className={cn(styles.frame, styles.pose, className)}
      style={
        {
          "--frames": frames,
          aspectRatio: `${width} / ${height}`,
        } as CSSProperties
      }
    >
      <Strip art={art} />
    </span>
  );
}
