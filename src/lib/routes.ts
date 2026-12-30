/**
 * The one registry of public routes. The header, footer and sitemap read it,
 * so navigation links to implemented public destinations. Labels live in
 * messages/en-IN/nav.json under nav.links.<id>. Pages
 * behind sign-in are in src/lib/app-routes.ts.
 */

/** Section colour each page leans on. */
export type SectionHue =
  | "multi"
  | "red"
  | "green"
  | "blue"
  | "yellow"
  | "teal"
  | "pink"
  | "neutral";

export type PrimaryNavId =
  | "takePart"
  | "adopt"
  | "animalHelp"
  | "gallery"
  | "stories"
  | "about";
export type FooterColumn = "takePart" | "animals" | "organisation" | "more";
export type FooterUtilityGroup = "support" | "policies";
export type FooterGroup = FooterColumn | FooterUtilityGroup;

type RouteDef = {
  path: `/${string}`;
  hue: SectionHue;
  footer?: FooterGroup;
  /** In sitemap.xml, with this fixed last-modified date (no clock at build). */
  sitemap?: { updated: string; priority: number };
  /** Hidden from navigation and the sitemap; not served in production. */
  nonProduction?: true;
};

const UPDATED = "2026-11-18";

const DEFINITIONS = {
  home: { path: "/", hue: "multi", sitemap: { updated: UPDATED, priority: 1 } },
  competitions: {
    path: "/competitions",
    hue: "pink",
    footer: "takePart",
    sitemap: { updated: UPDATED, priority: 0.9 },
  },
  competition: { path: "/competitions/[slug]", hue: "pink" },
  competitionResults: { path: "/competitions/[slug]/results", hue: "pink" },
  guardianWithdrawal: { path: "/guardian-withdrawal", hue: "teal" },
  schools: {
    path: "/schools",
    hue: "green",
    footer: "takePart",
    sitemap: { updated: UPDATED, priority: 0.8 },
  },
  /** A printable lesson on street animals; needs no account. */
  classPack: {
    path: "/schools/class-pack",
    hue: "green",
    footer: "takePart",
    sitemap: { updated: "2026-12-30", priority: 0.7 },
  },
  gallery: {
    path: "/gallery",
    hue: "pink",
    footer: "takePart",
    sitemap: { updated: "2026-11-25", priority: 0.8 },
  },
  galleryItem: { path: "/gallery/[itemId]", hue: "pink" },
  galleryReport: { path: "/gallery/[itemId]/report", hue: "pink" },
  stories: {
    path: "/blog",
    hue: "yellow",
    footer: "takePart",
    sitemap: { updated: UPDATED, priority: 0.7 },
  },
  story: { path: "/blog/[slug]", hue: "yellow" },
  /** What to do and who to call; works without JavaScript and on paper. */
  hurtAnimal: {
    path: "/hurt-animal",
    hue: "red",
    footer: "animals",
    sitemap: { updated: "2026-12-30", priority: 0.9 },
  },
  /** Adoptable animals from verified directory listings.*/
  adopt: {
    path: "/adopt",
    hue: "green",
    footer: "animals",
    sitemap: { updated: "2026-11-24", priority: 0.7 },
  },
  adoptionStories: {
    path: "/adopt/stories",
    hue: "green",
    footer: "animals",
    sitemap: { updated: "2026-11-25", priority: 0.5 },
  },
  adoptable: { path: "/adopt/[slug]", hue: "green" },
  /** The NGO directory's search; listings are /ngos/<slug>. */
  ngos: {
    path: "/ngos",
    hue: "green",
    footer: "animals",
    sitemap: { updated: "2026-11-24", priority: 0.6 },
  },
  awareness: {
    path: "/awareness",
    hue: "teal",
    footer: "animals",
    sitemap: { updated: UPDATED, priority: 0.8 },
  },
  about: {
    path: "/about",
    hue: "blue",
    footer: "organisation",
    sitemap: { updated: UPDATED, priority: 0.8 },
  },
  impact: {
    path: "/impact",
    hue: "teal",
    footer: "organisation",
    sitemap: { updated: UPDATED, priority: 0.5 },
  },
  transparency: {
    path: "/transparency",
    hue: "teal",
    footer: "organisation",
    sitemap: { updated: "2026-11-25", priority: 0.7 },
  },
  events: {
    path: "/events",
    hue: "green",
    footer: "more",
    sitemap: { updated: "2026-11-25", priority: 0.8 },
  },
  event: { path: "/events/[slug]", hue: "green" },
  auctions: {
    path: "/auctions",
    hue: "yellow",
    footer: "more",
    sitemap: { updated: "2026-11-25", priority: 0.6 },
  },
  auctionLot: { path: "/auctions/[lotCode]", hue: "yellow" },
  /** The site guide (src/content/help/guide.ts). */
  help: {
    path: "/help",
    hue: "blue",
    footer: "more",
    sitemap: { updated: "2026-12-30", priority: 0.7 },
  },
  contact: {
    path: "/contact",
    hue: "neutral",
    footer: "more",
    sitemap: { updated: UPDATED, priority: 0.6 },
  },
  safeguarding: {
    path: "/safeguarding",
    hue: "neutral",
    footer: "more",
    sitemap: { updated: UPDATED, priority: 0.5 },
  },
  safeguardingReport: {
    path: "/safeguarding/report",
    hue: "neutral",
    sitemap: { updated: "2026-11-22", priority: 0.5 },
  },
  safeguardingReportSent: { path: "/safeguarding/report/sent", hue: "neutral" },
  donate: {
    path: "/donate",
    hue: "red",
    footer: "support",
    sitemap: { updated: UPDATED, priority: 0.7 },
  },
  verify: { path: "/verify", hue: "green", footer: "support" },
  receiptRequest: { path: "/receipts/request", hue: "red", footer: "support" },
  signIn: { path: "/sign-in", hue: "blue", footer: "support" },
  credits: {
    path: "/credits",
    hue: "neutral",
    footer: "support",
    sitemap: { updated: UPDATED, priority: 0.2 },
  },
  pricing: {
    path: "/pricing",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.3 },
  },
  terms: {
    path: "/terms",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.3 },
  },
  privacy: {
    path: "/privacy",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.3 },
  },
  refunds: {
    path: "/refunds",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.3 },
  },
  childProtection: {
    path: "/child-protection-policy",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.4 },
  },
  styleguide: { path: "/styleguide", hue: "multi", nonProduction: true },
  signUp: { path: "/sign-up", hue: "blue" },
} as const satisfies Record<string, RouteDef>;

