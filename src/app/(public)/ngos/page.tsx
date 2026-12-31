import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { NGO_REGISTER } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import {
  Results,
  SearchForm,
  hasActiveFilters,
  searchFrom,
  singleParam,
  type SearchFormValues,
} from "./_components/search-view";
import { searchDirectory } from "./_lib/search";

// The directory search: verified listings by name, city or state, type,
// service, and optionally distance from a pin code or the visitor's
// location. Visiting /ngos without filters browses all verified listings.
// The form is a plain GET form, so it works without JavaScript;
// "Use my location" is the only island. The header and an empty form are
// the static shell; the query string is read behind the Suspense boundary,
// and each search runs per request.

const PATH = ROUTES.ngos.path;
const LINK =
  "inline-flex min-h-11 items-center gap-2 font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3 wrap-anywhere";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("directory.search.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: PATH,
  });
}

export default async function Page({ searchParams }: PageProps<"/ngos">) {
  const t = await getTranslations("directory.search");
  return (
    <Section hue="green" tone="tint" width="wide" className="pt-10 sm:pt-14">
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="green"
        title={t("title")}
        lead={t("lead")}
      />
      <p className="mt-3">
        <SiteLink href={ROUTES.hurtAnimal.path} className={LINK}>
          {t("hurtAnimal")}
        </SiteLink>
      </p>
      <Suspense
        fallback={
          <>
            <SearchForm />
            <output className="mt-10 block min-h-svh">
              <span className="sr-only">{t("loading")}</span>
              <span aria-hidden="true" className="block">
                <span className="block h-9 w-40 max-w-full rounded-xl bg-surface-muted" />
                <span className="mt-3 block h-6 w-72 max-w-full rounded-xl bg-surface-muted" />
                <span className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
                  <span className="block h-80 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6" />
                  <span className="block h-80 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6" />
                </span>
              </span>
            </output>
          </>
        }
      >
        <Search searchParams={searchParams} />
      </Suspense>
      <aside className="mt-10 max-w-3xl rounded-3xl border-2 border-dashed border-border-strong bg-surface p-5 text-ink sm:p-6">
        <p>{t("disclaimer")}</p>
        <p className="mt-3">{t("register")}</p>
        <p className="mt-2">
          <SiteLink
            href={NGO_REGISTER}
            className={LINK}
            data-guide="ngo.register"
          >
            {t("registerLink")}
          </SiteLink>
        </p>
      </aside>
    </Section>
  );
}

async function Search({
  searchParams,
}: {
  searchParams: PageProps<"/ngos">["searchParams"];
}) {
  const query = await searchParams;
  const input = searchFrom(query);
  const hasFilters = hasActiveFilters(input);
  const result = await searchDirectory(input);
  const values: SearchFormValues = {
    q: result.ok ? (result.query ?? "") : singleParam(input.q),
    type: result.ok ? (result.type ?? "") : singleParam(input.type),
    pin: singleParam(input.pin),
    service: result.ok ? (result.service ?? "") : singleParam(input.service),
    radius: result.ok ? String(result.radiusKm) : singleParam(input.radius),
  };
  return (
    <>
      <SearchForm values={values} result={result} hasFilters={hasFilters} />
      {result.ok ? <Results result={result} hasFilters={hasFilters} /> : null}
    </>
  );
}
