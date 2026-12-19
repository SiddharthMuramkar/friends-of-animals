import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { authorize } from "../../access/can";
import {
  GALLERY_MEDIA_KINDS,
  galleryItem,
  type GalleryItemRow,
  type GalleryMediaKind,
} from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import { ObjectMissingError } from "../../ports/storage";
import type { EssayBody } from "../../rich-text/essay";
import { DOWNLOAD_URL_TTL_SECONDS } from "../files/use-cases/delivery";
import {
  eligibleEntry,
  liveGallerySource,
  liveGallerySources,
  type LiveGallerySource,
} from "./evidence";

export const galleryPath = (itemId: string) => `/gallery/${itemId}`;
export const galleryMediaPath = (itemId: string) => `/media/gallery/${itemId}`;
export const galleryThumbnailPath = (itemId: string) =>
  `${galleryMediaPath(itemId)}?size=thumb`;
export const galleryVideoPath = (itemId: string) =>
  `${galleryMediaPath(itemId)}?asset=video`;
export const galleryVideoPosterPath = (itemId: string) =>
  `${galleryMediaPath(itemId)}?asset=poster`;
export const galleryPdfPagePath = (itemId: string, page: number) =>
  `${galleryMediaPath(itemId)}?page=${page}`;

const EXCERPT_SEGMENTER = new Intl.Segmenter("en-IN", {
  granularity: "grapheme",
});
const CARD_EXCERPT_LIMIT = 280;

export function buildEssayExcerpt(
  body: EssayBody,
  maxGraphemes = CARD_EXCERPT_LIMIT
): string {
  const flat = body.paragraphs
    .map((lines) => lines.join(" "))
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();
  const graphemes = [...EXCERPT_SEGMENTER.segment(flat)].map((s) => s.segment);
  if (graphemes.length <= maxGraphemes) return flat;
  const sliced = graphemes.slice(0, maxGraphemes).join("").trimEnd();
  const lastSpace = sliced.lastIndexOf(" ");
  const boundary = lastSpace > Math.floor(maxGraphemes * 0.6) ? lastSpace : -1;
  return `${(boundary > 0 ? sliced.slice(0, boundary) : sliced).trimEnd()}…`;
}

export async function galleryRow(
  ctx: Pick<UseCaseContext, "db">,
  itemId: string
) {
  if (!z.uuid().safeParse(itemId).success) return null;
  const [row] = await ctx.db
    .select()
    .from(galleryItem)
    .where(eq(galleryItem.id, itemId));
  return row ?? null;
}

type PublicGalleryItemBase = {
  itemId: string;
  title: string;
  story: string;
  competition: { name: string; slug: string };
  category: string;
  discipline: LiveGallerySource["facts"]["entry"]["discipline"];
  recognition: LiveGallerySource["award"];
  credit: LiveGallerySource["credit"];
};

export type PublicGalleryItem =
  | (PublicGalleryItemBase & {
      mediaKind: "image";
      image: {
        url: string;
        thumbnailUrl: string;
        width: number;
        height: number;
        sampleIllustration: boolean;
      };
    })
  | (PublicGalleryItemBase & {
      mediaKind: "video";
      video: {
        url: string;
        posterUrl: string;
        width: number;
        height: number;
        posterWidth: number;
        posterHeight: number;
        durationMs: number | null;
      };
    })
  | (PublicGalleryItemBase & {
      mediaKind: "essay_pdf";
      essayPdf: {
        pageCount: number;
        pages: {
          page: number;
          url: string;
          width: number;
          height: number;
        }[];
      };
    })
  | (PublicGalleryItemBase & {
      mediaKind: "typed_essay";
      typedEssay: {
        body: EssayBody;
        excerpt: string;
      };
    });

function formatPublicGalleryItem(
  row: GalleryItemRow,
  source: LiveGallerySource
): PublicGalleryItem {
  const base: PublicGalleryItemBase = {
    itemId: row.id,
    title: row.title,
    story: row.story,
    competition: {
      name: source.facts.competition.name,
      slug: source.facts.competition.slug,
    },
    category: source.facts.category,
    discipline: source.facts.entry.discipline,
    recognition: source.award,
    credit: source.credit,
  };
  switch (source.media.mediaKind) {
    case "image":
      return {
        ...base,
        mediaKind: "image",
        image: {
          url: galleryMediaPath(row.id),
          thumbnailUrl: galleryThumbnailPath(row.id),
          width: source.media.image.width,
          height: source.media.image.height,
          sampleIllustration: source.media.image.sampleIllustration,
        },
      };
    case "video":
      return {
        ...base,
        mediaKind: "video",
        video: {
          url: galleryVideoPath(row.id),
          posterUrl: galleryVideoPosterPath(row.id),
          width: source.media.video.width,
          height: source.media.video.height,
          posterWidth: source.media.poster.width,
          posterHeight: source.media.poster.height,
          durationMs: source.media.video.durationMs,
        },
      };
    case "essay_pdf":
      return {
        ...base,
        mediaKind: "essay_pdf",
        essayPdf: {
          pageCount: source.media.pages.length,
          pages: source.media.pages.map((p) => ({
            page: p.page,
            url: galleryPdfPagePath(row.id, p.page),
            width: p.width,
            height: p.height,
          })),
        },
      };
    case "typed_essay":
      return {
        ...base,
        mediaKind: "typed_essay",
        typedEssay: {
          body: source.media.essay,
          excerpt: buildEssayExcerpt(source.media.essay),
        },
      };
  }
}

