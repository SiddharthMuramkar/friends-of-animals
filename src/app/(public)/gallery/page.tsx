import type { Metadata } from "next";
import { SiteLink } from "@/components/site/site-link";
import { Suspense } from "react";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { ShareButton } from "@/components/share-button";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { as } from "@/server/app";
import { PUBLIC_READER } from "../competitions/_lib/public-reader";
import { ArtworkCards } from "./_artwork";
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("gallery.meta");
  return {
    ...pageMetadata({
      title: t("title"),
      description: t("description"),
      path: ROUTES.gallery.path,
    }),
    robots: { index: false, follow: false },
  };
}
export default async function Page({ searchParams }: PageProps<"/gallery">) {
  const t = await getTranslations("gallery");
  return (
    <Section
      hue="pink"
      tone="tint"
      width="wide"
      className="min-h-svh pt-10 sm:pt-14"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageHeader title={t("title")} lead={t("lead")} />
        <ShareButton
          title={t("meta.title")}
          text={t("meta.description")}
          labels={{
            share: t("share.share"),
            copyLink: t("share.copyLink"),
            copied: t("share.copied"),
            failed: t("share.failed"),
          }}
        />
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface px-5 py-4">
        <p className="max-w-prose text-sm text-ink-muted">
          {t("auctionsNote")}
        </p>
        <ButtonLink href={ROUTES.auctions.path} variant="secondary">
          {t("auctionsLink")}
        </ButtonLink>
      </div>
      <Suspense
        fallback={
          <output className="mt-8 block min-h-120">
            <span className="sr-only">{t("loading")}</span>
            <span aria-hidden="true" className="block">
              <span className="block h-8 w-52 max-w-full rounded-xl bg-surface-muted" />
              <span className="mt-4 block h-18 rounded-2xl border border-border bg-surface p-4" />
              <span className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="block rounded-3xl border-2 border-border bg-surface p-5 shadow-warm"
                  >
                    <span className="block h-7 w-2/3 rounded-xl bg-surface-muted" />
                    <span className="mt-3 block h-5 w-1/2 rounded-lg bg-surface-muted" />
                    <span className="mt-5 block aspect-4/3 w-full rounded-2xl bg-surface-muted" />
                    <span className="mt-5 block h-11 w-32 rounded-full bg-surface-muted" />
                  </span>
                ))}
              </span>
            </span>
          </output>
        }
      >
        <Gallery searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}
async function Gallery({
  searchParams,
}: Pick<PageProps<"/gallery">, "searchParams">) {
  await connection();
  const [query, t] = await Promise.all([
    searchParams,
    getTranslations("gallery"),
  ]);
  const filters = Object.fromEntries(
    [
      "competition",
      "discipline",
      "category",
      "recognition",
      "mediaKind",
      "cursor",
    ].flatMap((k) =>
      typeof query[k] === "string" && query[k] ? [[k, query[k]]] : []
    )
  );
  const api = as(PUBLIC_READER);
  const page = await api.listPublicGallery(filters);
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
        open={Object.keys(filters).some((key) => key !== "cursor")}
        className="mt-4 rounded-2xl border border-border bg-surface p-4"
      >
        <summary
          id="gallery-filter-label"
          className="flex min-h-11 cursor-pointer items-center rounded-lg font-semibold active:bg-surface-muted active:opacity-80"
        >
          {t("filter")}
        </summary>
        <form
          method="get"
          aria-labelledby="gallery-filter-label"
          className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          {(
            [
              ["competition", "competition"],
              ["discipline", "discipline"],
              ["mediaKind", "mediaKind"],
              ["category", "filterCategory"],
              ["recognition", "recognition"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="grid gap-1">
              <label
                htmlFor={`filter-${key}`}
                className="font-semibold text-sm"
              >
                {t(label)}
              </label>
              {/* Catalogue filter selects: no personal autocomplete token applies. */}
              <select
                id={`filter-${key}`}
                name={key}
                defaultValue={filters[key] ?? ""}
                className="min-h-12 min-w-0 rounded-xl border-2 border-border-strong bg-background px-3 text-ink"
              >
                <option value="">{t("all")}</option>
                {filters[key] &&
                !choices[key].some(([value]) => value === filters[key]) ? (
                  <option value={filters[key]}>{t("unavailableFilter")}</option>
                ) : null}
                {choices[key].map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          ))}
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
        </form>
      </details>
      <ArtworkCards items={page.items} />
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
