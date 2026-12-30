// Where the helper stays away: private or serious pages, and ones where
// something is being paid, agreed to or judged. /admin and the sign-in pages
// never mount it at all.

const AWAY_FROM = [
  "/safeguarding",
  "/consent",
  "/withdraw",
  "/guardian-withdrawal",
  "/receipts",
  "/invitations",
  "/feedback",
  "/donate/checkout",
  "/donate/thank-you",
  "/account/auctions",
  "/judge",
  "/admin",
];

/** Steps of longer paths, e.g. /institution/registrations/<ref>/pay. */
const AWAY_STEPS = new Set([
  "consents",
  "conduct",
  "pay",
  "payments",
  "receipt",
  "school-round",
]);

export function helperStaysAway(pathname: string): boolean {
  return (
    AWAY_FROM.some(
      (path) => pathname === path || pathname.startsWith(`${path}/`)
    ) || pathname.split("/").some((step) => AWAY_STEPS.has(step))
  );
}
