import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Suspense } from "react";

import { Illustration } from "@/components/art/illustration";
import { ButtonLink } from "@/components/site/button-link";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { ADOPTION_STORIES_PATH } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import {
  decodeBrowseCursor,
  filtersToSearchParams,
  parseAdoptionFilters,
} from "@/server/modules/adoption/domain/filters";

import { AdoptBrowseView } from "./_components/browse-view";
import { browsePage } from "./_lib/public-reads";

const HUE = ROUTES.adopt.hue;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adoption.browse.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.adopt.path,
  });
}

// A static shell (the header) with the filters and results streamed in:
// both read the query string, which only a request has. The results come
// from a cached read keyed on the canonical filters, so every visitor
// asking the same question shares one database query.
export default async function Page({ searchParams }: PageProps<"/adopt">) {
  const t = await getTranslations("adoption.browse");
  return (
    <Section hue={HUE} tone="tint" className="pt-10 sm:pt-14">
      <div className="flex flex-wrap items-end gap-3">
        <PageHeader
          eyebrow={t("eyebrow")}
          tile={HUE}
          title={t("title")}
          lead={t("lead")}
          className="min-w-0 flex-[1_1_16rem]"
        />
        <Illustration
          id="sticker-adoption-friends"
          sizes="(min-width: 640px) 112px, 88px"
          decorative
          className="pointer-events-none ms-auto w-[88px] max-w-full shrink-0 sm:w-[112px]"
        />
      </div>
      <div className="mt-5">
        <ButtonLink href={ADOPTION_STORIES_PATH} variant="secondary">
          {t("storiesLink")}
        </ButtonLink>
      </div>
      <Suspense fallback={<ResultsFallback label={t("loading")} />}>
        <Browse searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

async function Browse({
  searchParams,
}: Pick<PageProps<"/adopt">, "searchParams">) {
  // Age bands and public eligibility depend on the request-time clock and
  // current listing state. Keep these reads out of the reusable shell.
  await connection();
  const params = await searchParams;
  const filters = parseAdoptionFilters(params);
  const query = filtersToSearchParams(filters);
  const rawAfter = typeof params.after === "string" ? params.after : null;
  const after = rawAfter && decodeBrowseCursor(rawAfter) ? rawAfter : null;
  const page = await browsePage(query, after);
  const hasListings =
    page.animals.length > 0 ||
    (!query && after !== null
      ? (await browsePage("", null)).animals.length > 0
      : false);
  return (
    <AdoptBrowseView
      page={page}
      filters={filters}
      query={query}
      after={after}
      hasListings={hasListings}
    />
  );
}

function ResultsFallback({ label }: { label: string }) {
  return (
    <output className="mt-8 block min-h-svh">
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="block">
        <span className="block min-w-0 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6">
          <span className="block h-7 w-40 max-w-full rounded-xl bg-surface-muted" />
          <span className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <span
                key={i}
                className="block h-18 rounded-2xl bg-surface-muted"
              />
            ))}
          </span>
          <span className="mt-5 flex flex-wrap gap-3">
            <span className="block h-11 w-32 max-w-full rounded-full bg-surface-muted" />
            <span className="block h-11 w-24 max-w-full rounded-full bg-surface-muted" />
          </span>
        </span>
        <span className="mt-10 block">
          <span className="block h-8 w-44 max-w-full rounded-xl bg-surface-muted" />
          <span className="mt-2 block h-5 w-32 max-w-full rounded-lg bg-surface-muted" />
          <span className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="block h-96 rounded-3xl border-2 border-border bg-surface shadow-warm"
              />
            ))}
          </span>
        </span>
      </span>
    </output>
  );
}
