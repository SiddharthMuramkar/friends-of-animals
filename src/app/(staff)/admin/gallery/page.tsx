import Image from "next/image";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { as, currentActor } from "@/server/app";
import { formatPublicCredit } from "@/server/modules/consent/domain/public-credit";
import { APP_ROUTES } from "@/lib/app-routes";
import { adminCall } from "../_lib/boundary";
import { AdminDenied } from "../_components/admin-denied";
import { galleryAction } from "./actions";
export const instant = false;
export const metadata = {
  title: "Gallery curation",
  robots: { index: false, follow: false },
};
const inputStyles =
  "min-h-12 w-full min-w-0 rounded-xl border-2 border-border-strong bg-background p-3 text-ink";
export default async function Page({
  searchParams,
}: PageProps<"/admin/gallery">) {
  const [actor, t, tg, query] = await Promise.all([
    currentActor(),
    getTranslations("gallery.admin"),
    getTranslations("gallery"),
    searchParams,
  ]);
  const loaded = await adminCall(
    async () =>
      Promise.all([
        as(actor).listGalleryCandidates(),
        as(actor).listGalleryItemsForAdmin(),
      ]),
    APP_ROUTES.adminGallery
  );
  return (
    <Section width="wide" hue="pink" className="pt-10 sm:pt-14">
      <PageHeader title={t("title")} lead={t("lead")} />
      {!loaded.ok ? (
        <AdminDenied />
      ) : (
        <>
          <ButtonLink href={APP_ROUTES.adminSocialExport} className="mt-5 mr-3">
            {t("socialExport")}
          </ButtonLink>
          <ButtonLink href={APP_ROUTES.adminGalleryReports} className="mt-5">
            {t("reports")}
          </ButtonLink>
          {query.result ? (
            <output className="block mt-4 text-ink">
              {t(query.result === "ok" ? "saved" : "error")}
            </output>
          ) : null}
          <h2 className="mt-8 text-h3 text-ink">{t("items")}</h2>
          {loaded.value[1].length === 0 ? (
            <p className="mt-4">{t("empty")}</p>
          ) : null}
          <ul className="mt-4 grid gap-4 grid-cols-[minmax(0,1fr)] lg:grid-cols-2">
            {loaded.value[1].map((item) => (
              <li
                key={item.itemId}
                className="min-w-0 rounded-2xl border-2 border-border bg-surface p-5"
              >
                <h3 className="text-h4 text-ink wrap-anywhere">{item.title}</h3>
                <p className="mt-2 text-ink">
                  {item.entryCode} · {tg(`mediaKinds.${item.mediaKind}`)} ·{" "}
                  {t(`status.${item.status}`)}
                </p>
                <p className="mt-2 text-sm text-ink">
                  {t(item.mediaReady ? "ready" : "pending")}
                </p>
                {item.credit ? (
                  <p className="mt-2">
                    {t("approvedCredit", {
                      name: formatPublicCredit(item.credit),
                    })}
                  </p>
                ) : null}
                {item.mediaReady && item.mediaKind === "image" ? (
                  <Image
                    src={`/api/admin/gallery/${item.itemId}/image`}
                    alt={item.title}
                    unoptimized
                    width={800}
                    height={500}
                    className="mt-4 h-auto w-full rounded-xl"
                  />
                ) : null}
                {item.mediaReady && item.mediaKind === "video" ? (
                  // oxlint-disable-next-line jsx-a11y/media-has-caption -- Participant contest videos have no uploaded caption tracks.
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    poster={`/api/admin/gallery/${item.itemId}/image?asset=poster`}
                    aria-label={tg("videoLabel", { title: item.title })}
                    className="mt-4 h-auto max-h-96 w-full rounded-xl bg-ink"
                  >
                    <source
                      src={`/api/admin/gallery/${item.itemId}/image?asset=video`}
                      type="video/mp4"
                    />
                    {tg("videoFallback")}
                  </video>
                ) : null}
                {item.mediaReady &&
                item.mediaKind === "essay_pdf" &&
                item.pageCount > 0 ? (
                  <div className="mt-4 space-y-2">
                    <Image
                      src={`/api/admin/gallery/${item.itemId}/image?page=1`}
                      alt={tg("essayPdfPageAlt", {
                        title: item.title,
                        page: 1,
                        total: item.pageCount,
                      })}
                      unoptimized
                      width={800}
                      height={1100}
                      className="h-auto w-full rounded-xl border border-border"
                    />
                    <p className="text-xs text-ink-muted">
                      {tg("essayPdfPages", { count: item.pageCount })}
                    </p>
                  </div>
                ) : null}
                {item.mediaKind === "typed_essay" &&
                item.status !== "draft" &&
                item.essayExcerpt ? (
                  <p className="mt-4 max-h-60 overflow-y-auto whitespace-pre-line rounded-xl border border-border bg-background p-3 text-sm text-ink wrap-anywhere">
                    {item.essayExcerpt}
                  </p>
                ) : null}
                {item.status === "draft" ? (
                  <>
                    <p className="mt-4 text-ink-muted">{t("review")}</p>
                    <form
                      action={galleryAction.bind(null, "edit", item.itemId)}
                      className="mt-4 grid gap-3"
                    >
                      <label htmlFor={`title-${item.itemId}`}>
                        {t("titleLabel")}
                      </label>
                      <input
                        id={`title-${item.itemId}`}
                        name="title"
                        required
                        maxLength={120}
                        defaultValue={item.title}
                        className={inputStyles}
                      />
                      <label htmlFor={`story-${item.itemId}`}>
                        {t("story")}
                      </label>
                      <textarea
                        id={`story-${item.itemId}`}
                        name="story"
                        maxLength={500}
                        defaultValue={item.story}
                        className={inputStyles}
                        rows={4}
                      />
                      {item.mediaKind === "typed_essay" ? (
                        <>
                          <label htmlFor={`essay-${item.itemId}`}>
                            {t("essayExcerpt")}
                          </label>
                          <p className="text-xs text-ink-muted">
                            {t("essayExcerptHint")}
                          </p>
                          <textarea
                            id={`essay-${item.itemId}`}
                            name="essayExcerpt"
                            required
                            maxLength={20000}
                            defaultValue={item.essayExcerpt ?? ""}
                            className={inputStyles}
                            rows={8}
                          />
                        </>
                      ) : null}
                      <label className="flex items-center gap-2">
                        <input
                          name="featured"
                          type="checkbox"
                          defaultChecked={item.featured}
                        />
                        {t("featured")}
                      </label>
                      <button
                        type="submit"
                        className={buttonStyles({ variant: "secondary" })}
                      >
                        {t("save")}
                      </button>
                    </form>
                    <form
                      action={galleryAction.bind(null, "publish", item.itemId)}
                      className="mt-3"
                    >
                      <button
                        disabled={
                          !item.reviewed || !item.mediaReady || !item.eligible
                        }
                        className={buttonStyles()}
                      >
                        {t("publish")}
                      </button>
                    </form>
                  </>
                ) : null}
                {item.status === "published" ? (
                  <form
                    action={galleryAction.bind(null, "hide", item.itemId)}
                    className="mt-4"
                  >
                    <button className={buttonStyles({ variant: "secondary" })}>
                      {t("hide")}
                    </button>
                  </form>
                ) : null}
                {item.status === "hidden" ? (
                  <form
                    action={galleryAction.bind(null, "restore", item.itemId)}
                    className="mt-4"
                  >
                    <button className={buttonStyles({ variant: "secondary" })}>
                      {t("restore")}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          <h2 className="mt-8 text-h3 text-ink">{t("candidates")}</h2>
          <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            {loaded.value[0].map((candidate) => (
              <li
                key={candidate.entryId}
                className="rounded-xl border border-border bg-surface p-4 min-w-0"
              >
                <h3 className="font-semibold wrap-anywhere">
                  {candidate.title}
                </h3>
                <p className="text-sm">
                  {candidate.entryCode}
                  {candidate.mediaKind
                    ? ` · ${tg(`mediaKinds.${candidate.mediaKind}`)}`
                    : null}
                </p>
                {candidate.eligible ? (
                  <form
                    action={galleryAction.bind(null, "pick", candidate.entryId)}
                    className="mt-3"
                  >
                    <button className={buttonStyles({ variant: "secondary" })}>
                      {t("pick", { title: candidate.title })}
                    </button>
                  </form>
                ) : (
                  <p className="mt-2 text-ink-muted">
                    {t("notEligible", {
                      reason: candidate.reason
                        ? t(`reasons.${candidate.reason}`)
                        : "",
                    })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
