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

export type NavGroup = "takePart" | "explore" | "animalHelp" | "organisation";
export type FooterGroup = NavGroup | "give" | "support" | "policies";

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
  /** The route chooser (#78): through a school, or as an individual adult. */
  participate: {
    path: "/participate",
    hue: "green",
    footer: "takePart",
    sitemap: { updated: "2026-11-22", priority: 0.7 },
  },
  schools: {
    path: "/schools",
    hue: "green",
    footer: "takePart",
    sitemap: { updated: UPDATED, priority: 0.8 },
  },
  awareness: {
    path: "/awareness",
    hue: "teal",
    footer: "explore",
    sitemap: { updated: UPDATED, priority: 0.8 },
  },
  events: {
    path: "/events",
    hue: "green",
    footer: "takePart",
    sitemap: { updated: "2026-11-25", priority: 0.8 },
  },
  event: { path: "/events/[slug]", hue: "green" },
  /** The NGO directory's search (#128); listings are /ngos/<slug>. */
  ngos: {
    path: "/ngos",
    hue: "green",
    footer: "animalHelp",
    sitemap: { updated: "2026-11-24", priority: 0.6 },
  },
  stories: {
    path: "/blog",
    hue: "yellow",
    footer: "explore",
    sitemap: { updated: UPDATED, priority: 0.7 },
  },
  story: { path: "/blog/[slug]", hue: "yellow" },
  /** Adoptable animals from verified directory listings (#129). */
  adopt: {
    path: "/adopt",
    hue: "green",
    footer: "animalHelp",
    sitemap: { updated: "2026-11-24", priority: 0.7 },
  },
  adoptionStories: {
    path: "/adopt/stories",
    hue: "green",
    footer: "animalHelp",
    sitemap: { updated: "2026-11-25", priority: 0.5 },
  },
  adoptable: { path: "/adopt/[slug]", hue: "green" },
  gallery: {
    path: "/gallery",
    hue: "pink",
    footer: "explore",
    sitemap: { updated: "2026-11-25", priority: 0.8 },
  },
  galleryItem: { path: "/gallery/[itemId]", hue: "pink" },
  galleryReport: { path: "/gallery/[itemId]/report", hue: "pink" },
  auctions: {
    path: "/auctions",
    hue: "yellow",
    footer: "give",
    sitemap: { updated: "2026-11-25", priority: 0.6 },
  },
  auctionLot: { path: "/auctions/[lotCode]", hue: "yellow" },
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
  verify: { path: "/verify", hue: "green", footer: "support" },
  receiptRequest: { path: "/receipts/request", hue: "red", footer: "support" },
  donate: {
    path: "/donate",
    hue: "red",
    footer: "give",
    sitemap: { updated: UPDATED, priority: 0.7 },
  },
  contact: {
    path: "/contact",
    hue: "neutral",
    footer: "support",
    sitemap: { updated: UPDATED, priority: 0.6 },
  },
  credits: {
    path: "/credits",
    hue: "neutral",
    footer: "support",
    sitemap: { updated: UPDATED, priority: 0.2 },
  },
  privacy: {
    path: "/privacy",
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
  safeguarding: {
    path: "/safeguarding",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.5 },
  },
  safeguardingReport: {
    path: "/safeguarding/report",
    hue: "neutral",
    sitemap: { updated: "2026-11-22", priority: 0.5 },
  },
  safeguardingReportSent: { path: "/safeguarding/report/sent", hue: "neutral" },
  childProtection: {
    path: "/child-protection-policy",
    hue: "neutral",
    footer: "policies",
    sitemap: { updated: UPDATED, priority: 0.4 },
  },
  pricing: {
    path: "/pricing",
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
  styleguide: { path: "/styleguide", hue: "multi", nonProduction: true },
  signUp: { path: "/sign-up", hue: "blue" },
  signIn: { path: "/sign-in", hue: "blue", footer: "support" },
  signUpPhone: { path: "/sign-up/phone", hue: "blue" },
  signInPhone: { path: "/sign-in/phone", hue: "blue" },
} as const satisfies Record<string, RouteDef>;

export type RouteId = keyof typeof DEFINITIONS;
export type PublicRoute = RouteDef & { id: RouteId };

export const ROUTES = Object.fromEntries(
  Object.entries(DEFINITIONS).map(([id, def]) => [id, { id, ...def }])
) as { [K in RouteId]: (typeof DEFINITIONS)[K] & { id: K } };

const list: PublicRoute[] = Object.values(ROUTES);

/** A compact, task-oriented information architecture shared by both menus.
 * Auctions sit with the creative work in Explore; Donate is a separate CTA.
 */
export const NAV_GROUPS = [
  {
    id: "takePart",
    routes: [
      ROUTES.competitions,
      ROUTES.participate,
      ROUTES.schools,
      ROUTES.events,
    ],
  },
  {
    id: "explore",
    routes: [ROUTES.awareness, ROUTES.stories, ROUTES.gallery, ROUTES.auctions],
  },
  {
    id: "animalHelp",
    routes: [ROUTES.ngos, ROUTES.adopt, ROUTES.adoptionStories],
  },
  {
    id: "organisation",
    routes: [ROUTES.about, ROUTES.impact, ROUTES.transparency, ROUTES.contact],
  },
] as const satisfies readonly {
  id: NavGroup;
  routes: readonly PublicRoute[];
}[];

export const FOOTER_GROUPS: readonly FooterGroup[] = [
  "takePart",
  "explore",
  "animalHelp",
  "organisation",
  "give",
  "support",
  "policies",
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
