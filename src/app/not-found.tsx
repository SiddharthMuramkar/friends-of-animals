import { getTranslations } from "next-intl/server";

import { Logo } from "@/components/logo";
import { PageMain } from "@/components/layout/page-main";
import { SiteLink } from "@/components/site/site-link";
import { SkipLink } from "@/components/site/skip-link";
import { ROUTES } from "@/lib/routes";

import { NotFoundContent } from "./_not-found/page-content";

export { generateMetadata } from "./_not-found/page-content";

/** Unmatched routes bypass route groups. Keep this fallback compact: Next
 * includes the root not-found boundary with every route, including sign-in.
 */
export default async function NotFound() {
  const [t, tc] = await Promise.all([
    getTranslations("nav"),
    getTranslations("common"),
  ]);
  return (
    <>
      <header className="border-b border-border bg-background">
        <SkipLink targetId="not-found-main">{tc("skipLink")}</SkipLink>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <SiteLink
            href="/"
            aria-label={t("homeLink")}
            className="rounded-lg active:opacity-80"
          >
            <Logo className="h-11 w-auto" />
          </SiteLink>
          <SiteLink
            href={ROUTES.signIn.path}
            className="rounded-lg px-3 py-2 font-semibold text-link wrap-anywhere active:bg-surface-muted active:text-link-hover active:opacity-80"
          >
            {t("links.signIn")}
          </SiteLink>
        </div>
      </header>
      <PageMain id="not-found-main">
        <NotFoundContent />
      </PageMain>
      <footer className="border-t border-border bg-surface-muted">
        <nav
          aria-label={t("label")}
          className="mx-auto flex max-w-7xl flex-wrap gap-6 px-4 py-6 text-sm sm:px-6"
        >
          {(["contact", "safeguarding", "privacy"] as const).map((id) => (
            <SiteLink
              key={id}
              href={ROUTES[id].path}
              className="text-link underline active:text-link-hover active:opacity-80"
            >
              {t(`links.${id}`)}
            </SiteLink>
          ))}
        </nav>
      </footer>
    </>
  );
}
