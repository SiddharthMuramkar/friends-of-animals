import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { UmamiAnalytics } from "@/components/analytics/umami-analytics";
import { HistoryScrollGuard } from "@/components/site/history-scroll-guard";
import { JsonLd } from "@/components/site/json-ld";
import { siteUrl } from "@/env";
import { LOCALE } from "@/i18n/formats";
import { fontVariables } from "@/lib/fonts";
import {
  DEFAULT_SOCIAL_IMAGE,
  organizationJsonLd,
  TITLE_TEMPLATE,
} from "@/lib/seo";
import { SITE } from "@/lib/site";
import { THEME_COLORS, themeScript } from "@/lib/theme";

import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  return {
    // Social previews need absolute URLs; relative ones resolve against it.
    metadataBase: siteUrl(),
    title: { default: SITE.name, template: TITLE_TEMPLATE },
    description: t("tagline"),
    openGraph: {
      type: "website",
      siteName: SITE.name,
      locale: "en_IN",
      title: SITE.name,
      description: t("tagline"),
      images: [DEFAULT_SOCIAL_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: SITE.name,
      description: t("tagline"),
      images: [DEFAULT_SOCIAL_IMAGE],
    },
    icons: {
      // Only the ICO: its frames are hinted per size (scripts/brand-logo.ts),
      // and browsers prefer an SVG over it when both are offered.
      icon: [{ url: "/favicon.ico?v=4", sizes: "16x16 24x24 32x32 48x48" }],
      apple: "/brand/apple-touch-icon.png",
    },
  };
}

export default async function RootLayout({ children, exit }: LayoutProps<"/">) {
  const t = await getTranslations("common");
  return (
    // The theme script changes the class before hydration.
    <html
      lang={LOCALE}
      className={fontVariables}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        {/* The toolbar colour follows the site theme, not the OS setting, so
            it lives here rather than in Next's per-route viewport metadata,
            and the theme script and toggle keep it in step. */}
        <meta name="theme-color" content={THEME_COLORS.light} />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        {/* The @exit slot (Quick exit on /safeguarding) comes first in tab
            order, before the skip link and header (GOV.UK "Exit this page").
            CSS order puts it back under the header; body is its sticky
            containing block, so it stays on screen over the footer too.
            The slot gets an element of its own because Next keeps the
            slot's last pages in hidden <Activity> boundaries, and a
            navigation before React has hydrated one hides it with a walk
            that misses the boundary's end and hides every later sibling:
            the header, <main> and the footer stayed blank (React's fix,
            react/react#37814, is newer than Next 16.4.6's copy). Here the
            walk ends with the slot. `contents` keeps body as the bar's flex
            container. */}
        <div className="contents">{exit}</div>
        {/* The route groups supply their own chrome and one main landmark.
            Keep the shared body for the safeguarding bar's sticky position. */}
        <div className="contents">{children}</div>
        <HistoryScrollGuard />
        <JsonLd data={organizationJsonLd(siteUrl(), t("tagline"))} />
        <UmamiAnalytics />
      </body>
    </html>
  );
}
