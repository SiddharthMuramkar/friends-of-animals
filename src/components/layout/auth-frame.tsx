import { ArrowLeft } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { HeaderHeightSync } from "@/components/header-height-sync";
import { Logo } from "@/components/logo";
import { SiteLink } from "@/components/site/site-link";
import { SkipLink } from "@/components/site/skip-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

import { PageMain } from "./page-main";

export async function AuthFrame({ children }: { children: ReactNode }) {
  const [t, tn, tc] = await Promise.all([
    getTranslations("auth.frame"),
    getTranslations("nav"),
    getTranslations("common"),
  ]);

  return (
    <>
      <header className="bg-surface-muted">
        <SkipLink targetId="auth-main">{tc("skipLink")}</SkipLink>
        <HeaderHeightSync />
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <SiteLink
            href={ROUTES.home.path}
            aria-label={tn("homeLink")}
            className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-ink-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
            {tc("siteName")}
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
      </header>
      <PageMain id="auth-main" className="flex flex-col bg-surface-muted">
        {children}
      </PageMain>
      <footer className="border-t border-border bg-surface-muted">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 text-sm text-ink-muted sm:px-6">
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
  showLogo = true,
  companion,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lead: ReactNode;
  showLogo?: boolean;
  companion?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-[27rem] px-4 py-6 sm:my-auto sm:py-10",
        companion && "pt-14 sm:pt-16"
      )}
    >
      <div className="relative rounded-3xl border border-border bg-surface p-5 shadow-warm sm:p-8">
        {companion ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-6 bottom-full w-14 translate-y-[6px] select-none sm:w-16"
          >
            {companion}
          </div>
        ) : null}
        <header className="mb-6 text-center">
          {showLogo ? (
            <div className="mb-5 flex justify-center">
              <Logo className="h-12 w-auto max-w-full sm:h-14" />
            </div>
          ) : null}
          {eyebrow ? (
            <p className="mb-1.5 text-xs font-semibold tracking-wide text-ink-faint uppercase">
              {eyebrow}
            </p>
          ) : null}
          <h1 className="text-h3 leading-tight font-extrabold text-ink">
            {title}
          </h1>
          <p className="mt-2 text-sm text-ink-muted">{lead}</p>
        </header>
        {children}
      </div>
    </div>
  );
}
