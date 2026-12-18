import { ArrowDown } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Suspense } from "react";

import { SiteLink } from "@/components/site/site-link";

import { QuoteFigure } from "@/components/showcase/quote-figure";
import { CompetitionCard } from "@/components/showcase/competition-card";
import { HappyMosaic } from "@/components/showcase/happy-mosaic";
import { TwoDoors } from "@/components/showcase/two-doors";
import { ButtonLink } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { Disclosure } from "@/components/site/disclosure";
import { ExplainState } from "@/components/site/explain-state";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Photo } from "@/components/site/photo";
import { Section } from "@/components/site/section";
import { TileMarker } from "@/components/site/tile";
import type { SiteImageId } from "@/lib/images";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import { EasyRead } from "@/components/site/easy-read";
import { cn } from "@/lib/utils";
import {
  activeListClass,
  cardClass,
  CompetitionFilters,
  pastDisclosureClass,
  pastHasResultsClass,
  pastNoResultsClass,
  resultsHintClass,
} from "./_components/filters";
import { publishedCompetitions } from "./_lib/public-reads";
import { filterTokens, partitionCompetitions } from "./_lib/view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("competitions.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.competitions.path,
  });
}

const HUE = ROUTES.competitions.hue;

// Mobile-only tightening for /competitions quotes: keeps sm+ untouched.
const COMPACT_QUOTE_MD =
  "max-sm:gap-x-3 max-sm:[&>span]:size-9 max-sm:[&>span]:pt-2 max-sm:[&>span]:text-4xl max-sm:[&_blockquote_p]:text-lead max-sm:[&_figcaption]:mt-1.5";

// Four poses that are fun to draw: two dogs, two cats.
const PROMPTS = [
  ["dog-bhubaneswar-belly-up", "rolling"],
  ["kitten-tree-dingore", "tree"],
  ["dog-anjuna-beach-happy", "grin"],
  ["cat-grass-srinagar", "stretch"],
] as const satisfies readonly (readonly [SiteImageId, string])[];

/**
 * The published competitions, from the database at request time: the
 * rest of the page is prerendered and this streams into it. Drafts never
 * reach the read model.
 */
async function OpenCompetitions() {
  await connection();
  const t = await getTranslations("competitions");
  const list = await publishedCompetitions();

  if (list.length === 0)
    return (
      <ExplainState
        title={t("empty.title")}
        back={{ href: ROUTES.contact.path, label: t("empty.back") }}
        art="wait-mailbox-cat"
        className="mt-8 max-w-2xl"
      >
        <p>{t("empty.body")}</p>
      </ExplainState>
    );

  const { active, past } = partitionCompetitions(list);
  const hasFinished = past.some((c) => c.status !== "CANCELLED");
  const hasCancelled = past.some((c) => c.status === "CANCELLED");
  const pastSummaryLabel =
    hasFinished && hasCancelled
      ? t("list.pastBoth", { count: past.length })
      : hasCancelled
        ? t("list.pastCancelled", { count: past.length })
        : t("list.pastFinished", { count: past.length });

  const renderCard = (c: (typeof list)[number]) => {
    const tokens = filterTokens(c);
    return (
      <li
        key={c.slug}
        className={`${cardClass} flex min-w-0`}
        data-status={tokens.status}
        data-disciplines={tokens.disciplines}
        data-ages={tokens.ages}
        data-categories={tokens.pairs}
      >
        <CompetitionCard competition={c} className="w-full" />
      </li>
    );
  };

  const endCard = (
    <li className="flex min-w-0">
      <div className="flex w-full flex-col justify-between gap-3 rounded-3xl border-2 border-dashed border-border-strong p-4 sm:gap-6 sm:p-6">
        <div>
          <div aria-hidden="true" className="flex gap-1.5">
            <TileMarker hue="pink" />
            <TileMarker hue="yellow" />
            <TileMarker hue="teal" />
          </div>
          <h3 className="mt-3 text-h4 leading-tight sm:mt-4">
            {t("endCard.title")}
          </h3>
          <p className="mt-2 text-sm text-ink-muted sm:mt-3 sm:text-body">
            {t("endCard.body")}
          </p>
        </div>
        <SiteLink
          href={ROUTES.contact.path}
          className="inline-flex min-h-11 items-center self-start font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover"
        >
          {t("endCard.link")}
        </SiteLink>
      </div>
    </li>
  );

  return (
    <>
      <p className="mt-2.5 max-w-prose text-body text-ink-muted sm:mt-4 sm:text-lead">
        {t("list.lead")}
      </p>
      <CompetitionFilters className="mt-5 sm:mt-8">
        {active.length > 0 ? (
          <ul
            className={cn(
              activeListClass,
              "mt-4 grid grid-cols-1 gap-3.5 sm:mt-6 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3"
            )}
          >
            {active.map(renderCard)}
            {endCard}
          </ul>
        ) : null}
        {past.length > 0 ? (
          <Disclosure
            open={active.length === 0 || undefined}
            summary={
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span>{pastSummaryLabel}</span>
                {hasFinished ? (
                  <span
                    className={cn(
                      resultsHintClass,
                      "text-sm font-medium text-ink-muted"
                    )}
                  >
                    {t("list.openResultsHint")}
                  </span>
                ) : null}
              </span>
            }
            className={cn(
              active.length > 0 ? "mt-5 sm:mt-8" : "mt-4 sm:mt-6",
              pastDisclosureClass,
              hasFinished ? pastHasResultsClass : pastNoResultsClass
            )}
          >
            <ul className="mt-3 grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
              {past.map(renderCard)}
              {active.length === 0 ? endCard : null}
            </ul>
          </Disclosure>
        ) : null}
      </CompetitionFilters>
    </>
  );
}

