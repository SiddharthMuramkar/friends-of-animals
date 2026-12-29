import { ChevronDown } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { SelectField } from "@/components/form";
import { buttonStyles } from "@/components/site/button-link";
import { ExplainState } from "@/components/site/explain-state";
import { SiteLink } from "@/components/site/site-link";
import { ROUTES } from "@/lib/routes";
import type { PublicGalleryItem } from "@/server/modules/gallery";
import type { GalleryMediaKind } from "@/server/db/schema";
import type { Discipline } from "@/server/modules/competitions/domain/vocabulary";

import { ArtworkCards } from "./_artwork";

export type GalleryPageData = {
  items: PublicGalleryItem[];
  nextCursor: string | null;
  facets: {
    competition: { slug: string; name: string }[];
    discipline: Discipline[];
    category: string[];
    recognition: string[];
    mediaKind: GalleryMediaKind[];
  };
};

export async function GalleryView({
  page,
  filters,
}: {
  page: GalleryPageData;
  filters: Record<string, string>;
}) {
  const t = await getTranslations("gallery");
  const hasActiveFilters = Object.keys(filters).some((key) => key !== "cursor");
  const hasPublishedArtworks =
    page.items.length > 0 ||
    page.facets.competition.length > 0 ||
    page.facets.discipline.length > 0 ||
    page.facets.category.length > 0 ||
    page.facets.recognition.length > 0 ||
    page.facets.mediaKind.length > 0;

  if (!hasPublishedArtworks && !hasActiveFilters) {
    return (
      <ExplainState
        title={t("emptyState.title")}
        headingLevel="h2"
        art="wait-mailbox-cat"
        back={{ href: ROUTES.competitions.path, label: t("emptyState.next") }}
        className="mt-8 max-w-2xl"
      >
        <p>{t("empty")}</p>
      </ExplainState>
    );
  }

  const choices = {
    competition: page.facets.competition.map(({ slug, name }) => [slug, name]),
    discipline: page.facets.discipline.map((value) => [
      value,
      t(`disciplines.${value}`),
    ]),
    category: page.facets.category.map((value) => [value, value]),
    recognition: page.facets.recognition.map((value) => [
      value,
      value === "none" ? t("notAwarded") : value.replaceAll("_", " "),
    ]),
    mediaKind: page.facets.mediaKind.map((value) => [
      value,
      t(`mediaKinds.${value}`),
    ]),
  };
  const more = page.nextCursor
    ? new URLSearchParams({ ...filters, cursor: page.nextCursor }).toString()
    : null;

  return (
    <section className="mt-8" aria-labelledby="gallery-stories">
      <h2 id="gallery-stories" className="text-h3 text-ink">
        {t("displayTitle")}
      </h2>
      <details
        open={hasActiveFilters}
        className="mt-4 rounded-3xl border-2 border-border bg-surface transition-colors duration-150 open:border-border-strong has-[>summary:active]:border-border-strong"
      >
        <summary
          id="gallery-filter-label"
          className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 rounded-3xl px-4 py-3 font-semibold text-ink select-none transition-[background-color,scale] duration-150 hover:bg-surface-muted active:bg-surface-muted dark:active:bg-surface-raised motion-safe:active:scale-[0.99] sm:px-5 [&::-webkit-details-marker]:hidden"
        >
          <span className="min-w-0">{t("filter")}</span>
          <ChevronDown
            aria-hidden="true"
            className="size-5 shrink-0 text-ink-muted transition-transform duration-200 [details[open]>summary>&]:rotate-180"
          />
        </summary>
        <form
          method="get"
          aria-labelledby="gallery-filter-label"
          className="px-4 pt-2 pb-5 sm:px-5"
        >
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-4">
            {(
              [
                ["competition", "competition"],
                ["discipline", "discipline"],
                ["mediaKind", "mediaKind"],
                ["category", "filterCategory"],
                ["recognition", "recognition"],
              ] as const
            ).map(([key, label]) => {
              const selected = filters[key];
              const options = [
                ...(selected &&
                !choices[key].some(([value]) => value === selected)
                  ? [{ value: selected, label: t("unavailableFilter") }]
                  : []),
                ...choices[key].map(([value, optionLabel]) => ({
                  value,
                  label: optionLabel,
                })),
              ];
              return (
                /* Catalogue filter selects: no personal autocomplete token applies. */
                <SelectField
                  key={key}
                  id={`filter-${key}`}
                  name={key}
                  label={t(label)}
                  placeholder={t("all")}
                  defaultValue={selected ?? ""}
                  options={options}
                />
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              className={buttonStyles({ variant: "secondary" })}
              type="submit"
            >
              {t("filter")}
            </button>
            <SiteLink
              prefetch={false}
              href="/gallery"
              className={buttonStyles({ variant: "quiet" })}
            >
              {t("clear")}
            </SiteLink>
          </div>
        </form>
      </details>
      {page.items.length === 0 && hasActiveFilters ? (
        <div className="mt-6">
          <p className="max-w-prose text-ink-muted">{t("filteredEmpty")}</p>
          <SiteLink
            prefetch={false}
            href="/gallery"
            className={buttonStyles({
              variant: "secondary",
              className: "mt-4",
            })}
          >
            {t("clear")}
          </SiteLink>
        </div>
      ) : page.items.length === 0 && Boolean(filters.cursor) ? (
        <div className="mt-6">
          <p className="max-w-prose text-ink-muted">{t("cursorEmpty")}</p>
          <SiteLink
            prefetch={false}
            href="/gallery"
            className={buttonStyles({
              variant: "secondary",
              className: "mt-4",
            })}
          >
            {t("back")}
          </SiteLink>
        </div>
      ) : (
        <ArtworkCards items={page.items} />
      )}
      {more ? (
        <SiteLink
          prefetch={false}
          className={buttonStyles({ variant: "secondary", className: "mt-6" })}
          href={`/gallery?${more}`}
        >
          {t("next")}
        </SiteLink>
      ) : null}
    </section>
  );
}
