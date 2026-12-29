import type { Metadata } from "next";
import {
  Breadcrumbs,
  type BreadcrumbLink,
} from "@/components/site/breadcrumbs";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { ShareButton } from "@/components/share-button";
import { SiteLink } from "@/components/site/site-link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Section } from "@/components/site/section";
import { PageHeader } from "@/components/site/heading";
import { buttonStyles } from "@/components/site/button-link";
import { as } from "@/server/app";
import { PUBLIC_READER } from "../../competitions/_lib/public-reader";
import { ArtworkDetails } from "../_artwork";
export function generateStaticParams() {
  return [{ itemId: "__placeholder__" }];
}
export async function generateMetadata({
  params,
}: PageProps<"/gallery/[itemId]">): Promise<Metadata> {
  const [{ itemId }, t] = await Promise.all([
    params,
    getTranslations("gallery.item.meta"),
  ]);
  return {
    ...pageMetadata({
      title: t("title"),
      description: t("description"),
      path: ROUTES.galleryItem.path.replace(
        "[itemId]",
        encodeURIComponent(itemId)
      ),
    }),
    robots: { index: false, follow: false },
  };
}
async function Item({ params }: PageProps<"/gallery/[itemId]">) {
  await connection();
  const [{ itemId }, t] = await Promise.all([
    params,
    getTranslations("gallery"),
  ]);
  const item = await as(PUBLIC_READER).getPublicGalleryItem({ itemId });
  if (!item) notFound();
  return (
    <>
      <GalleryHeading
        current={{
          href: ROUTES.galleryItem.path.replace(
            "[itemId]",
            encodeURIComponent(itemId)
          ),
          label: item.title,
        }}
      />
      <article className="mt-8 max-w-2xl rounded-3xl border-2 border-border bg-surface p-5 sm:p-6">
        <h2 className="text-h3 text-ink wrap-anywhere">{item.title}</h2>
        <ArtworkDetails item={item} priority mode="detail" />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <ShareButton
            title={t("item.meta.title")}
            text={t("item.meta.description")}
            labels={{
              share: t("share.share"),
              copyLink: t("share.copyLink"),
              copied: t("share.copied"),
              failed: t("share.failed"),
            }}
          />
          <SiteLink
            prefetch={false}
            className={buttonStyles({ variant: "quiet" })}
            href={`/gallery/${itemId}/report`}
          >
            {t("report")}
          </SiteLink>
        </div>
      </article>
    </>
  );
}
async function GalleryHeading({ current }: { current?: BreadcrumbLink }) {
  const t = await getTranslations("gallery");
  return (
    <>
      <Breadcrumbs
        ancestors={[{ href: ROUTES.gallery.path, label: t("back") }]}
        current={current}
      />
      <PageHeader
        className="mt-4"
        title={t("displayTitle")}
        lead={t("detailLead")}
      />
    </>
  );
}
export default async function Page(props: PageProps<"/gallery/[itemId]">) {
  const t = await getTranslations("gallery");
  return (
    <Section hue="pink" tone="tint" className="min-h-svh pt-10 sm:pt-14">
      <Suspense
        fallback={
          <>
            <GalleryHeading />
            <output className="mt-8 block">
              <span className="sr-only">{t("loading")}</span>
              <span
                aria-hidden="true"
                className="block max-w-2xl rounded-3xl border-2 border-border bg-surface p-5 sm:p-6"
              >
                <span className="block h-8 w-56 max-w-full rounded-xl bg-surface-muted" />
                <span className="mt-3 block h-5 w-44 max-w-full rounded-lg bg-surface-muted" />
                <span className="mt-2 block h-5 w-64 max-w-full rounded-lg bg-surface-muted" />
                <span className="mt-5 block aspect-4/3 w-full rounded-2xl bg-surface-muted" />
                <span className="mt-4 flex flex-wrap gap-3">
                  <span className="block h-11 w-28 max-w-full rounded-full bg-surface-muted" />
                  <span className="block h-11 w-32 max-w-full rounded-full bg-surface-muted" />
                </span>
              </span>
            </output>
          </>
        }
      >
        <Item {...props} />
      </Suspense>
    </Section>
  );
}