/** Card-sized blocks while the list streams in, so the page doesn't jump. */
async function OpenCompetitionsFallback() {
  const t = await getTranslations("competitions.list");
  return (
    <output className="mt-5 block sm:mt-8">
      <span className="sr-only">{t("loading")}</span>
      <span
        aria-hidden="true"
        className="grid gap-3.5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3"
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="block h-80 rounded-3xl border-2 border-border bg-surface-muted motion-safe:animate-pulse sm:h-96"
          />
        ))}
      </span>
    </output>
  );
}

export default async function Page() {
  const [t, note] = await Promise.all([
    getTranslations("competitions"),
    getTranslations("participant.schoolNote"),
  ]);

  return (
    <>
      <Section hue={HUE} tone="tint" className="max-sm:py-7 sm:pt-14">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-6 sm:gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14">
          <div>
            <PageHeader
              eyebrow={t("hero.eyebrow")}
              tile="pink"
              title={t("hero.title")}
              lead={t("hero.lead")}
              className="max-sm:[&>h1+p]:mt-2.5 max-sm:[&>h1+p]:text-body"
            />
            <EasyRead
              label={t("easyRead")}
              className="mt-4 max-w-xl max-sm:p-3.5 max-sm:[&>div]:mt-1.5 max-sm:[&>div]:text-lead sm:mt-8"
            >
              <p>{t("hero.easy")}</p>
            </EasyRead>
            <ButtonLink href="#open" size="lg" className="mt-5 sm:mt-8">
              {t("list.title")}
              <ArrowDown aria-hidden="true" />
            </ButtonLink>
          </div>
          <Photo
            id="art-supplies-flatlay-blue"
            sizes="(min-width: 1024px) min(40vw, 512px), min(92vw, 512px)"
            preload
            frame="red"
            frameCorner="bottom-right"
            caption={t("hero.photoCaption")}
            className="aspect-16/10 sm:aspect-4/3 lg:aspect-4/5"
            figureClassName="mx-auto w-full max-w-lg"
          />
        </div>
        <QuoteFigure
          id="Q25"
          hue="pink"
          size="md"
          className={cn("mt-6 sm:mt-20", COMPACT_QUOTE_MD)}
        />
      </Section>

      {/* Drawing prompts: not sample content, so it shows in production. */}
      <Section
        labelledBy="draw-title"
        hue={HUE}
        width="wide"
        className="max-sm:py-7"
      >
        <SectionHeading
          id="draw-title"
          eyebrow={t("draw.eyebrow")}
          tile="yellow"
          title={t("draw.title")}
          lead={t("draw.lead")}
          className="max-sm:[&>h2+p]:mt-2.5 max-sm:[&>h2+p]:text-body"
        />
        <HappyMosaic
          layout="row4"
          label={t("draw.label")}
          tiles={PROMPTS.map(([id, key]) => ({
            id,
            caption: t(`draw.prompts.${key}`),
          }))}
          className="mt-5 sm:mt-12"
        />
      </Section>

      <Section
        id="open"
        labelledBy="open-title"
        hue={HUE}
        className="scroll-mt-24 max-sm:py-7"
      >
        <SectionHeading id="open-title" title={t("list.title")} />
        <Suspense fallback={<OpenCompetitionsFallback />}>
          <OpenCompetitions />
        </Suspense>
      </Section>

      <Section
        labelledBy="own-title"
        hue={HUE}
        tone="tint"
        className="max-sm:py-7"
      >
        <div className="grid grid-cols-1 gap-6 sm:gap-10 lg:grid-cols-2 lg:gap-14">
          <div>
            <SectionHeading
              id="own-title"
              title={t("own.title")}
              lead={t("own.lead")}
              className="max-sm:[&>h2+p]:mt-2.5 max-sm:[&>h2+p]:text-body"
            />
            <p className="mt-2.5 max-w-prose text-sm text-ink sm:mt-4 sm:text-body">
              {t("own.body")}
            </p>
            <Disclosure
              summary={t("own.adultSummary")}
              className="mt-4 sm:mt-6"
            >
              <p>{t("own.adult")}</p>
            </Disclosure>
          </div>
          <QuoteFigure
            id="Q39"
            hue="yellow"
            size="md"
            className={cn("self-center", COMPACT_QUOTE_MD)}
          />
        </div>
      </Section>

      <Section hue={HUE} className="max-sm:py-7">
        <article
          aria-labelledby="route-school"
          className="mb-6 flex flex-col rounded-3xl border-2 border-green-700 bg-surface p-4 shadow-warm sm:mb-10 sm:p-6 dark:border-green-400"
        >
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="route-school" className="text-h4 leading-tight">
              {note("heading")}
            </h2>
            <Chip tone="green">{note("recommended")}</Chip>
          </div>
          <p className="mt-2 font-semibold text-ink sm:mt-3">{note("title")}</p>
          <p className="mt-1.5 max-w-prose text-sm text-ink-muted sm:mt-2 sm:text-body">
            {note("body")}
          </p>
          <p className="mt-1.5 max-w-prose text-sm text-ink-muted sm:mt-2 sm:text-body">
            {note("ask")}
          </p>
          <div className="mt-4 sm:mt-6">
            <ButtonLink href={ROUTES.schools.path}>{note("link")}</ButtonLink>
          </div>
        </article>
        <TwoDoors id="doors-competitions" />
      </Section>

      <Section
        labelledBy="schools-card-title"
        hue="green"
        tone="tint"
        className="max-sm:py-7"
      >
        <div className="rounded-3xl border-2 border-border-strong bg-surface p-4 shadow-warm sm:p-8">
          <SectionHeading
            id="schools-card-title"
            eyebrow={t("schools.eyebrow")}
            tile="green"
            title={t("schools.title")}
            lead={t("schools.body")}
            className="max-sm:[&>h2+p]:mt-2.5 max-sm:[&>h2+p]:text-body"
          />
          <ButtonLink href={ROUTES.schools.path} className="mt-4 sm:mt-6">
            {t("schools.cta")}
          </ButtonLink>
        </div>
      </Section>
    </>
  );
}
