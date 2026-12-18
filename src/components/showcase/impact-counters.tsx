import { getFormatter, getTranslations } from "next-intl/server";
import { SiteLink } from "@/components/site/site-link";

import { SampleTag } from "@/components/site/sample-tag";
import { type TileHue, TileMarker } from "@/components/site/tile";
import type { Impact } from "@/content/sample/model";
import { visibleCounters } from "@/content/sample/selectors";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

import { H, type HeadingLevel } from "./heading";

const HUES: TileHue[] = ["red", "green", "blue", "teal", "pink", "yellow"];
// One column per shown counter on wide screens (suppressed ones leave no gap).
const COLS = [
  "",
  "lg:grid-cols-1",
  "lg:grid-cols-2",
  "lg:grid-cols-3",
  "lg:grid-cols-4",
];

/**
 * Impact counters, with small counts suppressed (counterDisplay): final
 * numbers in the HTML (never counted up from zero), in Baloo 2. Tagged
 * "Sample" unless they are real (published counters in production).
 */
export async function ImpactCounters({
  impact,
  sample = true,
  headingLevel = 2,
  className,
}: {
  impact: Impact;
  sample?: boolean;
  headingLevel?: HeadingLevel;
  className?: string;
}) {
  const t = await getTranslations("showcase.counters");
  const format = await getFormatter();
  const shown = visibleCounters(impact.counters);

  return (
    <div
      className={cn(
        "rounded-3xl border-2 border-border bg-surface p-4 shadow-warm sm:p-8",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <H
          level={headingLevel}
          className="text-h3 text-(--section-heading,var(--ink))"
        >
          {t("title")}
        </H>
        {sample ? <SampleTag /> : null}
      </div>
      <dl
        className={cn(
          "mt-4 grid grid-cols-1 gap-4 min-[22rem]:grid-cols-2 sm:mt-6 sm:gap-6",
          COLS[Math.min(shown.length, 4)]
        )}
      >
        {shown.map(({ key, display }, i) => (
          <div
            key={key}
            className="flex min-w-0 flex-col-reverse justify-end gap-1 border-t-2 border-border pt-3 sm:pt-4"
          >
            <dt className="text-sm text-ink-muted sm:text-body">
              {t(`labels.${key}`)}
            </dt>
            <dd className="flex flex-wrap items-center gap-2 font-display text-h2 leading-none font-bold text-ink sm:gap-3 sm:text-h1">
              <TileMarker hue={HUES[i % HUES.length]} size="lg" />
              <span className="min-w-0">{display}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 max-w-prose text-sm text-ink-muted sm:mt-6">
        {t("asOf", {
          date: format.dateTime(
            new Date(`${impact.asOf}T12:00:00+05:30`),
            "long"
          ),
        })}{" "}
        <SiteLink
          href={ROUTES.impact.path}
          className="font-semibold text-link underline underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3"
        >
          {t("howWeCount")}
        </SiteLink>
      </p>
    </div>
  );
}
