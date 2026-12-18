import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ShareButton } from "@/components/share-button";
import { ButtonLink } from "@/components/site/button-link";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { slugHref } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { as } from "@/server/app";
import { formatPublicCreditDetails } from "@/server/modules/consent/domain/public-credit";
import { PUBLIC_READER } from "../../_lib/public-reader";

// No cached credit or indexing: the guardian can withdraw consent at any time.
export async function generateMetadata({
  params,
}: PageProps<"/competitions/[slug]/results">): Promise<Metadata> {
  const [{ slug }, t] = await Promise.all([
    params,
    getTranslations("competitions.results.meta"),
  ]);
  return {
    ...pageMetadata({
      title: t("title"),
      description: t("description"),
      path: slugHref("competitionResults", slug),
    }),
    robots: { index: false, follow: false },
  };
}
export function generateStaticParams() {
  return [{ slug: "__placeholder__" }];
}
async function Results({ params }: PageProps<"/competitions/[slug]/results">) {
  await connection();
  const { slug } = await params;
  const [results, t, format] = await Promise.all([
    as(PUBLIC_READER).getPublicResults({ slug }),
    getTranslations("results"),
    getFormatter(),
  ]);
  if (!results) {
    // The public competition detail is cached independently of the worker's
    // release job. This live waiting view makes the results link discoverable
    // from any public competition without ever reading an unpublished snapshot.
    const comp = await as(PUBLIC_READER).getPublishedCompetition({ slug });
    if (!comp) notFound();
    return (
      <div className="grid min-w-0 grid-cols-1 gap-6">
        <ButtonLink variant="quiet" href={slugHref("competition", slug)}>
          {t("backCompetition")}
        </ButtonLink>
        <section className="min-w-0 rounded-3xl border-2 border-border bg-surface p-5 wrap-anywhere">
          <h2 className="text-h2 text-ink">
            {t("publicTitle", { competition: comp.name })}
          </h2>
          <p className="mt-3 font-semibold text-ink">
            {t(comp.status === "cancelled" ? "cancelled" : "waiting")}
          </p>
          <p className="mt-2 text-ink-muted">
            {t(comp.status === "cancelled" ? "cancelledBody" : "waitingBody")}
          </p>
        </section>
      </div>
    );
  }
  const groups = Map.groupBy(
    results.awards,
    (a) => `${a.discipline}/${a.category}`
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <ButtonLink variant="quiet" href={slugHref("competition", slug)}>
        {t("backCompetition")}
      </ButtonLink>
      <header className="min-w-0 wrap-anywhere">
        <h2 className="text-h2 text-ink">
          {t("publicTitle", { competition: results.competitionName })}
        </h2>
        <p className="mt-2 text-ink-muted">
          {t("publicLead", {
            at: format.dateTime(results.publishedAt, "longDateTime"),
          })}
        </p>
      </header>
      {groups.size === 0 ? (
        <p className="min-w-0 rounded-3xl border-2 border-border bg-surface p-5 wrap-anywhere">
          {t("noPublicAwards")}
        </p>
      ) : (
        Array.from(groups, ([key, awards]) => (
          <section key={key} className="grid min-w-0 grid-cols-1 gap-4">
            <h3 className="text-h3 text-ink wrap-anywhere">
              {t("categoryHeading", {
                discipline: t(`disciplines.${awards[0]!.discipline}`),
                category: awards[0]!.category,
              })}
            </h3>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {awards.map((award, index) => {
                const creditDetails = formatPublicCreditDetails(award.credit);
                return (
                  <li
                    key={index}
                    className="min-w-0 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm wrap-anywhere"
                  >
                    <p className="font-semibold text-ink-muted">
                      {award.awardBand
                        ? t(`bands.${award.awardBand}`)
                        : t(`outcomes.${award.outcome}`)}
                    </p>
                    <p className="mt-2 text-h3 text-ink">{award.credit.name}</p>
                    {creditDetails && (
                      <p className="mt-1 text-ink-muted">{creditDetails}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
export default async function Page(
  props: PageProps<"/competitions/[slug]/results">
) {
  const [t, tShare] = await Promise.all([
    getTranslations("results"),
    getTranslations("competitions.results"),
  ]);
  return (
    <Section hue="pink" tone="tint" className="min-h-svh pt-10 sm:pt-14">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageHeader
          title={t("publicPageTitle")}
          lead={t("consentNote")}
          tile="pink"
          className="min-w-0 wrap-anywhere"
        />
        <ShareButton
          title={tShare("meta.title")}
          text={tShare("meta.description")}
          labels={{
            share: tShare("share.share"),
            copyLink: tShare("share.copyLink"),
            copied: tShare("share.copied"),
            failed: tShare("share.failed"),
          }}
        />
      </div>
      <div className="mt-8">
        <Suspense
          fallback={
            <output className="block min-h-96">
              <span className="sr-only">{t("loading")}</span>
              <span aria-hidden="true" className="grid gap-8">
                <span className="block h-11 w-44 max-w-full rounded-full bg-surface-muted" />
                <span className="grid gap-2">
                  <span className="block h-10 w-72 max-w-full rounded-xl bg-surface-muted" />
                  <span className="block h-5 w-56 max-w-full rounded-lg bg-surface-muted" />
                </span>
                <span className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                  {[0, 1].map((i) => (
                    <span
                      key={i}
                      className="block h-36 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm"
                    />
                  ))}
                </span>
              </span>
            </output>
          }
        >
          <Results {...props} />
        </Suspense>
      </div>
    </Section>
  );
}
