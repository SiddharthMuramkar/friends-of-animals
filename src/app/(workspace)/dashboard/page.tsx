import {
  ArrowUpRight,
  CalendarDays,
  CircleHelp,
  HeartHandshake,
  UsersRound,
} from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { NextSteps } from "@/components/next-steps";
import { ButtonLink } from "@/components/site/button-link";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { getWorkspaceAccess } from "@/components/workspace/access";
import { memberNavigation } from "@/components/workspace/navigation";
import { env } from "@/env";
import {
  ADMIN_HOME,
  JUDGE_DASHBOARD,
  institutionCompetitionsPath,
  judgingGuidePath,
  myListingPath,
} from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";

import { dashboardLinks } from "./_lib/dashboard-links";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

export default async function Page() {
  const [t, next] = await Promise.all([
    getTranslations("dashboard"),
    getTranslations("nextSteps"),
  ]);
  return (
    <Section width="wide" className="pt-8 sm:pt-10">
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="blue"
        title={t("title")}
        lead={t("lead")}
      />
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{next("loading")}</p>}
      >
        <NextSteps className="mt-8" />
      </Suspense>
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{t("loading")}</p>}
      >
        <Areas />
      </Suspense>
    </Section>
  );
}

const CARD = "min-w-0 rounded-2xl border border-border bg-surface p-5 sm:p-6";
const LINK =
  "flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2 font-semibold text-ink hover:bg-surface-muted hover:text-link active:bg-surface-muted active:text-link-hover wrap-anywhere";
const GROUP_ICONS = {
  activity: CalendarDays,
  community: UsersRound,
  support: HeartHandshake,
  account: CircleHelp,
} as const;

async function Areas() {
  const [t, tw, user] = await Promise.all([
    getTranslations("dashboard"),
    getTranslations("workspace"),
    getWorkspaceAccess(),
  ]);
  if (!user) redirect(ROUTES.signIn.path);
  const { access } = user;
  const areas = dashboardLinks(access.dashboards);
  // The id only tells two schools or two organisations apart.
  const name = ({ area, id }: (typeof areas)[number]) =>
    (area === "institution" || area === "organisation") &&
    areas.filter((other) => other.area === area).length === 1
      ? t(`onlyArea.${area}`)
      : t(`areas.${area}`, { id: id ?? "" });
  const groups = memberNavigation(access, env().APP_ENV !== "production");
  const adminHome = await getTranslations("adminHome");
  const registration = await getTranslations(
    "institutionRegistration.competitions"
  );
  return (
    <div className="mt-8 flex min-w-0 flex-col gap-8">
      {areas.length > 1 ? (
        <nav aria-label={t("switcher")} className="flex flex-wrap gap-2">
          {areas.map((area) => (
            <SiteLink
              key={area.section}
              href={area.href}
              prefetch={false}
              className="inline-flex min-h-11 max-w-full items-center rounded-lg border border-border-strong bg-surface px-4 py-2 font-semibold text-ink wrap-anywhere hover:bg-surface-muted active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.98]"
            >
              {name(area)}
            </SiteLink>
          ))}
        </nav>
      ) : null}
      <section
        id="member"
        aria-labelledby="member-title"
        className="min-w-0 space-y-5"
      >
        <div>
          <SectionHeading id="member-title" title={t("areas.member")} />
          <p className="mt-2 text-ink-muted">{t("member.body")}</p>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
          {groups.flatMap((group) => {
            const title = group.title;
            if (
              title !== "activity" &&
              title !== "community" &&
              title !== "support" &&
              title !== "account"
            )
              return [];
            const Icon = GROUP_ICONS[title];
            return [
              <section
                key={title}
                className={CARD}
                aria-labelledby={`dashboard-${title}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-section-blue text-section-blue-heading">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <h3
                    id={`dashboard-${title}`}
                    className="min-w-0 text-h5 font-bold wrap-anywhere"
                  >
                    {tw(`groups.${title}`)}
                  </h3>
                </div>
                <ul className="mt-4 divide-y divide-border">
                  {group.items.map(({ href, label }) => (
                    <li key={href} className="min-w-0">
                      <SiteLink href={href} prefetch={false} className={LINK}>
                        <span className="min-w-0 wrap-anywhere">
                          {tw(`links.${label}`)}
                        </span>
                        <ArrowUpRight
                          aria-hidden="true"
                          className="size-4 shrink-0 text-ink-muted"
                        />
                      </SiteLink>
                    </li>
                  ))}
                </ul>
              </section>,
            ];
          })}
        </div>
      </section>
      <section aria-labelledby="workspace-title" className="min-w-0 space-y-4">
        <SectionHeading id="workspace-title" title={tw("groups.workspaces")} />
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <section className={CARD}>
            <h3 className="text-h5 font-bold wrap-anywhere">
              {tw("links.organisation")}
            </h3>
            <p className="mt-2 text-ink-muted">{t("organisation.body")}</p>
            <ButtonLink
              className="mt-4"
              href="/organisation"
              variant="secondary"
            >
              {t("organisation.open")}
            </ButtonLink>
          </section>
          {areas
            .filter((area) => area.area !== "member")
            .map((area) => (
              <section
                id={area.section}
                key={area.section}
                aria-labelledby={`${area.section}-title`}
                className={CARD}
              >
                <h3
                  id={`${area.section}-title`}
                  className="text-h5 font-bold wrap-anywhere"
                >
                  {name(area)}
                </h3>
                <p className="mt-2 text-ink-muted">{t(`${area.area}.body`)}</p>
                {area.area === "admin" ? (
                  <ButtonLink
                    href={ADMIN_HOME}
                    className="mt-4"
                    prefetch={false}
                  >
                    {adminHome("title")}
                  </ButtonLink>
                ) : null}
                {area.area === "judge" ? (
                  <ButtonLink
                    href={JUDGE_DASHBOARD}
                    className="mt-4"
                    variant="secondary"
                  >
                    {t("judge.rounds")}
                  </ButtonLink>
                ) : null}
                {area.area === "institution" && area.id ? (
                  <ButtonLink
                    href={institutionCompetitionsPath(area.id)}
                    className="mt-4"
                    variant="secondary"
                  >
                    {registration("entry")}
                  </ButtonLink>
                ) : null}
                {area.area === "organisation" && area.id ? (
                  <ButtonLink
                    href={myListingPath(area.id)}
                    className="mt-4"
                    variant="secondary"
                  >
                    {t("organisation.listing")}
                  </ButtonLink>
                ) : null}
              </section>
            ))}
        </div>
        {areas.some((area) => area.area === "institution") ? (
          <JudgingGuides />
        ) : null}
      </section>
    </div>
  );
}

/** The judging guides available to the institution's verified coordinator. */
async function JudgingGuides() {
  const actor = await currentActor();
  if (actor.kind !== "user") return null;
  const t = await getTranslations("judgingGuide.dashboard");
  let guides;
  try {
    guides = await as(actor).listJudgingGuides();
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") return null;
    throw error;
  }
  return (
    <section className={CARD} aria-labelledby="judging-guides">
      <h3 id="judging-guides" className="text-h5 font-bold wrap-anywhere">
        {t("title")}
      </h3>
      {guides.length === 0 ? (
        <p className="mt-2 text-ink-muted">{t("none")}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {guides.map((guide) => (
            <li key={guide.code} className="min-w-0">
              <SiteLink href={judgingGuidePath(guide.code)} className={LINK}>
                {t("item", { name: guide.name, code: guide.code })}
              </SiteLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
