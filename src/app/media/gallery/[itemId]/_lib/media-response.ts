import type { GalleryMediaResult } from "@/server/modules/gallery";

const PRIVACY_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
} as const;

const POSITIVE_INT = /^[1-9]\d*$/;

export type GalleryMediaReader = {
  readGalleryMedia: (input: {
    itemId: string;
    size?: "thumb";
    asset?: "video" | "poster";
    page?: number;
  }) => Promise<GalleryMediaResult>;
};

export async function galleryMediaResponse(
  api: GalleryMediaReader,
  itemId: string,
  request: Request
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const size = params.get("size");
  const asset = params.get("asset");
  const pageParam = params.get("page");

  const selectorCount =
    Number(size !== null) + Number(asset !== null) + Number(pageParam !== null);
  if (selectorCount > 1) {
    return new Response(null, { status: 404, headers: PRIVACY_HEADERS });
  }
  if (size !== null && size !== "thumb") {
    return new Response(null, { status: 404, headers: PRIVACY_HEADERS });
  }
  if (asset !== null && asset !== "video" && asset !== "poster") {
    return new Response(null, { status: 404, headers: PRIVACY_HEADERS });
  }
  let page: number | undefined;
  if (pageParam !== null) {
    if (!POSITIVE_INT.test(pageParam)) {
      return new Response(null, { status: 404, headers: PRIVACY_HEADERS });
    }
    const parsed = Number(pageParam);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      return new Response(null, { status: 404, headers: PRIVACY_HEADERS });
    }
    page = parsed;
  }

  const media = await api.readGalleryMedia({
    itemId,
    ...(size === "thumb" ? { size } : {}),
    ...(asset !== null ? { asset } : {}),
    ...(page !== undefined ? { page } : {}),
  });
  if (!media.ok) {
    return new Response(null, { status: 404, headers: PRIVACY_HEADERS });
  }
  if (media.kind === "redirect") {
    return new Response(null, {
      status: 302,
      headers: {
        ...PRIVACY_HEADERS,
        "Referrer-Policy": "no-referrer",
        Location: media.url,
      },
    });
  }
  return new Response(media.body, {
    status: 200,
    headers: {
      ...PRIVACY_HEADERS,
      "Content-Type": media.contentType,
      "Content-Length": String(media.sizeBytes),
      "Content-Disposition": "inline",
    },
  });
}
