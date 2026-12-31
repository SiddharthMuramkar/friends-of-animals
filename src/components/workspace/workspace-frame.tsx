import { getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";

import { HelperSlot } from "@/components/helper/helper-slot";
import { HeaderHeightSync } from "@/components/header-height-sync";
import { InboxBadge } from "@/components/inbox-badge";
import { PageMain } from "@/components/layout/page-main";
import { SignOutButton } from "@/components/layout/sign-out-button";
import { Logo } from "@/components/logo";
import { SiteLink } from "@/components/site/site-link";
import { SkipLink } from "@/components/site/skip-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";

import type { WorkspaceGroup } from "./active-link";
import { DesktopWorkspaceNav, MobileWorkspaceNav } from "./workspace-nav";

export async function WorkspaceFrame({
  children,
  kind,
  groups = [],
  authenticated = true,
}: {
  children: ReactNode;
  kind: "member" | "staff";
  groups?: WorkspaceGroup[];
  authenticated?: boolean;
}) {
  const [t, tc, admin] = await Promise.all([
    getTranslations("workspace"),
    getTranslations("common"),
    getTranslations("admin.nav"),
  ]);
  const title = t(kind === "staff" ? "staffTitle" : "memberTitle");
  const label = kind === "staff" ? admin("label") : t("memberNav");
  const mainId = kind === "staff" ? "staff-main" : "workspace-main";
  const signOut = authenticated ? <SignOutButton className="w-full" /> : null;
  return (
    <div
      data-workspace-frame
      className="order-2 flex min-w-0 flex-1 flex-col bg-background text-ink"
    >
      <header
        data-workspace-header
        className="sticky top-0 z-40 border-b border-border bg-surface"
        style={{ viewTransitionName: "site-header" }}
      >
        <SkipLink targetId={mainId}>{tc("skipLink")}</SkipLink>
        <HeaderHeightSync />
        <div className="mx-auto flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 sm:px-6">
          {groups.length ? (
            <MobileWorkspaceNav
              groups={groups}
              label={label}
              menu={t("menu")}
              closeMenu={t("closeMenu")}
            >
              {signOut}
            </MobileWorkspaceNav>
          ) : null}
          <SiteLink
            href={authenticated ? APP_ROUTES.dashboard : "/"}
            aria-label={authenticated ? t("links.dashboard") : t("homeLink")}
            className="shrink-0 rounded-md transition-[opacity,scale] duration-150 active:opacity-80 motion-safe:active:scale-[0.98]"
            prefetch={false}
          >
            <Logo className="h-10 w-auto object-contain" />
          </SiteLink>
          <p className="hidden min-w-0 border-s border-border ps-3 text-sm font-bold text-ink wrap-anywhere sm:block">
            {title}
          </p>
          <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
            {authenticated ? (
              <Suspense fallback={null}>
                <InboxBadge />
              </Suspense>
            ) : null}
            <ThemeToggle
              className="max-sm:px-2 [&_span_span[aria-hidden=true]]:max-sm:hidden"
              labels={{
                toDark: tc("theme.toDark"),
                toLight: tc("theme.toLight"),
                dark: tc("theme.dark"),
                light: tc("theme.light"),
              }}
            />
            {authenticated ? (
              <div className="hidden lg:block">{signOut}</div>
            ) : null}
          </div>
        </div>
      </header>
      <div className="flex min-w-0 flex-1">
        {groups.length ? (
          <DesktopWorkspaceNav groups={groups} label={label} />
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <PageMain id={mainId} className="min-w-0">
            {children}
          </PageMain>
          <footer className="border-t border-border bg-surface px-4 py-3 sm:px-6">
            <nav
              aria-label={t("footer")}
              className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm"
            >
              <SiteLink
                href="/"
                className="inline-flex min-h-11 items-center font-semibold text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline active:opacity-80"
              >
                {t("website")}
              </SiteLink>
              <SiteLink
                href={ROUTES.help.path}
                className="inline-flex min-h-11 items-center text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline active:opacity-80"
              >
                {t("help")}
              </SiteLink>
              <SiteLink
                href={ROUTES.contact.path}
                className="inline-flex min-h-11 items-center text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline active:opacity-80"
              >
                {t("contact")}
              </SiteLink>
              <SiteLink
                href={ROUTES.privacy.path}
                className="inline-flex min-h-11 items-center text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline active:opacity-80"
              >
                {t("privacy")}
              </SiteLink>
              <SiteLink
                href={ROUTES.safeguarding.path}
                className="inline-flex min-h-11 items-center text-ink-muted underline-offset-4 hover:text-ink hover:underline active:text-ink active:underline active:opacity-80"
              >
                {t("safeguarding")}
              </SiteLink>
            </nav>
          </footer>
        </div>
      </div>
      {authenticated && kind === "member" ? <HelperSlot /> : null}
    </div>
  );
}
