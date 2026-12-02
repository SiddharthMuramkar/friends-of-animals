import type { NextRequest, NextResponse } from "next/server";

import { publicEventSlugLookup } from "@/app/(public)/events/_lib/public-reads";
import { publicAuctionLot } from "@/app/(public)/auctions/_lib/public-lot";
import { adoptableSlugLookup } from "@/app/(public)/adopt/_lib/public-slugs";
import { publicPostSlugLookup } from "@/app/(public)/blog/_lib/public-slugs";
import { publishedSlugLookup } from "@/app/(public)/competitions/_lib/public-reader";
import { publicListingSlugLookup } from "@/app/(public)/ngos/_lib/public-slugs";
import { createProxy } from "@/request-proxy";

// The logic lives in src/request-proxy.ts; this file wires it to the
// database and tells Next which paths it runs on.
const handle = createProxy({
  isPublishedCompetitionSlug: publishedSlugLookup,
  isPublicPostSlug: publicPostSlugLookup,
  isPublicListingSlug: publicListingSlugLookup,
  isAdoptableSlug: adoptableSlugLookup,
  isPublicAuctionLot: publicAuctionLot,
  isPublicEventSlug: publicEventSlugLookup,
  isPublicGalleryItem: async (itemId) => {
    const { as } = await import("@/server/app");
    const { PUBLIC_READER } =
      await import("@/app/(public)/competitions/_lib/public-reader");
    return (await as(PUBLIC_READER).getPublicGalleryItem({ itemId })) !== null;
  },
});

export function proxy(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}

export const config = {
  matcher: [
    "/verify",
    "/verify/:path*",
    "/blog/:slug",
    "/competitions/:slug",
    "/account",
    "/account/:path*",
    "/admin",
    "/admin/:path*",
    "/auth",
    "/auth/:path*",
    "/clubs/:path*",
    "/dashboard",
    "/dashboard/:path*",
    "/institution",
    "/institution/:path*",
    "/institutions/register",
    "/institutions/register/:path*",
    "/participant",
    "/participant/:path*",
    "/guardian",
    "/guardian/:path*",
    "/ngos/:slug",
    "/adopt/:slug",
    "/auctions/:lotCode",
    "/events/:slug",
    "/gallery",
    "/gallery/:path*",
    "/gallery-report/:path*",
    "/ngos/register/:path*",
    "/judge",
    "/judge/:path*",
    "/organisation",
    "/organisation/:path*",
    "/consent/:path*",
    "/donate/checkout/:path*",
  ],
};
