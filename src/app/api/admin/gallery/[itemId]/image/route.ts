import { connection } from "next/server";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";

const POSITIVE_INT = /^[1-9]\d*$/;

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/admin/gallery/[itemId]/image">
) {
  await connection();
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
    "X-Content-Type-Options": "nosniff",
  };
  const params = new URL(request.url).searchParams;
  const asset = params.get("asset");
  const pageParam = params.get("page");
  if (asset !== null && pageParam !== null) {
    return new Response(null, { status: 404, headers });
  }
  if (asset !== null && asset !== "video" && asset !== "poster") {
    return new Response(null, { status: 404, headers });
  }
  let page: number | undefined;
  if (pageParam !== null) {
    if (!POSITIVE_INT.test(pageParam)) {
      return new Response(null, { status: 404, headers });
    }
    const parsed = Number(pageParam);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      return new Response(null, { status: 404, headers });
    }
    page = parsed;
  }
  try {
    const media = await as(await currentActor()).readGalleryDraftMedia({
      itemId: (await ctx.params).itemId,
      ...(asset !== null ? { asset } : {}),
      ...(page !== undefined ? { page } : {}),
    });
    if (!media.ok) return new Response(null, { status: 404, headers });
    if (media.kind === "redirect") {
      return new Response(null, {
        status: 302,
        headers: {
          ...headers,
          "Referrer-Policy": "no-referrer",
          Location: media.url,
        },
      });
    }
    return new Response(media.body, {
      headers: {
        ...headers,
        "Content-Type": media.contentType,
        "Content-Length": String(media.sizeBytes),
      },
    });
  } catch (error) {
    if (error instanceof DomainError)
      return new Response(null, { status: 403, headers });
    throw error;
  }
}
