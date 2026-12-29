import { getTranslations } from "next-intl/server";

import { SelectField } from "@/components/form";
import { inputStyles } from "@/components/form/text-field";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { ExplainState } from "@/components/site/explain-state";
import { ROUTES } from "@/lib/routes";
import type { BrowseAdoptableAnimalsResult } from "@/server/modules/adoption";
import { ADOPTION_AGE_BANDS } from "@/server/modules/adoption/domain/age";
import {
  ADOPTION_SPECIES,
  ANIMAL_SIZES,
  INDIAN_STATES,
} from "@/server/modules/adoption/domain/details";
import type { AdoptionFilters } from "@/server/modules/adoption/domain/filters";

import { AnimalCard } from "./animal-card";

const LABEL = "font-semibold text-ink wrap-anywhere";

async function Filters({ filters }: { filters: AdoptionFilters }) {
  const [t, species, sex, size, ageBand] = await Promise.all([
    getTranslations("adoption.browse.filters"),
    getTranslations("adoption.species"),
    getTranslations("adoption.sex"),
    getTranslations("adoption.size"),
    getTranslations("adoption.ageBand"),
  ]);
  const select = (
    name: keyof AdoptionFilters,
    label: string,
    options: { value: string; label: string }[],
    autoComplete?: string
  ) => (
    <SelectField
      id={`filter-${name}`}
      name={name}
      label={label}
      placeholder={t("any")}
      defaultValue={String(filters[name] ?? "")}
      autoComplete={autoComplete}
      options={options}
    />
  );
  return (
    // A plain GET form: the filters live in the URL, work without
    // JavaScript, and a filtered list can be shared.
    <form
      method="get"
      aria-labelledby="filters-title"
      className="mt-8 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6"
    >
      <h2 id="filters-title" className="text-h4 leading-tight text-ink">
        {t("title")}
      </h2>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-4">
        {/* Catalogue attribute filters (species/age/sex/size): no personal autocomplete token applies. */}
        {select(
          "species",
          t("species"),
          ADOPTION_SPECIES.map((value) => ({ value, label: species(value) }))
        )}
        {select(
          "age",
          t("age"),
          ADOPTION_AGE_BANDS.map((value) => ({ value, label: ageBand(value) }))
        )}
        {select(
          "sex",
          t("sex"),
          (["female", "male"] as const).map((value) => ({
            value,
            label: sex(value),
          }))
        )}
        {select(
          "size",
          t("size"),
          ANIMAL_SIZES.map((value) => ({ value, label: size(value) }))
        )}
        {select(
          "state",
          t("state"),
          INDIAN_STATES.map((state) => ({
            value: state.key,
            label: state.name,
          })),
          "address-level1"
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <label htmlFor="filter-city" className={LABEL}>
            {t("city")}
          </label>
          <input
            id="filter-city"
            name="city"
            type="text"
            defaultValue={filters.city ?? ""}
            maxLength={80}
            autoComplete="address-level2"
            className={inputStyles}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <label htmlFor="filter-pin" className={LABEL}>
            {t("pin")}
          </label>
          <input
            id="filter-pin"
            name="pin"
            type="text"
            defaultValue={filters.pin ?? ""}
            inputMode="numeric"
            maxLength={6}
            autoComplete="postal-code"
            className={inputStyles}
          />
        </div>
        <label className="flex min-h-11 min-w-0 items-center gap-3 self-end wrap-anywhere text-ink">
          <input
            type="checkbox"
            name="sterilised"
            value="yes"
            defaultChecked={filters.sterilised === true}
            className="size-5 shrink-0 accent-link"
          />
          {t("sterilised")}
        </label>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonStyles()}>
          {t("apply")}
        </button>
        <ButtonLink href={ROUTES.adopt.path} variant="quiet">
          {t("clear")}
        </ButtonLink>
      </div>
    </form>
  );
}

export async function AdoptBrowseView({
  page,
  filters,
  query,
  after,
  hasListings,
}: {
  page: BrowseAdoptableAnimalsResult;
  filters: AdoptionFilters;
  query: string;
  after: string | null;
  hasListings?: boolean;
}) {
  const t = await getTranslations("adoption.browse");
  const hasFilters = query.length > 0;
  const catalogueHasListings = hasListings ?? page.animals.length > 0;
  if (page.animals.length === 0 && !hasFilters && !catalogueHasListings) {
    return (
      <ExplainState
        title={t("emptyCatalog.title")}
        headingLevel="h2"
        art="wait-calendar-pup"
        back={{ href: ROUTES.ngos.path, label: t("emptyCatalog.next") }}
        className="mt-8 max-w-2xl"
      >
        <p>{t("emptyCatalog.body")}</p>
      </ExplainState>
    );
  }

  const next = page.nextCursor
    ? `${ROUTES.adopt.path}?${new URLSearchParams([
        ...new URLSearchParams(query),
        ["after", page.nextCursor],
      ]).toString()}`
    : null;

  return (
    <>
      <Filters filters={filters} />
      <section aria-labelledby="results-title" className="mt-10">
        <h2 id="results-title" className="text-h3 text-(--section-heading)">
          {t("results")}
        </h2>
        {page.animals.length > 0 || hasFilters ? (
          <output className="mt-2 block text-ink-muted">
            {t("count", { count: page.animals.length })}
          </output>
        ) : null}
        {page.animals.length === 0 ? (
          <p className="mt-6 max-w-prose text-lead text-ink">
            {hasFilters ? t("empty") : t("cursorEmpty")}
          </p>
        ) : (
          <ul className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {page.animals.map((animal) => (
              <li key={animal.slug} className="flex">
                <AnimalCard animal={animal} />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-8 flex flex-wrap gap-3">
          {after ? (
            <ButtonLink
              href={query ? `${ROUTES.adopt.path}?${query}` : ROUTES.adopt.path}
              variant="secondary"
            >
              {t("first")}
            </ButtonLink>
          ) : null}
          {next ? (
            <ButtonLink href={next} variant="secondary">
              {t("next")}
            </ButtonLink>
          ) : null}
        </div>
      </section>
    </>
  );
}