export type RouteId = keyof typeof DEFINITIONS;
export type PublicRoute = RouteDef & { id: RouteId };

export const ROUTES = Object.fromEntries(
  Object.entries(DEFINITIONS).map(([id, def]) => [id, { id, ...def }])
) as { [K in RouteId]: (typeof DEFINITIONS)[K] & { id: K } };

const list: PublicRoute[] = Object.values(ROUTES);

/** Flat primary navigation shared by desktop and mobile menus. Donate and Sign
 * in sit alongside as separate header actions. Labels live under
 * nav.primary.<id> in messages/en-IN/nav.json. */
export const PRIMARY_NAV = [
  { id: "takePart", route: ROUTES.competitions },
  { id: "adopt", route: ROUTES.adopt },
  { id: "animalHelp", route: ROUTES.ngos },
  { id: "gallery", route: ROUTES.gallery },
  { id: "stories", route: ROUTES.stories },
  { id: "about", route: ROUTES.about },
] as const satisfies readonly {
  id: PrimaryNavId;
  route: PublicRoute;
}[];

export const FOOTER_COLUMNS: readonly FooterColumn[] = [
  "takePart",
  "animals",
  "organisation",
  "more",
];

export const FOOTER_UTILITY_GROUPS: readonly FooterUtilityGroup[] = [
  "support",
  "policies",
];

export const FOOTER_GROUPS: readonly FooterGroup[] = [
  ...FOOTER_COLUMNS,
  ...FOOTER_UTILITY_GROUPS,
];

export function footerRoutes(group: FooterGroup): PublicRoute[] {
  return list.filter((r) => r.footer === group);
}

export function sitemapRoutes(): (PublicRoute & {
  updated: string;
  priority: number;
})[] {
  return list.flatMap((r) =>
    r.sitemap && !r.nonProduction ? [{ ...r, ...r.sitemap }] : []
  );
}

/** Concrete href for a dynamic route, e.g. routeHref("story", "kolam"). */
export function slugHref(
  id: "competition" | "competitionResults" | "story" | "adoptable" | "event",
  slug: string
): string {
  return ROUTES[id].path.replace("[slug]", encodeURIComponent(slug));
}
