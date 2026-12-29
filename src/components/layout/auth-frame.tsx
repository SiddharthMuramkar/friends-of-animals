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
            className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full px-3 text-sm font-semibold wrap-anywhere text-ink-muted select-none transition-[color,background-color,opacity,scale] duration-150 hover:bg-surface hover:text-ink active:bg-surface active:text-ink active:opacity-85 dark:active:bg-surface-raised motion-safe:active:scale-[0.98]"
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
      <PageMain
        id="auth-main"
        className="relative isolate flex flex-col bg-surface-muted bg-[radial-gradient(48rem_30rem_at_50%_38%,color-mix(in_oklch,var(--color-yellow-100)_65%,transparent),transparent_72%)] dark:bg-[radial-gradient(48rem_30rem_at_50%_38%,color-mix(in_oklch,var(--color-yellow-950)_42%,transparent),transparent_72%)]"
      >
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
                    className="inline-flex min-h-11 items-center text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline active:opacity-80"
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
        "mx-auto w-full max-w-[28rem] px-[min(1rem,3.5vw)] py-6 sm:my-auto sm:py-10",
        companion && "pt-14 sm:pt-16"
      )}
    >
      <div className="relative">
        {companion ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-6 bottom-full z-10 w-[64px] translate-y-[6px] select-none sm:w-[72px]"
          >
            {companion}
          </div>
        ) : null}
        <div className="overflow-hidden rounded-3xl border border-border bg-surface shadow-warm">
          <div
            aria-hidden="true"
            className="grid h-[3px] grid-cols-3 opacity-90 dark:opacity-80"
          >
            <span className="bg-red-600" />
            <span className="bg-green-500" />
            <span className="bg-blue-700" />
          </div>
          <div className="px-[min(1.5rem,5vw)] py-6 sm:px-[min(2rem,6vw)] sm:py-8">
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
      </div>
    </div>
  );
}
