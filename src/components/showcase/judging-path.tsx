import {
  Building2,
  EyeOff,
  Flag,
  Globe2,
  type LucideIcon,
  Map as MapIcon,
  School,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { type JudgingLevel, JUDGING_LEVELS, RUBRIC } from "@/content/judging";
import { cn } from "@/lib/utils";

import { H, type HeadingLevel, sub } from "./heading";

const ICON: Record<JudgingLevel, LucideIcon> = {
  SCHOOL: School,
  CITY: Building2,
  STATE: MapIcon,
  NATIONAL: Flag,
  GLOBAL: Globe2,
};
const ACTIVE_TILE: Partial<Record<JudgingLevel, string>> = {
  SCHOOL: "bg-green-700 text-white",
  NATIONAL: "bg-blue-700 text-white",
};
const BAR = ["bg-red-600", "bg-yellow-400", "bg-teal-500", "bg-pink-500"];
const MAX = Math.max(...RUBRIC.map((r) => r.weight));

/**
 * "Judging path, honestly lit": the five levels, with the ones not open
 * yet marked "Later"; the rubric weights; and the blind-judging promise.
 */
export async function JudgingPath({
  compact = false,
  showDefaultRubric = !compact,
  headingLevel = 2,
  className,
}: {
  /** Path and promise only (home page). */
  compact?: boolean;
  /**
   * Show the generic default rubric weights. Competition pages pass false
   * once a competition publishes its own judging criteria.
   */
  showDefaultRubric?: boolean;
  headingLevel?: HeadingLevel;
  className?: string;
}) {
  const t = await getTranslations("showcase.judging");
  return (
    <div className={className}>
      <H level={headingLevel} className="text-(--section-heading,var(--ink))">
        {t("title")}
      </H>
      {compact ? null : (
        <p className="mt-4 max-w-prose text-lead text-ink-muted">{t("lead")}</p>
      )}

      <ol
        aria-label={t("pathLabel")}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable snap strip on phones (WCAG 2.1.1)
        tabIndex={0}
        className="relative mt-5 max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-4 max-sm:gap-2.5 max-sm:overflow-x-auto max-sm:px-4 max-sm:pt-2 max-sm:pb-2 sm:mt-8 sm:grid sm:grid-cols-5 sm:gap-3"
      >
        {/* The road: horizontal from sm; below sm the steps form a snap rail. */}
        <span
          aria-hidden="true"
          className="hidden bg-border-strong sm:absolute sm:top-7 sm:right-[10%] sm:left-[10%] sm:block sm:h-0.5"
        />
        {JUDGING_LEVELS.map(({ key, active }) => {
          const Icon = ICON[key];
          return (
            <li
              key={key}
              className={cn(
                "relative flex flex-col items-center text-center max-sm:shrink-0 max-sm:snap-start max-sm:gap-2 max-sm:rounded-2xl max-sm:border max-sm:border-border max-sm:bg-surface max-sm:p-3 sm:gap-4",
                compact ? "max-sm:w-[7.75rem]" : "max-sm:w-[11rem]"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "relative grid size-11 shrink-0 place-items-center rounded-[22%] sm:size-14",
                  active
                    ? cn(ACTIVE_TILE[key], "shadow-warm")
                    : "border-2 border-dashed border-border-strong bg-background text-ink-muted"
                )}
              >
                <Icon className="size-5 sm:size-7" />
              </span>
              <span className="flex min-w-0 flex-col items-center gap-1">
                <span className="font-display text-base leading-tight font-bold text-ink sm:text-h5">
                  {t(`levels.${key}`)}
                </span>
                <span
                  className={cn(
                    "w-fit max-w-full rounded-full px-2 py-0.5 text-xs font-semibold sm:px-2.5 sm:text-sm",
                    active
                      ? "border border-success-border bg-success-bg text-ink"
                      : "border border-border-strong text-ink-muted"
                  )}
                >
                  {active ? t("active") : t("later")}
                </span>
                {active && !compact ? (
                  <span className="text-xs text-ink-muted sm:text-sm">
                    {t(`levelNotes.${key as "SCHOOL" | "NATIONAL"}`)}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>

      {showDefaultRubric ? (
        <div className="mt-6 sm:mt-10">
          <H
            level={sub(headingLevel)}
            className="font-sans text-h5 font-bold text-ink"
          >
            {t("rubricTitle")}
          </H>
          <ul
            aria-label={t("rubricLabel")}
            className="mt-3 space-y-3 sm:mt-4 sm:space-y-4"
          >
            {RUBRIC.map(({ key, weight }, i) => (
              <li key={key}>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 text-ink">{t(`rubric.${key}`)}</span>
                  <span className="shrink-0 font-display text-h5 font-bold text-ink">
                    {t("percent", { value: weight })}
                  </span>
                </div>
                <span
                  aria-hidden="true"
                  className="mt-1.5 block h-3 overflow-hidden rounded-full bg-surface-muted"
                >
                  <span
                    className={cn("block h-full rounded-full", BAR[i])}
                    style={{ width: `${(weight / MAX) * 100}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-5 flex items-start gap-3 rounded-2xl border-2 border-border bg-surface p-3.5 text-sm font-semibold text-ink sm:mt-8 sm:p-5 sm:text-body">
        <EyeOff aria-hidden="true" className="mt-0.5 size-6 shrink-0" />
        {t("blind")}
      </p>
    </div>
  );
}
