import { CalendarDays } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";

import { PendingDot } from "@/components/nav-link";
import { SiteLink } from "@/components/site/site-link";
import { Placeholder } from "@/components/site/placeholder";
import { SampleTag } from "@/components/site/sample-tag";
import { feeText } from "@/components/competitions/fee-text";
import {
  ageRange,
  type CompetitionCardModel,
  nextKeyDate,
} from "@/components/competitions/model";
import { feeDisplay } from "@/content/sample/selectors";
import { slugHref } from "@/lib/routes";
import { isFactShown, placeholder } from "@/lib/site";
import { cn } from "@/lib/utils";

import { CardCover } from "./card-cover";
import { cachedNow } from "./clock";
import { H, type HeadingLevel } from "./heading";
import { StatusChip } from "./status-chip";

/**
 * A competition card with the listing fields: cover, name, theme,
 * disciplines, ages, next key date, ways in, fee and status. A sample
 * competition carries the Sample tag.
 */
export async function CompetitionCard({
  competition: c,
  headingLevel = 3,
  sizes = "(min-width: 1024px) 380px, (min-width: 640px) 45vw, 92vw",
  className,
}: {
  competition: CompetitionCardModel;
  headingLevel?: HeadingLevel;
  sizes?: string;
  className?: string;
}) {
  const t = await getTranslations("showcase.competition");
  const tFees = await getTranslations("competitionTerms.fees");
  const ts = await getTranslations("sample");
  const format = await getFormatter();
  const now = new Date(await cachedNow());
  const next = nextKeyDate(c.keyDates, now);
  const ages = ageRange(c.ageGroups);
  const isCancelled = c.status === "CANCELLED";
  const isFinished =
    c.status === "RESULTS_PUBLISHED" || c.status === "ARCHIVED";
  const footerText = isCancelled
    ? t("keyDate.cancelled")
    : isFinished
      ? t("keyDate.resultsPublished")
      : next
        ? t(`keyDate.${next.kind}`, {
            date: format.dateTime(new Date(next.at), "long"),
          })
        : t("keyDate.none");
  const resolvedFees = c.routes.map((r) => {
    if (r.feeLine) {
      return {
        route: r.route,
        kind: "text" as const,
        text: feeText(r.feeLine, { t: tFees, format }),
      };
    }
    const fee = feeDisplay(r.fee);
    if (fee.kind === "placeholder") {
      const fact = placeholder(fee.key);
      if (isFactShown(fact)) {
        return { route: r.route, kind: "placeholder" as const, fact };
      }
      return { route: r.route, kind: "text" as const, text: tFees("notSet") };
    }
    return {
      route: r.route,
      kind: "text" as const,
      text: fee.kind === "free" ? t("free") : fee.text,
    };
  });
  const textFees = resolvedFees.every((entry) => entry.kind === "text")
    ? resolvedFees
    : null;
  const singleFeeText =
    textFees && new Set(textFees.map((entry) => entry.text)).size === 1
      ? (textFees[0]?.text ?? null)
      : null;

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-3xl border-2 border-border bg-surface shadow-warm transition-[translate,border-color] duration-200 ease-out hover:border-border-strong motion-safe:hover:-translate-y-0.5 has-[a:focus-visible]:border-border-strong",
        className
      )}
    >
      <CardCover id={c.coverImageId} sizes={sizes} />
      <div className="flex flex-1 flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip status={c.status} />
          {c.sample ? <SampleTag /> : null}
        </div>
        <div>
          <H level={headingLevel} className="text-h4 leading-tight text-ink">
            <SiteLink
              href={slugHref("competition", c.slug)}
              prefetch={true}
              className="rounded-sm decoration-2 underline-offset-4 group-hover:underline after:absolute after:inset-0 after:rounded-3xl after:content-[''] active:after:bg-ink/8"
            >
              {c.name}
              <PendingDot className="ms-2 inline-block align-middle" />
            </SiteLink>
          </H>
          <p className="mt-2 text-ink-muted">{c.theme}</p>
        </div>
        <dl className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm [&>dt]:wrap-anywhere">
          <dt className="font-semibold text-ink">{t("disciplines")}</dt>
          <dd className="text-ink-muted">
            {format.list(
              c.disciplines.map((d) => ts(`discipline.${d}`)),
              "and"
            )}
          </dd>
          <dt className="font-semibold text-ink">{t("ages")}</dt>
          <dd className="text-ink-muted">{t("ageRange", ages)}</dd>
          <dt className="font-semibold text-ink">{t("ways")}</dt>
          <dd className="text-ink-muted">
            {/* Labels stand alone ("On your own"); after the first item the
                list form keeps the casing right in each locale. */}
            {format.list(
              c.routes.map((r, i) =>
                i === 0 ? ts(`route.${r.route}`) : ts(`routeInList.${r.route}`)
              ),
              "and"
            )}
          </dd>
          <dt className="font-semibold text-ink">{t("fee")}</dt>
          <dd className="flex flex-wrap gap-x-3 gap-y-1 text-ink-muted">
            {singleFeeText !== null ? (
              <span className="font-display font-semibold text-ink">
                {singleFeeText}
              </span>
            ) : textFees !== null ? (
              textFees.map((entry) => (
                <span key={entry.route} className="text-ink-muted">
                  {t("feeByRoute", {
                    route: t(`routeShort.${entry.route}`),
                    fee: entry.text,
                  })}
                </span>
              ))
            ) : (
              resolvedFees.map((entry) =>
                entry.kind === "placeholder" ? (
                  <Placeholder key={entry.route} fact={entry.fact} />
                ) : (
                  <span
                    key={entry.route}
                    className="font-display font-semibold text-ink"
                  >
                    {entry.text}
                  </span>
                )
              )
            )}
          </dd>
        </dl>
        <p
          className={cn(
            "mt-auto flex items-center gap-2 rounded-2xl px-4 py-3 font-semibold",
            isCancelled || isFinished
              ? "bg-surface-muted text-ink"
              : "bg-section-pink text-section-pink-heading"
          )}
        >
          <CalendarDays aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0">{footerText}</span>
        </p>
      </div>
    </article>
  );
}
