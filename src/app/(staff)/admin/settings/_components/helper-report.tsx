import { getFormatter, getTranslations } from "next-intl/server";

import type { HelperReport as Report } from "@/server/modules/assistant";

/** What the helper cost and what people asked, beside the limits it needs. */
export async function HelperReport({ report }: { report: Report }) {
  const [t, format] = await Promise.all([
    getTranslations("adminSettings.helperReport"),
    getFormatter(),
  ]);
  const { monthMicroUsd, todayMicroUsd, answers, topics } = report;
  const dollars = (microUsd: number) =>
    format.number(microUsd / 1_000_000, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 3,
    });
  const facts = [
    [t("month"), dollars(monthMicroUsd)],
    [t("today"), dollars(todayMicroUsd)],
    [t("answers"), format.number(answers?.count ?? 0)],
    ...(answers
      ? [
          [t("average"), dollars(answers.averageMicroUsd)],
          [t("most"), dollars(answers.mostMicroUsd)],
        ]
      : []),
  ];
  return (
    <article
      aria-labelledby="helper-report-title"
      className="min-w-0 lg:rounded-3xl lg:border-2 lg:border-border lg:bg-surface lg:p-6 lg:shadow-warm"
    >
      <h3
        id="helper-report-title"
        className="font-display text-h4 leading-tight text-ink"
      >
        {t("title")}
      </h3>
      <p className="mt-2 text-ink-muted">{t("note")}</p>
      <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="font-semibold text-ink">{name}</dt>
            <dd className="text-end tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <h4 className="mt-5 font-semibold text-ink">{t("topicsTitle")}</h4>
      {topics.length === 0 ? (
        <p className="mt-1 text-ink-muted">{t("noTopics")}</p>
      ) : (
        <ul className="mt-1 space-y-2">
          {topics.map(({ topic, answered, ...counts }) => (
            <li key={topic}>
              <span className="font-semibold">{t(`topics.${topic}`)}</span>:{" "}
              {t("counts", { asked: answered + counts.unanswered, ...counts })}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
