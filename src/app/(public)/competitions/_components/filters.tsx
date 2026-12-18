import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { DISCIPLINES } from "@/components/competitions/model";
import { cn } from "@/lib/utils";

import { AGE_BANDS } from "../_lib/view";
import styles from "./filters.module.css";

const STATUSES = ["open", "upcoming", "inProgress", "results"] as const;

function Choice({
  name,
  value,
  label,
  checked,
}: {
  name: string;
  value: string;
  label: string;
  checked?: boolean;
}) {
  return (
    // Catalogue filter radios: no personal autocomplete token applies.
    <label className="relative inline-flex min-h-11 min-w-11 max-w-full cursor-pointer items-center justify-center rounded-full border-2 border-border-strong bg-surface px-3 text-xs font-semibold wrap-anywhere text-ink transition-[color,background-color,border-color,transform] duration-150 select-none hover:border-ink active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.97] has-checked:border-pink-700 has-checked:bg-pink-700 has-checked:text-white has-checked:active:border-pink-800 has-checked:active:bg-pink-800 sm:min-w-0 sm:px-4 sm:text-sm dark:has-checked:border-pink-300 dark:has-checked:bg-pink-300 dark:has-checked:text-neutral-950 dark:has-checked:active:border-pink-200 dark:has-checked:active:bg-pink-200">
      <input
        type="radio"
        name={name}
        value={value}
        defaultChecked={checked}
        className="absolute inset-0 cursor-pointer appearance-none rounded-full"
      />
      {label}
    </label>
  );
}

function Group({
  legend,
  children,
  className,
}: {
  legend: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="mb-1.5 font-display text-sm font-semibold text-ink sm:mb-2 sm:text-lead">
        {legend}
      </legend>
      <div className="flex flex-wrap gap-1.5 sm:gap-2">{children}</div>
    </fieldset>
  );
}

/**
 * Status, discipline and age filters as radio chips. The CSS module hides
 * non-matching `.card` items (cardClass) inside the same root: no JS, no
 * searchParams, so the page prerenders.
 */
export async function CompetitionFilters({
  children,
  className,
}: {
  /** The list: each item needs `cardClass` and the filterTokens data-*. */
  children: ReactNode;
  className?: string;
}) {
  const t = await getTranslations("competitions.filters");
  const ts = await getTranslations("sample");
  return (
    <div className={cn(styles.root, className)}>
      <form
        aria-label={t("label")}
        className="grid grid-cols-1 gap-3.5 rounded-3xl border-2 border-border bg-surface p-3.5 sm:gap-6 sm:p-6 lg:grid-cols-2"
      >
        <Group legend={t("status")}>
          <Choice name="status" value="all" label={t("all")} checked />
          {STATUSES.map((s) => (
            <Choice key={s} name="status" value={s} label={ts(`status.${s}`)} />
          ))}
        </Group>
        <Group legend={t("age")}>
          <Choice name="age" value="all" label={t("all")} checked />
          {AGE_BANDS.map((b) => (
            <Choice
              key={b.key}
              name="age"
              value={b.key}
              label={t(`bands.${b.key}`)}
            />
          ))}
        </Group>
        <Group legend={t("discipline")} className="lg:col-span-2">
          <Choice name="discipline" value="all" label={t("all")} checked />
          {DISCIPLINES.map((d) => (
            <Choice
              key={d}
              name="discipline"
              value={d}
              label={ts(`discipline.${d}`)}
            />
          ))}
        </Group>
        <p className="text-xs text-ink-muted sm:text-sm lg:col-span-2">
          {t("note")}
        </p>
      </form>
      {children}
    </div>
  );
}

export const cardClass = styles.card;
export const activeListClass = styles.active;
export const pastDisclosureClass = styles.past;
export const pastHasResultsClass = styles.pastHasResults;
export const pastNoResultsClass = styles.pastNoResults;
export const resultsHintClass = styles.resultsHint;
