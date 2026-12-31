import type { NextRequest, NextResponse } from "next/server";

import type { SlugLookup } from "@/app/(public)/competitions/_lib/slug-lookup";
import { createProxy } from "@/request-proxy";
import { appEnv } from "@/lib/site";

// The logic lives in src/request-proxy.ts; this file wires it to the
// database and tells Next which paths it runs on.
//
// Each lookup loads the database and the application layer on first use,
// not when the proxy starts: most matched paths (the signed-in tree, the
// donation checkout) only read the session cookie, and on Vercel the proxy
// is its own function, so every module loaded here lengthens its cold start
// The memo inside each lookup module still lives for the instance.
const lazy =
  (load: () => Promise<SlugLookup>): SlugLookup =>
  async (slug) =>
    (await load())(slug);

const handle = createProxy({
  refreshSignInSession: async (sealed) => {
    // The local/CI capture fake lives in the application process.
    if (appEnv() !== "production") return { status: "valid" };
    const { productionDeps } = await import("@/server/deps");
    const { refreshWorkosCookie } = await import("@/server/identity/session");
    return refreshWorkosCookie(productionDeps(), sealed);
  },
  isPublishedCompetitionSlug: lazy(
    async () =>
      (await import("@/app/(public)/competitions/_lib/public-reader"))
        .publishedSlugLookup
  ),
  isPublicPostSlug: lazy(
    async () =>
      (await import("@/app/(public)/blog/_lib/public-slugs"))
        .publicPostSlugLookup
  ),
  isPublicListingSlug: lazy(
    async () =>
      (await import("@/app/(public)/ngos/_lib/public-slugs"))
        .publicListingSlugLookup
  ),
  isAdoptableSlug: lazy(
    async () =>
      (await import("@/app/(public)/adopt/_lib/public-slugs"))
        .adoptableSlugLookup
  ),
  isPublicAuctionLot: lazy(
    async () =>
      (await import("@/app/(public)/auctions/_lib/public-lot")).publicAuctionLot
  ),
  isPublicEventSlug: lazy(
    async () =>
      (await import("@/app/(public)/events/_lib/public-reads"))
        .publicEventSlugLookup
  ),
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
    "/api/files/:path*",
    "/api/certificates/:path*",
    "/api/admin/:path*",
    "/api/assistant",
    "/api/assistant/:path*",
  ],
};
