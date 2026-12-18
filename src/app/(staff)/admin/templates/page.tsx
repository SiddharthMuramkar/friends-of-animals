import { BadgeCheck, CircleSlash, Search } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { inputStyles } from "@/components/form";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { PhoneDisclosure } from "@/components/site/phone-disclosure";
import { Section } from "@/components/site/section";
import { messages } from "@/i18n/messages";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { secondFactorPath } from "@/lib/second-factor-routes";
import { cn } from "@/lib/utils";
import { as, currentActor } from "@/server/app";

import { Denied } from "./_components/denied";
import { groupTemplates, readTemplateQuery } from "./_lib/groups";
import { nameOr, type NameTree } from "./_lib/labels";
import { unlessRefused } from "./_lib/refusal";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminTemplates.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type SearchParams = PageProps<"/admin/templates">["searchParams"];

export default async function Page({
  searchParams,
}: PageProps<"/admin/templates">) {
  const t = await getTranslations("adminTemplates");
  return (
    <Section hue="teal" tone="tint" width="wide" className="pt-10 sm:pt-14">
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="teal"
        title={t("title")}
        lead={t("lead")}
      />
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{t("loading")}</p>}
      >
        <Templates searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

const CARD =
  "min-w-0 rounded-2xl border border-border bg-surface-muted p-4 sm:rounded-3xl sm:border-2 sm:bg-surface sm:p-5 sm:shadow-warm lg:p-6";

async function Templates({ searchParams }: { searchParams: SearchParams }) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const [t, loaded, params] = await Promise.all([
    getTranslations("adminTemplates"),
    unlessRefused(() => as(actor).listMessageTemplates()),
    searchParams,
  ]);
  const query = readTemplateQuery(params);
  if (!loaded.ok) {
    // Staff short of their second step enter it, then come back.
    const returnTo = query
      ? `${APP_ROUTES.adminTemplates}?q=${encodeURIComponent(query)}`
      : APP_ROUTES.adminTemplates;
    const lift = secondFactorPath(loaded.refusal, returnTo);
    if (lift) redirect(lift);
    return <Denied className="mt-8" />;
  }
  const templates = loaded.value;

  const eventNames: NameTree = messages.adminTemplates.events;
  const keyNames: NameTree = messages.adminTemplates.keys;
  const groupNames: Record<string, string> =
    messages.adminTemplates.list.groups;
  const hasQuery = query.length > 0;
  const { groups, matchedCount } = groupTemplates(templates, {
    query,
    keyNames,
    eventNames,
    groupNames,
  });

  const sentWhen = (events: string[]) => {
    const names = events.map((type) => nameOr(eventNames, type));
    if (names.length === 0) return t("notSent");
    const joined = names
      .slice(1)
      .reduce((first, second) => t("eventsJoin", { first, second }), names[0]!);
    return t("sentWhen", { events: joined });
  };

  return (
    <div className="mt-8 min-w-0">
      {/* Block: before Safari 17 <search> is an unknown, inline element. */}
      <search
        aria-label={t("filter.landmark")}
        className={cn("block min-w-0", !hasQuery && "lg:hidden")}
      >
        <form
          method="get"
          action={APP_ROUTES.adminTemplates}
          className="flex min-w-0 flex-col gap-3 rounded-3xl border-2 border-border bg-surface p-4 shadow-warm sm:flex-row sm:items-end sm:p-5"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label
              htmlFor="templates-q"
              className="text-sm font-semibold text-ink"
            >
              {t("filter.label")}
            </label>
            <input
              key={query}
              id="templates-q"
              name="q"
              type="search"
              defaultValue={query}
              placeholder={t("filter.placeholder")}
              maxLength={100}
              autoComplete="off"
              spellCheck={false}
              className={cn(inputStyles, "min-w-0")}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className={buttonStyles({ variant: "primary" })}
            >
              <Search aria-hidden="true" />
              {t("filter.submit")}
            </button>
            {hasQuery ? (
              <ButtonLink href={APP_ROUTES.adminTemplates} variant="quiet">
                {t("filter.clear")}
              </ButtonLink>
            ) : null}
          </div>
        </form>
      </search>

      <section
        aria-labelledby="templates-list"
        className={cn("mt-8 min-w-0", !hasQuery && "lg:mt-0")}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <SectionHeading id="templates-list" title={t("listTitle")} />
          <p className={cn("text-sm text-ink-muted", !hasQuery && "lg:hidden")}>
            {hasQuery
              ? t("list.filteredSummary", { count: matchedCount, query })
              : t("list.summary", {
                  count: templates.length,
                  groups: groups.length,
                })}
          </p>
        </div>

        {groups.length === 0 ? (
          <p className="mt-5 rounded-3xl border-2 border-border bg-surface p-5 text-ink">
            {t("list.empty", { query })}
          </p>
        ) : (
          <ul className="mt-5 flex flex-col gap-3 lg:gap-8">
            {groups.map((group, index) => (
              <li key={`${group.id}-${query}`} className="min-w-0">
                <PhoneDisclosure
                  defaultOpen={hasQuery || index === 0}
                  className="min-w-0 max-lg:rounded-3xl max-lg:border-2 max-lg:border-border max-lg:bg-surface"
                  panelClassName="max-lg:px-[min(1.25rem,8%)] max-lg:pt-1 max-lg:pb-5"
                  summary={
                    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <span className="font-bold text-ink wrap-anywhere">
                        {group.label}
                      </span>
                      <span className="text-sm font-normal text-ink-muted">
                        {t("list.groupCount", {
                          count: group.templates.length,
                        })}
                      </span>
                    </span>
                  }
                  desktopHeader={
                    <p className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <span className="text-h4 font-bold text-ink wrap-anywhere">
                        {group.label}
                      </span>
                      <span className="text-sm text-ink-muted">
                        {t("list.groupCount", {
                          count: group.templates.length,
                        })}
                      </span>
                    </p>
                  }
                >
                  <ul className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-2 lg:mt-0">
                    {group.templates.map((template) => {
                      const name = nameOr(keyNames, template.key);
                      return (
                        <li key={template.key} className={CARD}>
                          <h3 className="text-lead font-bold text-ink wrap-anywhere">
                            {name}
                          </h3>
                          <p className="mt-1 font-mono text-sm text-ink-muted wrap-anywhere">
                            {template.key}
                          </p>
                          <p className="mt-3 text-ink wrap-anywhere">
                            {sentWhen(template.events)}
                          </p>
                          <ul className="mt-4 flex flex-col gap-2">
                            {template.channels.map((channel) => (
                              <li
                                key={channel.channel}
                                className="flex min-w-0 flex-wrap items-center gap-2"
                              >
                                <span className="font-semibold text-ink">
                                  {t(`channels.${channel.channel}`)}
                                </span>
                                <span className="text-ink-muted">
                                  {t("version", { version: channel.version })}
                                </span>
                                {channel.channel === "sms" ? (
                                  channel.dltTemplateId ? (
                                    <Chip
                                      tone="green"
                                      icon={<BadgeCheck aria-hidden="true" />}
                                    >
                                      {t("registered")}
                                    </Chip>
                                  ) : (
                                    <Chip
                                      icon={<CircleSlash aria-hidden="true" />}
                                    >
                                      {t("unregistered")}
                                    </Chip>
                                  )
                                ) : null}
                              </li>
                            ))}
                          </ul>
                          <ButtonLink
                            href={`${APP_ROUTES.adminTemplates}/${encodeURIComponent(template.key)}`}
                            variant="secondary"
                            className="mt-5"
                          >
                            <span aria-hidden="true">{t("edit")}</span>
                            <span className="sr-only">
                              {t("editLabel", { name })}
                            </span>
                          </ButtonLink>
                        </li>
                      );
                    })}
                  </ul>
                </PhoneDisclosure>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
