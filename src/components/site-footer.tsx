import { getTranslations } from "next-intl/server";
import { cacheLife } from "next/cache";

import { LivingIllustration } from "@/components/art/living-illustration";
import { Logo } from "@/components/logo";
import { SiteLink } from "@/components/site/site-link";
import { TileDivider } from "@/components/site/tile";
import { siteArtIfMade } from "@/lib/art";
import {
  FOOTER_COLUMNS,
  FOOTER_UTILITY_GROUPS,
  footerRoutes,
  type RouteId,
} from "@/lib/routes";
import { isSampleContentEnabled } from "@/lib/site";

// Reading the clock during prerendering needs a cache boundary under Cache
// Components; the year is refreshed daily.
async function currentYear() {
  "use cache";
  cacheLife("days");
  return new Date().getFullYear();
}

const LINK =
  "inline-flex min-h-9 max-w-full items-center py-1.5 text-sm wrap-anywhere text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline pointer-coarse:min-h-11";

export async function SiteFooter() {
  const t = await getTranslations("footer");
  const tn = await getTranslations("nav");
  const year = await currentYear();
  const linkLabel = (id: RouteId) => {
    if (
      id === "schools" ||
      id === "transparency" ||
      id === "events" ||
      id === "safeguarding"
    ) {
      return t(`links.${id}`);
    }
    return tn(`links.${id}`);
  };

  return (
    <footer className="mt-auto border-t border-border bg-surface-muted">
      <div className="mx-auto max-w-7xl px-4 pt-12 pb-8 sm:px-6">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-12">
          <div className="max-w-md">
            <SiteLink
              href="/"
              aria-label={tn("homeLink")}
              className="inline-block rounded-xl active:opacity-80"
            >
              <Logo className="h-14 w-auto" />
            </SiteLink>
            <p className="mt-4 text-ink-muted">{t("about")}</p>
          </div>

          <nav aria-label={t("navLabel")} className="min-w-0">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] content-start gap-x-6 gap-y-6 lg:grid-cols-4">
              {FOOTER_COLUMNS.map((group) => (
                <div key={group}>
                  <h2 className="font-sans text-base font-bold wrap-anywhere">
                    {t(`groups.${group}`)}
                  </h2>
                  <ul className="mt-2">
                    {footerRoutes(group).map((route) => (
                      <li key={route.id}>
                        <SiteLink href={route.path} className={LINK}>
                          {linkLabel(route.id)}
                        </SiteLink>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </nav>
        </div>

        {/* On a phone the last links wrap before the cat below. */}
        <div className="mt-8 flex flex-col gap-3 border-t border-border pt-6">
          {FOOTER_UTILITY_GROUPS.map((group) => (
            <div
              key={group}
              className="flex flex-wrap items-baseline gap-x-5 gap-y-0.5 last:pr-[96px] sm:last:pr-0"
            >
              <h2 className="font-sans text-sm font-bold wrap-anywhere text-ink">
                {t(`groups.${group}`)}
              </h2>
              <ul className="flex flex-wrap gap-x-5 gap-y-0.5">
                {footerRoutes(group).map((route) => (
                  <li key={route.id}>
                    <SiteLink href={route.path} className={LINK}>
                      {linkLabel(route.id)}
                    </SiteLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* The street cat naps on the divider and wakes as the footer comes
            into view. It sits to the right, where the links leave room; at
            tablet widths (sm to lg) the link columns fill the row, so it
            stays away. Sized in px, so enlarged text, which grows the links,
            never grows it into them; it never takes a click either. The
            wrapper hides it: a display utility on the drawing itself would
            lose to its own display: block. It stays away from /safeguarding
            too (globals.css, data-footer-cat): no play beside the
            helplines. Once awake she licks her paw, when that is drawn. */}
        <div className="relative mt-12">
          <div data-footer-cat className="sm:hidden lg:block">
            <LivingIllustration
              id="living-cat"
              trigger="arrive"
              encore={siteArtIfMade("living-cat-lick")}
              className="pointer-events-none absolute right-1 bottom-1/2 w-[80px] translate-y-[3px] sm:right-4 sm:w-[96px]"
            />
          </div>
          <TileDivider />
        </div>

        <div className="mt-6 flex flex-col gap-2 text-sm text-ink-muted sm:flex-row sm:items-start sm:justify-between">
          <p className="text-ink-muted">{t("copyright", { year })}</p>
          {isSampleContentEnabled() ? (
            <p className="max-w-xl text-ink-muted sm:text-right">
              {t("sampleNote")}
            </p>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
