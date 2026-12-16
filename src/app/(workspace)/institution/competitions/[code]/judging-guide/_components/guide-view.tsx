import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { PrintButton } from "@/app/(public)/receipts/[token]/_components/print-button";
import { RubricCriteriaTable } from "@/components/judging/rubric-criteria-table";
import { ExplainState } from "@/components/site/explain-state";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { APP_ROUTES } from "@/lib/app-routes";
import { cn } from "@/lib/utils";
import type { GetJudgingGuideResult } from "@/server/modules/judging";

const LINK =
  "inline-flex min-h-11 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover";

const CARD =
  "flex flex-col gap-3 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6 print:shadow-none";

export async function JudgingGuideShell({ children }: { children: ReactNode }) {
  const t = await getTranslations("judgingGuide");
  return (
    <Section
      hue="blue"
      tone="tint"
      width="prose"
      className="pt-10 sm:pt-14 print:pt-0"
    >
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="blue"
        title={t("title")}
        lead={t("lead")}
      />
      {children}
    </Section>
  );
}

export async function JudgingGuideView({
  result,
}: {
  result: GetJudgingGuideResult | undefined;
}) {
  const [t, printT, format] = await Promise.all([
    getTranslations("judgingGuide"),
    getTranslations("receipts.sheet"),
    getFormatter(),
  ]);
  const back = { href: APP_ROUTES.dashboard, label: t("back") };
  if (!result) {
    return (
      <ExplainState title={t("denied.title")} back={back} className="mt-8">
        <p>{t("denied.body")}</p>
      </ExplainState>
    );
  }
  if (!result.ok) {
    return (
      <ExplainState title={t("notFound.title")} back={back} className="mt-8">
        <p>{t("notFound.body")}</p>
      </ExplainState>
    );
  }

  const { competition, disciplines } = result;
  const framework = t.raw("framework.items") as string[];
  return (
    <div className="mt-8 flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
          <SiteLink href={APP_ROUTES.dashboard} className={LINK}>
            {t("back")}
          </SiteLink>
          <PrintButton label={printT("print")} />
        </div>
        <p className="text-lead text-ink wrap-anywhere">
          {t("competition", { code: competition.code, name: competition.name })}
        </p>
      </div>

      <section aria-labelledby="framework" className={CARD}>
        <SectionHeading id="framework" title={t("framework.title")} />
        <ol className="flex list-decimal flex-col gap-2 ps-6 text-ink">
          {framework.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="rubrics" className="flex flex-col gap-6">
        <h2 id="rubrics" className="text-h3 text-ink">
          {t("rubrics.title")}
        </h2>
        {disciplines.map(({ discipline, rubric }) => {
          const name = t(`disciplines.${discipline}`);
          return (
            <article
              key={discipline}
              aria-labelledby={`rubric-${discipline}`}
              className={cn(CARD, "break-inside-avoid")}
            >
              <h3
                id={`rubric-${discipline}`}
                className="text-lead font-bold text-ink"
              >
                {name}
              </h3>
              {rubric ? (
                <>
                  <p className="text-ink-muted">
                    {t("rubrics.version", {
                      version: rubric.version,
                      date: format.dateTime(rubric.publishedAt, "long"),
                    })}
                  </p>
                  <div className="print:overflow-visible [&_section]:print:overflow-visible [&_table]:print:min-w-0">
                    <RubricCriteriaTable
                      id={`criteria-${discipline}`}
                      caption={t("rubrics.caption", { discipline: name })}
                      headings={{
                        label: t("table.label"),
                        description: t("table.description"),
                        weight: t("table.weight"),
                        scores: t("table.scores"),
                      }}
                      rows={rubric.criteria.map((criterion) => ({
                        label: criterion.label,
                        description: criterion.description,
                        weight: t("table.weightValue", {
                          weight: criterion.weight,
                        }),
                        scores: t("table.scoreRange", {
                          min: criterion.minScore,
                          max: criterion.maxScore,
                        }),
                      }))}
                    />
                  </div>
                </>
              ) : (
                <p className="text-ink">{t("rubrics.none")}</p>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
