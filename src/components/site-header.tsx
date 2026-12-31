import { UserRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { Suspense } from "react";

import { HeaderHeightSync } from "@/components/header-height-sync";
import { Logo } from "@/components/logo";
import { ButtonLink } from "@/components/site/button-link";
import { SiteLink } from "@/components/site/site-link";
import { SkipLink } from "@/components/site/skip-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { APP_ROUTES } from "@/lib/app-routes";
import { PRIMARY_NAV, ROUTES } from "@/lib/routes";
import { hasSessionCookie } from "@/server/identity/session-cookie";

import { DesktopNav, MobileMenu } from "./header-nav";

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
      className="inline-flex min-h-11 max-w-full items-center justify-center gap-1.5 rounded-xl px-2 font-semibold text-ink liquid-glass-pill select-none transition-[color,background-color,box-shadow,opacity,scale] duration-150 active:bg-black/10 dark:active:bg-white/10 active:opacity-85 motion-safe:active:scale-[0.98] sm:min-w-34 sm:px-3 lg:px-2.5 xl:px-3"
    >
      <UserRound aria-hidden="true" className="size-5 shrink-0" />
      <span className="wrap-anywhere text-sm sm:text-base">{label}</span>
    </SiteLink>
  );
}

/** Session-dependent navigation is one stable action, rather than several
 * independently streamed role buttons that change the header's width. The
 * cookie's presence decides: public pages never refresh a session, so asking
 * for a live one would show "Sign in" to someone whose access token has run
 * out. The dashboard refreshes it, or asks them to sign in. */
async function AccountAction({ labels }: { labels: AccountLabels }) {
  const signedIn = hasSessionCookie(await headers());
  return <AccountLink labels={labels} signedIn={signedIn} />;
}

export async function SiteHeader({
  anonymous = false,
}: { anonymous?: boolean } = {}) {
  const t = await getTranslations("nav");
  const tc = await getTranslations("common");
  const items = PRIMARY_NAV.map(({ id, route }) => ({
    href: route.path,
    label: t(`primary.${id}`),
  }));
  const account = { signIn: t("links.signIn"), workspace: t("workspace") };
  const menu = {
    items,
    donateHref: ROUTES.donate.path,
    labels: {
      home: t("homeLink"),
      menu: t("menu"),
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
      className="sticky top-0 z-40 liquid-glass-bar"
    >
      {/* Keep skip link in the banner after the safeguarding quick exit. */}
      <SkipLink>{tc("skipLink")}</SkipLink>
      <HeaderHeightSync />
      <div className="relative z-1 mx-auto flex min-h-18 max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:gap-4 sm:px-6 lg:gap-2 xl:gap-4">
        <SiteLink
          href="/"
          aria-label={t("homeLink")}
          className="mr-auto min-w-0 rounded-xl transition-[opacity,scale] duration-150 active:opacity-80 motion-safe:active:scale-[0.98] lg:mr-0 xl:mr-2"
        >
          <Logo className="h-10 w-auto max-w-full object-contain object-left sm:h-12" />
        </SiteLink>
        <DesktopNav items={items} label={t("label")} />
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:ml-auto sm:gap-2 lg:gap-1.5 xl:gap-2">
          {anonymous ? (
            <AccountLink labels={account} />
          ) : (
            <Suspense fallback={<AccountLink labels={account} />}>
              <AccountAction labels={account} />
            </Suspense>
          )}
          <ButtonLink
            href={ROUTES.donate.path}
            className="max-sm:hidden shadow-[inset_0_1px_0_oklch(100%_0_0/32%),0_4px_14px_-4px_oklch(49.5%_0.257_268/35%)] dark:shadow-[inset_0_1px_0_oklch(100%_0_0/28%),0_4px_16px_-4px_oklch(64.5%_0.189_268/38%)]"
          >
            {t("donate")}
          </ButtonLink>
          <ThemeToggle
            className="max-sm:hidden"
            surface="glass"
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
