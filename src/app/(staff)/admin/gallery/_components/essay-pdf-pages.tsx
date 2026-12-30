import Image from "next/image";
import { getTranslations } from "next-intl/server";

/**
 * Every page of a curated essay PDF, as the reviewer sees it before
 * publishing. Publishing puts every page on the public gallery, so the
 * review shows every page too, not just the first.
 */
export async function EssayPdfPages({
  itemId,
  title,
  pageCount,
}: {
  itemId: string;
  title: string;
  pageCount: number;
}) {
  if (pageCount < 1) return null;
  const tg = await getTranslations("gallery");
  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
  return (
    <div className="mt-4 space-y-2">
      <p className="text-xs text-ink-muted">
        {tg("essayPdfPages", { count: pageCount })}
      </p>
      <ol className="max-h-[40rem] space-y-3 overflow-y-auto">
        {pages.map((page) => (
          <li key={page}>
            <figure>
              <Image
                src={`/api/admin/gallery/${itemId}/image?page=${page}`}
                alt={tg("essayPdfPageAlt", { title, page, total: pageCount })}
                unoptimized
                loading={page === 1 ? "eager" : "lazy"}
                width={800}
                height={1100}
                className="h-auto w-full rounded-xl border border-border"
              />
              <figcaption className="mt-1 text-xs text-ink-muted">
                {tg("essayPdfPageLabel", { page, total: pageCount })}
              </figcaption>
            </figure>
          </li>
        ))}
      </ol>
    </div>
  );
}
