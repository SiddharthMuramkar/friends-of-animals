import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";

import { ShareButton } from "@/components/share-button";
import { ButtonLink } from "@/components/site/button-link";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { as } from "@/server/app";

import { PUBLIC_READER } from "../competitions/_lib/public-reader";
import { GalleryView } from "./_gallery-view";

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
    <Section hue="pink" tone="tint" width="wide" className="pt-10 sm:pt-14">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageHeader title={t("title")} lead={t("lead")} className="min-w-0" />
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
        <p className="min-w-0 max-w-prose text-sm text-ink-muted">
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
                    className="block min-w-0 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm"
                  >
                    <span className="block h-7 w-2/3 rounded-xl bg-surface-muted" />
                    <span className="mt-3 block h-5 w-1/2 rounded-lg bg-surface-muted" />
                    <span className="mt-5 block aspect-4/3 w-full rounded-2xl bg-surface-muted" />
                    <span className="mt-5 block h-11 w-32 max-w-full rounded-full bg-surface-muted" />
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
  const query = await searchParams;
  const filters = Object.fromEntries(
    [
      "competition",
      "discipline",
      "category",
      "recognition",
      "mediaKind",
      "cursor",
    ].flatMap((k) => {
      const value = query[k];
      if (typeof value !== "string" || !value) return [];
      if (k === "cursor" && !z.uuid().safeParse(value).success) return [];
      return [[k, value]];
    })
  );
  const api = as(PUBLIC_READER);
  const page = await api.listPublicGallery(filters);
  return <GalleryView page={page} filters={filters} />;
}
