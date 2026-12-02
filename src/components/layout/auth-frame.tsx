import { ArrowLeft } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { HeaderHeightSync } from "@/components/header-height-sync";
import { Logo } from "@/components/logo";
import { SiteLink } from "@/components/site/site-link";
import { SkipLink } from "@/components/site/skip-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { ROUTES } from "@/lib/routes";

import { PageMain } from "./page-main";

export async function AuthFrame({ children }: { children: ReactNode }) {
  const [t, tn, tc] = await Promise.all([
    getTranslations("auth.frame"),
    getTranslations("nav"),
    getTranslations("common"),
  ]);

  return (
    <>
      <header className="border-b border-border bg-background">
        <SkipLink targetId="auth-main">{tc("skipLink")}</SkipLink>
        <HeaderHeightSync />
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <SiteLink
            href={ROUTES.home.path}
            aria-label={tn("homeLink")}
            className="min-w-0 rounded-xl"
          >
            <Logo className="h-10 w-auto max-w-full sm:h-12" />
          </SiteLink>
          <div className="flex flex-wrap items-center gap-2">
            <SiteLink
              href={ROUTES.home.path}
              className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-semibold text-link hover:bg-surface-muted"
            >
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
              {t("backHome")}
            </SiteLink>
            <ThemeToggle
              labels={{
                toDark: tc("theme.toDark"),
                toLight: tc("theme.toLight"),
                dark: tc("theme.dark"),
                light: tc("theme.light"),
              }}
            />
          </div>
        </div>
      </header>
      <PageMain id="auth-main" className="bg-surface-muted">
        {children}
      </PageMain>
      <footer className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 text-sm text-ink-muted sm:px-6">
          <p className="text-ink-muted">{tc("siteName")}</p>
          <nav aria-label={t("supportLinks")}>
            <ul className="flex flex-wrap gap-x-5">
              {(["privacy", "terms", "contact"] as const).map((id) => (
                <li key={id}>
                  <SiteLink
                    href={ROUTES[id].path}
                    className="inline-flex min-h-11 items-center text-ink-muted underline-offset-4 hover:text-ink hover:underline"
                  >
                    {tn(`links.${id}`)}
                  </SiteLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </footer>
    </>
  );
}

/** One compact surface for primary authentication and second-factor checks. */
export function AuthCard({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  lead: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-6 sm:py-12">
      <div className="rounded-3xl border border-border bg-surface p-5 shadow-warm sm:p-8">
        <header className="mb-6">
          <p className="mb-2 text-sm font-semibold text-ink-muted">{eyebrow}</p>
          <h1 className="text-h2 leading-tight font-extrabold text-ink">
            {title}
          </h1>
          <p className="mt-3 text-ink-muted">{lead}</p>
        </header>
        {children}
      </div>
    </div>
  );
}
