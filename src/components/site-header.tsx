import { UserRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { HeaderHeightSync } from "@/components/header-height-sync";
import { Logo } from "@/components/logo";
import { ButtonLink } from "@/components/site/button-link";
import { SiteLink } from "@/components/site/site-link";
import { SkipLink } from "@/components/site/skip-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { APP_ROUTES } from "@/lib/app-routes";
import { NAV_GROUPS, ROUTES } from "@/lib/routes";
import { currentActor } from "@/server/app";

import { DesktopNav, DesktopNavView, MobileMenu } from "./header-nav";

type AccountLabels = { signIn: string; workspace: string };

function AccountLink({
  labels,
  signedIn = false,
}: {
  labels: AccountLabels;
  signedIn?: boolean;
}) {
  const label = signedIn ? labels.workspace : labels.signIn;
  return (
    <SiteLink
      href={signedIn ? APP_ROUTES.dashboard : ROUTES.signIn.path}
      className="inline-flex min-h-11 max-w-full items-center justify-center gap-1.5 rounded-xl px-2 font-semibold text-ink hover:bg-surface-muted sm:min-w-34 sm:px-3"
    >
      <UserRound aria-hidden="true" className="size-5 shrink-0" />
      <span className="wrap-anywhere text-sm sm:text-base">{label}</span>
    </SiteLink>
  );
}

/** Session-dependent navigation is one stable action, rather than several
 * independently streamed role buttons that change the header's width. */
async function AccountAction({ labels }: { labels: AccountLabels }) {
  const actor = await currentActor();
  return <AccountLink labels={labels} signedIn={actor.kind === "user"} />;
}

export async function SiteHeader({
  anonymous = false,
}: { anonymous?: boolean } = {}) {
  const t = await getTranslations("nav");
  const tc = await getTranslations("common");
  const groups = NAV_GROUPS.map((group) => ({
    id: group.id,
    label: t(`groups.${group.id}`),
    items: group.routes.map((route) => ({
      href: route.path,
      label: t(`links.${route.id}`),
    })),
  }));
  const account = { signIn: t("links.signIn"), workspace: t("workspace") };
  const menu = {
    groups,
    donateHref: ROUTES.donate.path,
    labels: {
      menu: t("menu"),
      title: t("menuTitle"),
      close: t("closeMenu"),
      nav: t("label"),
      donate: t("donate"),
      theme: tc("theme.switch"),
    },
  };

  return (
    <header
      data-site-header
      style={{ viewTransitionName: "site-header" }}
      className="sticky top-0 z-40 border-b border-border bg-background"
    >
      {/* Keep skip link in the banner after the safeguarding quick exit. */}
      <SkipLink>{tc("skipLink")}</SkipLink>
      <HeaderHeightSync />
      <div className="mx-auto flex min-h-18 max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:gap-4 sm:px-6">
        <SiteLink
          href="/"
          aria-label={t("homeLink")}
          className="mr-auto min-w-0 rounded-xl lg:mr-2"
        >
          <Logo className="h-10 w-auto max-w-full object-contain object-left sm:h-12" />
        </SiteLink>
        <Suspense
          fallback={
            <DesktopNavView
              groups={groups}
              label={t("label")}
              pathname={null}
            />
          }
        >
          <DesktopNav groups={groups} label={t("label")} />
        </Suspense>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:ml-auto sm:gap-2">
          {anonymous ? (
            <AccountLink labels={account} />
          ) : (
            <Suspense fallback={<AccountLink labels={account} />}>
              <AccountAction labels={account} />
            </Suspense>
          )}
          <ButtonLink href={ROUTES.donate.path} className="max-sm:hidden">
            {t("donate")}
          </ButtonLink>
          <ThemeToggle
            className="max-sm:hidden"
            labels={{
              toDark: tc("theme.toDark"),
              toLight: tc("theme.toLight"),
              dark: tc("theme.dark"),
              light: tc("theme.light"),
            }}
          />
          <MobileMenu {...menu} />
        </div>
      </div>
    </header>
  );
}