async function toPublic(ctx: UseCaseContext, row: GalleryItemRow) {
  const source = await liveGallerySource(ctx, row);
  return source ? formatPublicGalleryItem(row, source) : null;
}

export type GalleryFilters = {
  competition?: string;
  discipline?: string;
  category?: string;
  recognition?: string;
  mediaKind?: string;
  cursor?: string;
};

export async function listPublicGallery(
  ctx: UseCaseContext,
  input: GalleryFilters = {},
  options: { featured?: boolean; limit?: number } = {}
) {
  await authorize(ctx, "gallery.read_published");
  const limit = options.limit ?? 24;
  const items: PublicGalleryItem[] = [];
  const competitions = new Map<string, PublicGalleryItem["competition"]>();
  const disciplines = new Set<PublicGalleryItem["discipline"]>();
  const categories = new Set<string>();
  const recognitions = new Set<string>();
  const mediaKinds = new Set<GalleryMediaKind>();
  const after = z.uuid().safeParse(input.cursor).success
    ? input.cursor?.toLowerCase()
    : undefined;
  let cursor: string | undefined;
  // Facets are global, not derived from the current page or its filters.
  // Use the exact live projection gate for both, retaining only distinct
  // public values and one page of items. Featured artwork needs no facets.
  const collectFacets = !options.featured;
  const batchSize = collectFacets ? 500 : Math.max(limit * 2, 12);
  while (collectFacets || items.length <= limit) {
    const rows = await ctx.db
      .select()
      .from(galleryItem)
      .where(
        and(
          eq(galleryItem.status, "published"),
          eq(galleryItem.reviewed, true),
          options.featured ? eq(galleryItem.featured, true) : undefined,
          cursor ? lt(galleryItem.id, cursor) : undefined
        )
      )
      .orderBy(desc(galleryItem.id))
      .limit(batchSize);
    if (rows.length === 0) break;
    const sources = await liveGallerySources(ctx, rows);
    for (const row of rows) {
      if (!collectFacets && items.length > limit) break;
      const source = sources.get(row.id);
      if (!source) continue;
      const item = formatPublicGalleryItem(row, source);
      const recognition = item.recognition?.value ?? "none";
      if (collectFacets) {
        competitions.set(item.competition.slug, item.competition);
        disciplines.add(item.discipline);
        categories.add(item.category);
        recognitions.add(recognition);
        mediaKinds.add(item.mediaKind);
      }
      if (
        items.length <= limit &&
        (!after || item.itemId < after) &&
        (!input.competition || item.competition.slug === input.competition) &&
        (!input.discipline || item.discipline === input.discipline) &&
        (!input.category || item.category === input.category) &&
        (!input.recognition || recognition === input.recognition) &&
        (!input.mediaKind || item.mediaKind === input.mediaKind)
      )
        items.push(item);
    }
    if (rows.length < batchSize) break;
    cursor = rows.at(-1)?.id;
  }
  return {
    items: items.slice(0, limit),
    nextCursor: items.length > limit ? items[limit - 1]!.itemId : null,
    facets: {
      competition: [...competitions.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug)
      ),
      discipline: [...disciplines].sort(),
      category: [...categories].sort(),
      recognition: [...recognitions].sort(),
      mediaKind: GALLERY_MEDIA_KINDS.filter((kind) => mediaKinds.has(kind)),
    },
  };
}

export async function featuredGalleryItems(ctx: UseCaseContext) {
  return (await listPublicGallery(ctx, {}, { featured: true, limit: 3 })).items;
}

export async function getPublicGalleryItem(
  ctx: UseCaseContext,
  input: { itemId: string }
) {
  await authorize(ctx, "gallery.read_published");
  const row = await galleryRow(ctx, input.itemId);
  return row ? toPublic(ctx, row) : null;
}

export type GalleryMediaRequest = {
  itemId: string;
  size?: "thumb";
  asset?: "video" | "poster";
  page?: number;
};

export type GalleryMediaResult =
  | {
      ok: true;
      kind: "stream";
      body: ReadableStream<Uint8Array>;
      contentType: string;
      sizeBytes: number;
    }
  | {
      ok: true;
      kind: "redirect";
      url: string;
      contentType: string;
      sizeBytes: number;
    }
  | { ok: false; error: "not_found" };

