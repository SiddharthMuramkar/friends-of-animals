import { SiteLink } from "@/components/site/site-link";
import Image from "next/image";
import { getTranslations } from "next-intl/server";
import { buttonStyles } from "@/components/site/button-link";
import { cn } from "@/lib/utils";
import { formatPublicCreditDetails } from "@/server/modules/consent/domain/public-credit";
import type { PublicGalleryItem } from "@/server/modules/gallery";
import { sanitizeEssayBody } from "@/server/rich-text/essay";

function formatDuration(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0)
    return null;
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export async function ArtworkDetails({
  item,
  priority = false,
  mode = "card",
}: {
  item: PublicGalleryItem;
  priority?: boolean;
  mode?: "card" | "detail";
}) {
  const t = await getTranslations("gallery");
  const creditDetails = formatPublicCreditDetails(item.credit);
  return (
    <>
      <div className="mt-2 space-y-2 text-ink wrap-anywhere">
        <p className="font-semibold">
          {t("credit", { name: item.credit.name })}
        </p>
        {creditDetails ? <p>{creditDetails}</p> : null}
        <p className="text-sm">
          {item.competition.name} · {t(`disciplines.${item.discipline}`)} ·{" "}
          {t("category", { category: item.category })}
        </p>
        {item.recognition ? (
          <p className="text-sm font-semibold">
            {t("award", {
              recognition: item.recognition.value.replaceAll("_", " "),
            })}
          </p>
        ) : null}
        {item.story ? (
          <p className="whitespace-pre-line">{item.story}</p>
        ) : null}
      </div>
      {item.mediaKind === "image" ? (
        <figure className="mt-5">
          <picture>
            <source
              media="(max-width: 639px)"
              srcSet={item.image.thumbnailUrl}
            />
            <Image
              src={item.image.url}
              width={item.image.width}
              height={item.image.height}
              alt={t("artAlt", { title: item.title })}
              unoptimized
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : "auto"}
              className="h-auto w-full rounded-2xl border border-border"
            />
          </picture>
          {item.image.sampleIllustration ? (
            <figcaption className="mt-2 text-xs text-ink-muted">
              {t("illustration")}
            </figcaption>
          ) : null}
        </figure>
      ) : null}
      {item.mediaKind === "video" ? (
        <figure className="mt-5">
          {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- Participant contest videos have no uploaded caption tracks. */}
          <video
            controls
            playsInline
            preload="metadata"
            poster={item.video.posterUrl}
            width={item.video.width}
            height={item.video.height}
            aria-label={t("videoLabel", { title: item.title })}
            className="h-auto max-h-[70vh] w-full rounded-2xl border border-border bg-ink"
          >
            <source src={item.video.url} type="video/mp4" />
            {t("videoFallback")}
          </video>
          <figcaption className="mt-2 text-xs text-ink-muted">
            {(() => {
              const duration = formatDuration(item.video.durationMs);
              return duration
                ? `${t("mediaKinds.video")} · ${t("videoDuration", { duration })}`
                : t("mediaKinds.video");
            })()}
          </figcaption>
        </figure>
      ) : null}
      {item.mediaKind === "essay_pdf" ? (
        mode === "detail" ? (
          <ol className="mt-5 space-y-4">
            {item.essayPdf.pages.map((page, index) => (
              <li key={page.page}>
                <figure>
                  <Image
                    src={page.url}
                    width={page.width}
                    height={page.height}
                    alt={t("essayPdfPageAlt", {
                      title: item.title,
                      page: page.page,
                      total: item.essayPdf.pageCount,
                    })}
                    unoptimized
                    loading={priority && index === 0 ? "eager" : "lazy"}
                    fetchPriority={priority && index === 0 ? "high" : "auto"}
                    className="h-auto w-full rounded-2xl border border-border bg-background"
                  />
                  <figcaption className="mt-2 text-xs text-ink-muted">
                    {t("essayPdfPageLabel", {
                      page: page.page,
                      total: item.essayPdf.pageCount,
                    })}
                  </figcaption>
                </figure>
              </li>
            ))}
          </ol>
        ) : item.essayPdf.pages[0] ? (
          <figure className="mt-5">
            <Image
              src={item.essayPdf.pages[0].url}
              width={item.essayPdf.pages[0].width}
              height={item.essayPdf.pages[0].height}
              alt={t("essayPdfPageAlt", {
                title: item.title,
                page: 1,
                total: item.essayPdf.pageCount,
              })}
              unoptimized
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : "auto"}
              className="h-auto w-full rounded-2xl border border-border bg-background"
            />
            <figcaption className="mt-2 text-xs text-ink-muted">
              {t("mediaKinds.essay_pdf")} ·{" "}
              {t("essayPdfPages", { count: item.essayPdf.pageCount })}
            </figcaption>
          </figure>
        ) : null
      ) : null}
      {item.mediaKind === "typed_essay" ? (
        mode === "detail" ? (
          <section
            aria-label={t("essayTextLabel", { title: item.title })}
            className="mt-5 rounded-2xl border border-border bg-background p-5 sm:p-6"
          >
            <div className="flex flex-col gap-3 leading-relaxed text-ink">
              {sanitizeEssayBody(item.typedEssay.body).paragraphs.map(
                (lines, paragraph) => (
                  <p key={paragraph} className="wrap-anywhere">
                    {lines.map((line, at) => (
                      <span key={at}>
                        {at > 0 ? <br /> : null}
                        {line}
                      </span>
                    ))}
                  </p>
                )
              )}
            </div>
            <p className="mt-4 text-xs text-ink-muted">
              {t("mediaKinds.typed_essay")}
            </p>
          </section>
        ) : (
          <figure
            aria-label={t("essayTextLabel", { title: item.title })}
            className="mt-5 rounded-2xl border border-border bg-background p-4"
          >
            <p className="text-sm leading-relaxed text-ink wrap-anywhere">
              {item.typedEssay.excerpt}
            </p>
            <figcaption className="mt-3 text-xs text-ink-muted">
              {t("mediaKinds.typed_essay")}
            </figcaption>
          </figure>
        )
      ) : null}
    </>
  );
}
export async function ArtworkCards({
  items,
  priority = true,
  railOnMobile = false,
}: {
  items: PublicGalleryItem[];
  priority?: boolean;
  /** On narrow phones, turn the card grid into a horizontal snap-scroll strip. */
  railOnMobile?: boolean;
}) {
  const t = await getTranslations("gallery");
  if (!items.length) return <p className="mt-5 text-ink-muted">{t("empty")}</p>;
  return (
    <ul
      className={cn(
        railOnMobile
          ? "mt-5 max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-4 max-sm:gap-3.5 max-sm:overflow-x-auto max-sm:px-4 max-sm:pt-1 max-sm:pb-3 max-sm:[&>*]:w-[84%] max-sm:[&>*]:shrink-0 max-sm:[&>*]:snap-start max-sm:[&>*:only-child]:w-full sm:mt-6 sm:grid sm:grid-cols-2 sm:gap-5 lg:grid-cols-3"
          : "mt-6 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 lg:grid-cols-3"
      )}
    >
      {items.map((item, index) => (
        <li
          key={item.itemId}
          className={cn(
            "min-w-0 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm",
            railOnMobile && "max-sm:flex max-sm:flex-col max-sm:p-4"
          )}
        >
          <h3 className="text-h4 text-ink wrap-anywhere">{item.title}</h3>
          <ArtworkDetails item={item} priority={priority && index === 0} />
          <SiteLink
            prefetch={false}
            className={buttonStyles({
              variant: "secondary",
              className: railOnMobile ? "mt-4 self-start sm:mt-5" : "mt-5",
            })}
            href={`/gallery/${item.itemId}`}
          >
            {t("view", { title: item.title })}
          </SiteLink>
        </li>
      ))}
    </ul>
  );
}
