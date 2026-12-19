// Which clean files get media work (derived copies and/or metadata stripping
// of private image originals), of which kinds, and where those copies are
// stored. A module whose uploads need derivatives adds its purpose to its
// derivative registry (85a owns this registry; the entries, video, stamping,
// gallery and adoption append to it). Clean private image uploads whose
// purpose accepts images also run through the image media job so EXIF/IPTC/
// XMP/GPS metadata is stripped from the stored original even when they take
// no public derivatives (e.g. artwork_condition_photo, image consent_form).
// Non-image files with no media work (e.g. PDF consent forms or payment
// proofs) get no media job at all: they are ready as soon as their scan
// passes.
//
// Pure: no I/O, no "server-only".

import {
  derivativeExtension,
  type DerivativeKind,
  type StoredDerivativeKind,
  type VideoDerivativeKind,
} from "./derivatives";
import type { SniffedImageType } from "./image-type";
import {
  normaliseContentType,
  PURPOSE_RULES,
  VIDEO_CONTENT_TYPES,
  type FilePurpose,
} from "./purposes";

/** The derived copies each purpose's images get. */
export const IMAGE_DERIVATIVES: {
  readonly [P in FilePurpose]?: readonly DerivativeKind[];
} = {
  /** Lets the test uploads prove the media job end to end (unit-test, previews).*/
  test_upload: ["thumb_320", "display_1600"],
  /** A post's images: only these copies are ever public.*/
  cms_image: ["post_cover_1200", "post_inline_960"],
  /**
   * An entry's picture: the thumbnail on the participant's own
   * pages, the large copy for staff, verifiers and judges.
   */
  entry_image: ["thumb_320", "display_1600"],
  /**
   * An adoptable animal's photo: cards, the animal's page on a
   * phone and on a wide screen. Only these copies are ever public, through
   * /media/adoption/<photoId>/<kind>.
   */
  adoption_photo: ["thumb_320", "display_800", "display_1600"],
};

/** The derived copies each purpose's videos get.*/
export const VIDEO_DERIVATIVES: {
  readonly [P in FilePurpose]?: readonly VideoDerivativeKind[];
} = {
  /** An entry's video: the copy people watch, and its poster. */
  entry_video: ["video_mp4", "video_poster"],
};

/** The stored types the media processor decodes. */
const IMAGE_TYPES: ReadonlySet<string> = new Set<SniffedImageType>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/**
 * The derivatives a clean file gets, by its purpose and stored type: none
 * for a non-image type or a purpose that
 * registered none.
 */
export function derivativeKindsFor({
  purpose,
  contentType,
}: {
  purpose: FilePurpose;
  contentType: string;
}): readonly DerivativeKind[] {
  if (!IMAGE_TYPES.has(normaliseContentType(contentType))) return [];
  return Object.hasOwn(IMAGE_DERIVATIVES, purpose)
    ? (IMAGE_DERIVATIVES[purpose] ?? [])
    : [];
}

const VIDEO_TYPES: ReadonlySet<string> = new Set(VIDEO_CONTENT_TYPES);

/**
 * The derivatives a clean video gets, by its purpose and stored type: none
 * for a type that isn't a video or a purpose that registered none.
 */
export function videoDerivativeKindsFor({
  purpose,
  contentType,
}: {
  purpose: FilePurpose;
  contentType: string;
}): readonly VideoDerivativeKind[] {
  if (!VIDEO_TYPES.has(normaliseContentType(contentType))) return [];
  return Object.hasOwn(VIDEO_DERIVATIVES, purpose)
    ? (VIDEO_DERIVATIVES[purpose] ?? [])
    : [];
}

/**
 * Whether a clean file's original bytes should be auto-oriented and stripped
 * of EXIF/IPTC/XMP/GPS metadata in the image media job: true for any purpose
 * that accepts raster/HEIF images when the stored type is one of those types.
 */
export function stripsOriginalImage({
  purpose,
  contentType,
}: {
  purpose: FilePurpose;
  contentType: string;
}): boolean {
  const normalised = normaliseContentType(contentType);
  if (!IMAGE_TYPES.has(normalised)) return false;
  if (!Object.hasOwn(PURPOSE_RULES, purpose)) return false;
  return (PURPOSE_RULES[purpose].contentTypes as readonly string[]).includes(
    normalised
  );
}

/**
 * The media job a clean file gets: an image's (sharp, for derivatives and/or
 * stripping metadata from private originals), a video's (ffmpeg), an essay
 * PDF's (Poppler), or none, when it is ready as stored.
 */
export function mediaJobFor(file: {
  purpose: FilePurpose;
  contentType: string;
}): "image" | "video" | "pdf" | null {
  if (derivativeKindsFor(file).length > 0 || stripsOriginalImage(file)) {
    return "image";
  }
  if (videoDerivativeKindsFor(file).length > 0) return "video";
  if (
    file.purpose === "entry_document" &&
    normaliseContentType(file.contentType) === "application/pdf"
  )
    return "pdf";
  return null;
}

/** "" or one lower-case folder ending in "/", as storage-key.ts makes. */
const PREFIX = /^(?:[a-z0-9-]+\/)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * `<prefix>derived/<fileId>/<kind>.<ext>` (`.webp` for an image's copies,
 * `.mp4` and `.jpg` for a video's): one folder per file, so deleting a
 * file's derivatives is one deletePrefix. Built only from the prefix, the
 * file's UUID and the kind, never from anything the uploader sent.
 */
export function derivativeKeyFor({
  prefix,
  fileId,
  kind,
}: {
  prefix: string;
  fileId: string;
  kind: StoredDerivativeKind;
}): string {
  if (!PREFIX.test(prefix)) {
    throw new Error(`Not a storage prefix: ${JSON.stringify(prefix)}`);
  }
  if (!UUID.test(fileId)) {
    throw new Error(`Not a file id: ${JSON.stringify(fileId)}`);
  }
  return `${prefix}derived/${fileId}/${kind}.${derivativeExtension(kind)}`;
}