async function streamObject(
  ctx: Pick<UseCaseContext, "storage">,
  asset: { bucket: string; key: string; contentType: string; sizeBytes: number }
): Promise<GalleryMediaResult> {
  try {
    const body = await ctx.storage.read({
      bucket: asset.bucket,
      key: asset.key,
    });
    return {
      ok: true,
      kind: "stream",
      body,
      contentType: asset.contentType,
      sizeBytes: asset.sizeBytes,
    };
  } catch (error) {
    if (error instanceof ObjectMissingError)
      return { ok: false, error: "not_found" };
    throw error;
  }
}

async function redirectVideoObject(
  ctx: Pick<UseCaseContext, "storage">,
  itemId: string,
  video: {
    bucket: string;
    key: string;
    contentType: "video/mp4";
    sizeBytes: number;
  }
): Promise<GalleryMediaResult> {
  const stored = await ctx.storage.head({
    bucket: video.bucket,
    key: video.key,
  });
  if (!stored) return { ok: false, error: "not_found" };
  const { url } = await ctx.storage.presignGet({
    bucket: video.bucket,
    key: video.key,
    expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
    contentType: video.contentType,
    disposition: "inline",
    filename: `foa-gallery-${itemId}.mp4`,
  });
  return {
    ok: true,
    kind: "redirect",
    url,
    contentType: video.contentType,
    sizeBytes: video.sizeBytes,
  };
}

export async function readGalleryMedia(
  ctx: UseCaseContext,
  input: GalleryMediaRequest
): Promise<GalleryMediaResult> {
  await authorize(ctx, "gallery.read_published");
  const missing = { ok: false, error: "not_found" } as const;
  const selectorCount =
    Number(input.size !== undefined) +
    Number(input.asset !== undefined) +
    Number(input.page !== undefined);
  if (selectorCount > 1) return missing;

  const row = await galleryRow(ctx, input.itemId);
  const source = row && (await liveGallerySource(ctx, row));
  if (!row || !source) return missing;

  if (input.asset === "video") {
    if (source.media.mediaKind !== "video") return missing;
    return redirectVideoObject(ctx, row.id, source.media.video);
  }
  if (input.asset === "poster") {
    if (source.media.mediaKind !== "video") return missing;
    return streamObject(ctx, source.media.poster);
  }
  if (input.page !== undefined) {
    if (
      source.media.mediaKind !== "essay_pdf" ||
      !Number.isInteger(input.page) ||
      input.page < 1
    )
      return missing;
    const page = source.media.pages[input.page - 1];
    if (!page) return missing;
    return streamObject(ctx, page);
  }
  if (source.media.mediaKind !== "image") return missing;
  const image =
    input.size === undefined
      ? source.media.image
      : input.size === "thumb"
        ? source.media.thumbnail
        : null;
  if (!image) return missing;
  return streamObject(ctx, image);
}

export async function readGalleryImage(
  ctx: UseCaseContext,
  input: { itemId: string; size?: "thumb" }
) {
  const result = await readGalleryMedia(ctx, input);
  if (!result.ok || result.kind !== "stream")
    return { ok: false, error: "not_found" } as const;
  return {
    ok: true,
    body: result.body,
    contentType: result.contentType,
    sizeBytes: result.sizeBytes,
  } as const;
}

/** Staff review sees the same safe derived copy, even for a draft; never an original. */
export async function readGalleryDraftMedia(
  ctx: UseCaseContext,
  input: { itemId: string; asset?: "video" | "poster"; page?: number }
): Promise<GalleryMediaResult> {
  await authorize(ctx, "gallery.curate");
  const missing = { ok: false, error: "not_found" } as const;
  if (input.asset !== undefined && input.page !== undefined) return missing;
  const row = await galleryRow(ctx, input.itemId);
  if (!row) return missing;
  const source = await eligibleEntry(ctx, row.entryId);
  if (
    !source.eligible ||
    source.consentEventId !== row.consentEventId ||
    source.media.mediaKind !== row.mediaKind ||
    source.media.fileId !== row.fileId
  )
    return missing;

  if (input.asset === "video") {
    if (source.media.mediaKind !== "video") return missing;
    return redirectVideoObject(ctx, row.id, source.media.video);
  }
  if (input.asset === "poster") {
    if (source.media.mediaKind !== "video") return missing;
    return streamObject(ctx, source.media.poster);
  }
  if (input.page !== undefined) {
    if (
      source.media.mediaKind !== "essay_pdf" ||
      !Number.isInteger(input.page) ||
      input.page < 1
    )
      return missing;
    const page = source.media.pages[input.page - 1];
    if (!page) return missing;
    return streamObject(ctx, page);
  }
  if (source.media.mediaKind !== "image" || !source.media.image) return missing;
  return streamObject(ctx, source.media.image);
}

/** Backwards-compatible wrapper for image draft previews. */
export async function readGalleryDraftImage(
  ctx: UseCaseContext,
  input: { itemId: string }
) {
  const result = await readGalleryDraftMedia(ctx, input);
  if (!result.ok || result.kind !== "stream")
    return { ok: false, error: "not_found" } as const;
  return {
    ok: true,
    body: result.body,
    contentType: result.contentType,
    sizeBytes: result.sizeBytes,
  } as const;
}
