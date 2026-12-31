import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import {
  CERTIFICATE_VERIFY_PREFIX,
  GALLERY_REPORT_PREFIX,
  CONSENT_LINK_PREFIX,
  DONATION_CHECKOUT_PREFIX,
  SIGNED_IN_PREFIXES,
} from "./src/lib/app-routes";
import { productionSiteOrigin } from "./src/lib/canonical-site";
import { cspHeaderRules } from "./src/lib/csp";
import { cspContext } from "./src/lib/csp-sources";
import { robotsHeaders } from "./src/lib/indexing";
import {
  checkoutPageHeaders,
  consentLinkHeaders,
  directorySearchHeaders,
  securityHeaders,
} from "./src/lib/security-headers";
import { unconfirmedFactsWarning } from "./src/lib/site";
import { HOSTED_IMAGE_JOB_PATH } from "./src/worker-media/process-media";

// Production ships without the organisation facts FOA hasn't confirmed
// (owner's decision, 2026-11-21): pages leave them out, and the build log
// names them.
const factsWarning = unconfirmedFactsWarning();
if (factsWarning) console.warn(factsWarning);

// FOA's other domains. Google sign-in only works on the canonical host.
const OTHER_HOSTS = [
  "foaglobal.org",
  "www.foaglobal.org",
  "friendsofanimals.online",
  "www.friendsofanimals.online",
];

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/queues/media": [
      HOSTED_IMAGE_JOB_PATH,
      "public/brand/foa-logo-watermark.png",
      "public/brand/foa-logo-watermark-white.png",
      "public/brand/foa-logo-watermark-black.png",
      "public/brand/apple-touch-icon.png",
    ],
  },
  // No `X-Powered-By: Next.js` header.
  poweredByHeader: false,
  // Consent bearer URLs and bound action arguments are private, including
  // the render-path timing recorded by the development request logger.
  logging: false,
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    // AVIF first, WebP fallback; next/image picks per the Accept header.
    formats: ["image/avif", "image/webp"],
    qualities: [75, 85],
  },
  redirects() {
    const rules: Awaited<ReturnType<NonNullable<NextConfig["redirects"]>>> = [];
    if (process.env.APP_ENV === "production") {
      const origin = productionSiteOrigin(process.env.APP_URL);
      if (origin) {
        rules.push({
          source: "/:path*",
          destination: `${origin}/:path*`,
          permanent: true,
          // Next treats host values as regular expressions.
          has: [{ type: "host", value: "friends-of-animals\\.vercel\\.app" }],
        });
        for (const host of OTHER_HOSTS) {
          // Never a loop, should one of them become the canonical host.
          if (host === new URL(origin).hostname) continue;
          rules.push({
            // Webhooks and health checks don't follow redirects, so the API
            // keeps answering on every host.
            source: "/:path((?!api/).*)",
            destination: `${origin}/:path`,
            permanent: true,
            has: [{ type: "host", value: host.replaceAll(".", "\\.") }],
          });
        }
      }
    }
    rules.push({
      source: "/participate",
      destination: "/competitions",
      statusCode: 301,
    });
    return rules;
  },
  // The security headers on every route, HTML and static assets alike,
  // with the pay page's two overrides after them; the public CSP
  // outside the signed-in tree, whose nonce CSP comes from src/proxy.ts;
  // and X-Robots-Tag: noindex on every response outside production.
  // All are evaluated at build time, so APP_ENV must be set for
  // `next build` (Vercel sets it).
  headers() {
    return [
      { source: "/:path*", headers: securityHeaders(process.env.APP_ENV) },
      ...checkoutPageHeaders(),
      ...directorySearchHeaders(),
      ...consentLinkHeaders(),
      ...cspHeaderRules(cspContext(), [
        ...SIGNED_IN_PREFIXES,
        CERTIFICATE_VERIFY_PREFIX,
        GALLERY_REPORT_PREFIX,
        CONSENT_LINK_PREFIX,
        DONATION_CHECKOUT_PREFIX,
      ]),
      ...robotsHeaders(),
    ];
  },
};

export default withNextIntl(nextConfig);
